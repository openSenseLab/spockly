/**
 * The data journal: a document of cells, like a notebook. Text cells hold the question,
 * explanations and the conclusion; data cells get and prepare data; analysis cells work with
 * the datasets of the cells above and show results. All block cells run in the same Python,
 * top to bottom, so a dataset made in one cell can be used in the cells below it.
 *
 * The journal keeps itself in the browser (localStorage). Results are not kept: after a
 * reload, cells are run again. A journal opened from a shared link is kept only while the page is
 * open: the reader's own journal stays as it is.
 */
import { create } from 'zustand'
import { createJSONStorage, persist } from 'zustand/middleware'

import type { View } from '../core/fromPython'
import { t } from '../i18n'
import { isSharedLink } from './share'

export type TextCell = { id: string; type: 'text'; markdown: string }
export type BlockCellType = 'data' | 'analysis'
export type BlockCell = {
  id: string
  type: BlockCellType
  title: string
  /** The cell's blocks (Blockly's serialization). */
  workspace: object | null
  /** What the student sees in the results: their interpretation. */
  note: string
}
export type Cell = TextCell | BlockCell
export type CellType = Cell['type']

export type Journal = {
  title: string
  author: string
  cells: Cell[]
  /** Datasets whose finished data the student looked at (the Zwischenstand of their last step). */
  inspected: string[]
  /** Exported or shared at least once. */
  shared: boolean
}

/** How a block cell's last run went; only for this visit. */
export type CellRun = {
  status: 'idle' | 'stale' | 'running' | 'done' | 'error'
  views: View[]
  hints: string[]
  output: string
  /** Why it failed, in students' words, and at which block (null: not at a block). */
  error: { text: string; blockId: string | null; title?: string } | null
  /** The code it ran, as students see it: a change to the blocks makes the results old. */
  code: string
}

export type CellCode = { shown: string; run: string }

export const isBlockCell = (cell: Cell): cell is BlockCell => cell.type !== 'text'

const newId = () => Math.random().toString(36).slice(2, 10)

/** A dataset of openSenseMap stations, ready to run: get them, translate the JSON, make a table. */
const starterBlocks = () => ({
  blocks: {
    languageVersion: 0,
    blocks: [
      {
        type: 'spockly_dataset',
        x: 24,
        y: 24,
        fields: { NAME: t('journal.starter.dataset') },
        inputs: {
          STEPS: {
            block: {
              type: 'osem_fetch',
              next: { block: { type: 'step_read_json', next: { block: { type: 'osem_table' } } } },
            },
          },
        },
      },
    ],
  },
})

export function newCell(type: CellType): Cell {
  if (type === 'text') return { id: newId(), type, markdown: '' }
  return { id: newId(), type, title: t(`journal.cell.${type}.defaultTitle`), workspace: null, note: '' }
}

/** The names of the datasets in saved canvases, top to bottom. */
function savedDatasetNames(cells: Cell[]): string[] {
  const names: string[] = []
  const walk = (node: unknown) => {
    if (!node || typeof node !== 'object') return
    if (Array.isArray(node)) return node.forEach(walk)
    const block = node as { type?: unknown; fields?: { NAME?: unknown } }
    if (block.type === 'spockly_dataset' && typeof block.fields?.NAME === 'string') names.push(block.fields.NAME.trim())
    Object.values(node).forEach(walk)
  }
  for (const cell of cells) if (isBlockCell(cell)) walk(cell.workspace)
  return names.filter(Boolean)
}

/**
 * A new analysis cell starts with a dataset that takes the last dataset above it, ready to
 * work with: „Datensatz auswertung: nimm den Datensatz sensoren“. Its name is new in the journal.
 */
function analysisStarter(above: Cell[], all: Cell[]): object | null {
  const source = savedDatasetNames(above).at(-1)
  if (!source) return null
  const taken = new Set(savedDatasetNames(all))
  const base = t('journal.starter.analysis')
  let name = base
  for (let n = 2; taken.has(name); n++) name = `${base} ${n}`
  return {
    blocks: {
      languageVersion: 0,
      blocks: [
        {
          type: 'spockly_dataset',
          x: 24,
          y: 24,
          fields: { NAME: name },
          inputs: { STEPS: { block: { type: 'analysis_take', fields: { DATASET: source } } } },
        },
      ],
    },
  }
}

export function newJournal(): Journal {
  return {
    title: t('journal.untitled'),
    author: '',
    cells: [
      { id: newId(), type: 'text', markdown: t('journal.starter.text') },
      { ...(newCell('data') as BlockCell), workspace: starterBlocks() },
    ],
    inspected: [],
    shared: false,
  }
}

const idle = (): CellRun => ({ status: 'idle', views: [], hints: [], output: '', error: null, code: '' })

