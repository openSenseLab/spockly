/**
 * The steps of working with data, as the journal leads through them: load data, look at it,
 * analyse it, tell what it shows, share it. Each step counts as done from the journal itself.
 */
import { ANALYSIS_BLOCKS, TAKE } from '../blocks/analysis'
import { datasetNameOf, ownDatasetBlocks, stepsOf } from '../blocks/program'
import type { Snapshot } from '../core/fromPython'
import { canvasOf } from './canvases'
import { runOf, type CellRun, type Journal } from './store'

export const STEPS = ['data', 'inspect', 'analyse', 'story', 'share'] as const
export type Step = (typeof STEPS)[number]

export type Progress = {
  done: Record<Step, boolean>
  /** The first step not done yet; null when all are. */
  current: Step | null
  /** Datasets loaded but not looked at yet (for the hint). */
  notInspected: string[]
}

/** The datasets of the data cells whose finished data came out of a run. */
export function loadedDatasets(journal: Journal, runs: Record<string, CellRun>, snapshots: Record<string, Snapshot>): string[] {
  return journal.cells.flatMap((cell) => {
    if (cell.type !== 'data' || runOf(runs, cell.id).status !== 'done') return []
    const canvas = canvasOf(cell.id)
    if (!canvas) return []
    return ownDatasetBlocks(canvas)
      .filter((dataset) => {
        const last = stepsOf(dataset).at(-1)
        return last !== undefined && snapshots[last.id] !== undefined
      })
      .map(datasetNameOf)
  })
}

export function workflowProgress(journal: Journal, runs: Record<string, CellRun>, snapshots: Record<string, Snapshot>): Progress {
  const loaded = loadedDatasets(journal, runs, snapshots)
  const notInspected = loaded.filter((name) => !journal.inspected.includes(name))
  const texts = journal.cells.filter((cell) => cell.type === 'text' && cell.markdown.trim()).length
  const done: Record<Step, boolean> = {
    data: loaded.length > 0,
    inspect: loaded.length > 0 && notInspected.length === 0,
    // Something shown, or a dataset worked on with the analysis blocks (a summary is a result too).
    analyse: journal.cells.some((cell) => {
      const run = runOf(runs, cell.id)
      if (cell.type !== 'analysis' || run.status !== 'done') return false
      const canvas = canvasOf(cell.id)
      const analysed = canvas?.getAllBlocks(false).some((block) => block.isEnabled() && ANALYSIS_BLOCKS.includes(block.type) && block.type !== TAKE)
      return run.views.length > 0 || Boolean(analysed)
    }),
    story: texts >= 2 || journal.cells.some((cell) => cell.type !== 'text' && cell.note.trim()),
    share: journal.shared,
  }
  return { done, current: STEPS.find((step) => !done[step]) ?? null, notInspected }
}