type JournalState = {
  journal: Journal
  /** Each block cell's last run (not kept). */
  runs: Record<string, CellRun>
  /** Each block cell's code as its blocks are now (not kept). */
  codes: Record<string, CellCode>
  setMeta: (patch: Partial<Pick<Journal, 'title' | 'author'>>) => void
  addCell: (type: CellType, index: number) => string
  updateCell: (id: string, patch: Partial<Omit<TextCell, 'id' | 'type'>> & Partial<Omit<BlockCell, 'id' | 'type'>>) => void
  removeCell: (id: string) => void
  moveCell: (id: string, direction: -1 | 1) => void
  /** The blocks changed: their code now. Results of this cell and the cells below become old. */
  setCode: (id: string, code: CellCode) => void
  setRun: (id: string, run: Partial<CellRun>) => void
  /** Python started afresh (stopped, or crashed): no cell's datasets are there any more. */
  forgetRuns: () => void
  markInspected: (dataset: string) => void
  markShared: () => void
  replaceJournal: (journal: Journal) => void
}

/** Old: the cells from `index` on that ran, since they may build on what changed. */
const outdatedFrom = (state: JournalState, index: number): Record<string, CellRun> => {
  const runs = { ...state.runs }
  for (const cell of state.journal.cells.slice(Math.max(0, index))) {
    const run = runs[cell.id]
    if (run && (run.status === 'done' || run.status === 'error')) runs[cell.id] = { ...run, status: 'stale' }
  }
  return runs
}

/** Keeps nothing beyond the page: for a shared journal, which must not replace the reader's own. */
const kept = new Map<string, string>()
const onlyWhileOpen = {
  getItem: (key: string) => kept.get(key) ?? null,
  setItem: (key: string, value: string) => void kept.set(key, value),
  removeItem: (key: string) => void kept.delete(key),
}

/** Where the journal keeps itself in the browser. */
export const JOURNAL_KEY = 'spockly.journal'

export const useJournalStore = create<JournalState>()(
  persist(
    (set, get) => ({
      journal: newJournal(),
      runs: {},
      codes: {},

      setMeta: (patch) => set(({ journal }) => ({ journal: { ...journal, ...patch } })),

      addCell: (type, index) => {
        const made = newCell(type)
        const { cells: before } = get().journal
        // The journal's first data cell starts with the example again (e.g. after it was deleted by
        // mistake): students begin from data that runs. Further data cells start empty.
        const firstData = made.type === 'data' && !before.some((cell) => cell.type === 'data')
        const cell =
          made.type === 'analysis'
            ? { ...made, workspace: analysisStarter(before.slice(0, index), before) }
            : firstData
              ? { ...made, workspace: starterBlocks() }
              : made
        set(({ journal }) => {
          const cells = [...journal.cells]
          cells.splice(index, 0, cell)
          return { journal: { ...journal, cells } }
        })
        return cell.id
      },

      updateCell: (id, patch) =>
        set(({ journal }) => ({
          journal: { ...journal, cells: journal.cells.map((cell) => (cell.id === id ? ({ ...cell, ...patch } as Cell) : cell)) },
        })),

      removeCell: (id) => {
        const index = get().journal.cells.findIndex((cell) => cell.id === id)
        set((state) => ({
          journal: { ...state.journal, cells: state.journal.cells.filter((cell) => cell.id !== id) },
          runs: outdatedFrom(state, index),
        }))
      },

      moveCell: (id, direction) => {
        const cells = [...get().journal.cells]
        const index = cells.findIndex((cell) => cell.id === id)
        const target = index + direction
        if (index < 0 || target < 0 || target >= cells.length) return
        ;[cells[index], cells[target]] = [cells[target], cells[index]]
        set((state) => ({ journal: { ...state.journal, cells }, runs: outdatedFrom({ ...state, journal: { ...state.journal, cells } }, Math.min(index, target)) }))
      },

      setCode: (id, code) =>
        set((state) => {
          const codes = { ...state.codes, [id]: code }
          const run = state.runs[id]
          // Moving blocks around changes nothing; only a change in what runs does.
          if (!run || run.code === code.shown || run.status === 'running' || run.status === 'idle') return { codes }
          return { codes, runs: outdatedFrom(state, state.journal.cells.findIndex((cell) => cell.id === id)) }
        }),

      setRun: (id, run) => set((state) => ({ runs: { ...state.runs, [id]: { ...(state.runs[id] ?? idle()), ...run } } })),

      forgetRuns: () =>
        set((state) => ({
          runs: Object.fromEntries(Object.entries(state.runs).map(([id, run]) => [id, run.status === 'idle' ? run : { ...run, status: 'stale' as const }])),
        })),

      markInspected: (dataset) =>
        set(({ journal }) => (journal.inspected.includes(dataset) ? {} : { journal: { ...journal, inspected: [...journal.inspected, dataset] } })),

      markShared: () => set(({ journal }) => ({ journal: { ...journal, shared: true } })),

      replaceJournal: (journal) => set({ journal, runs: {}, codes: {} }),
    }),
    {
      name: JOURNAL_KEY,
      version: 1,
      storage: createJSONStorage(() => (isSharedLink() ? onlyWhileOpen : localStorage)),
      partialize: (state) => ({ journal: state.journal }),
    },
  ),
)

/** The run of a cell, or an empty one if it never ran. */
export const runOf = (runs: Record<string, CellRun>, id: string): CellRun => runs[id] ?? idle()
