import { useEffect, useMemo, useRef, useState } from 'react'
import type * as Blockly from 'blockly'
import { Badge, Box, Button, Callout, Card, Dialog, DropdownMenu, Flex, Heading, IconButton, Text, TextArea, TextField, Tooltip } from '@radix-ui/themes'

import '../App.css'
import './journal.css'
import { analysisCellToolbox, dataCellToolbox } from '../blocks'
import { isEmpty } from '../blocks/empty'
import { blockText, datasetNameOf, datasetOf, ownDatasetBlocks, stepsOf } from '../blocks/program'
import type { Snapshot } from '../core/fromPython'
import { BlocklyWorkspace, type CellCanvas } from '../components/BlocklyWorkspace'
import { DataPreview } from '../components/DataPreview'
import { LanguageSwitch } from '../components/LanguageSwitch'
import { ModeSwitch } from '../components/ModeSwitch'
import { ResultsPanel } from '../components/ResultsPanel'
import { SnapshotPanel } from '../components/SnapshotPanel'
import { formatDate, formatNumber, t } from '../i18n'
import { useAppStore } from '../store/useAppStore'
import { findBlock, setCanvas } from './canvases'
import { exportJournal, importJournal } from './files'
import { renderMarkdown } from './markdown'
import { runAll, runCell, stopJournal } from './runner'
import { LONG_LINK, shareLink } from './share'
import { openOwnJournal, sharedView, takeOver } from './shared'
import { newJournal, runOf, useJournalStore, type BlockCell, type CellType, type TextCell } from './store'
import { STEPS, workflowProgress } from './workflow'

/** What each dataset of a cell is after its last step, e.g. "„sensoren“: a table of 4 rows and 12 columns". */
function datasetResults(workspace: Blockly.Workspace, snapshots: Record<string, Snapshot>) {
  return ownDatasetBlocks(workspace).flatMap((dataset) => {
    const last = stepsOf(dataset).at(-1)
    const snapshot = last ? snapshots[last.id] : undefined
    if (!last || !snapshot) return []
    const name = datasetNameOf(dataset)
    const text = isEmpty(snapshot)
      ? t('journal.result.empty', { name })
      : snapshot.art === 'tabelle'
        ? t('journal.result.table', { name, rows: formatNumber(snapshot.anzahl), columns: snapshot.spalten.length })
        : t(`journal.result.${snapshot.art}`, { name })
    return [{ blockId: last.id, text, snapshot }]
  })
}

/** Rows of a dataset shown in the result; the Zwischenstand of a step shows them all. */
const RESULT_ROWS = 50

/** Whether a saved canvas holds any block. */
const hasBlocks = (state: object | null) => Boolean((state as { blocks?: { blocks?: unknown[] } } | null)?.blocks?.blocks?.length)

const STATUS_COLOR = { idle: 'gray', stale: 'amber', running: 'cyan', done: 'grass', error: 'red' } as const

/** A trash bin, in the button's colour (no icon library in the app for one icon). */
function TrashIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M3 6h18" />
      <path d="M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2" />
      <path d="M5 6l1 14a1 1 0 0 0 1 1h10a1 1 0 0 0 1-1l1-14" />
      <path d="M10 11v6M14 11v6" />
    </svg>
  )
}

/**
 * Up, down, delete: on every cell, always in sight. A cell with nothing in it yet goes at once;
 * one with text or blocks asks first.
 */
function CellActions({ id, index, empty }: { id: string; index: number; empty: boolean }) {
  const total = useJournalStore((state) => state.journal.cells.length)
  const moveCell = useJournalStore((state) => state.moveCell)
  const removeCell = useJournalStore((state) => state.removeCell)
  const remove = () => (empty || window.confirm(t('journal.cell.deleteConfirm'))) && removeCell(id)
  return (
    <Flex gap="1" align="center" className="journal-cell-actions">
      <Tooltip content={t('journal.cell.up')}>
        <IconButton size="1" variant="ghost" color="gray" disabled={index === 0} onClick={() => moveCell(id, -1)} aria-label={t('journal.cell.up')}>
          ↑
        </IconButton>
      </Tooltip>
      <Tooltip content={t('journal.cell.down')}>
        <IconButton size="1" variant="ghost" color="gray" disabled={index === total - 1} onClick={() => moveCell(id, 1)} aria-label={t('journal.cell.down')}>
          ↓
        </IconButton>
      </Tooltip>
      <Tooltip content={t('journal.cell.delete')}>
        <IconButton size="1" variant="soft" color="red" onClick={remove} aria-label={t('journal.cell.delete')}>
          <TrashIcon />
        </IconButton>
      </Tooltip>
    </Flex>
  )
}

/** Reads like the finished journal; a click edits it, a click outside finishes. */
function TextCellView({ cell, index, preview }: { cell: TextCell; index: number; preview: boolean }) {
  const updateCell = useJournalStore((state) => state.updateCell)
  const [editing, setEditing] = useState(!cell.markdown.trim())
  if (preview) {
    if (!cell.markdown.trim()) return null
    // renderMarkdown escapes everything before adding its own tags.
    return <div className="journal-markdown journal-preview-text" dangerouslySetInnerHTML={{ __html: renderMarkdown(cell.markdown) }} />
  }
  return (
    <Card size="2" className="journal-cell journal-text">
      <Flex align="center" justify="between" mb="2">
        <Badge color="gray" variant="soft">
          {t('journal.cell.text')}
        </Badge>
        <CellActions id={cell.id} index={index} empty={!cell.markdown.trim()} />
      </Flex>
      {editing ? (
        <Box>
          <TextArea
            autoFocus={Boolean(cell.markdown.trim())}
            rows={Math.min(16, Math.max(4, cell.markdown.split('\n').length + 1))}
            value={cell.markdown}
            placeholder={t('journal.text.placeholder')}
            onChange={(event) => updateCell(cell.id, { markdown: event.target.value })}
            onBlur={() => cell.markdown.trim() && setEditing(false)}
            aria-label={t('journal.cell.text')}
          />
          <Text as="p" size="1" color="gray" mt="1">
            {t('journal.text.help')}
          </Text>
        </Box>
      ) : (
        <div
          className="journal-markdown"
          role="button"
          tabIndex={0}
          title={t('journal.text.clickToEdit')}
          onClick={(event) => (event.target as HTMLElement).tagName !== 'A' && setEditing(true)}
          onKeyDown={(event) => event.key === 'Enter' && setEditing(true)}
          // renderMarkdown escapes everything before adding its own tags.
          dangerouslySetInnerHTML={{ __html: renderMarkdown(cell.markdown) }}
        />
      )}
    </Card>
  )
}

/**
 * The blocks of a cell as a picture, for the preview: a copy of the canvas's drawing, cut to
 * the blocks. Nothing in it can be clicked, and the canvas itself stays as it is.
 */
function BlocksPicture({ workspace }: { workspace: Blockly.WorkspaceSvg }) {
  const box = useRef<HTMLDivElement | null>(null)
  useEffect(() => {
    const target = box.current
    const bounds = workspace.getBlocksBoundingBox()
    if (!target || bounds.right <= bounds.left) return
    const picture = workspace.getParentSvg().cloneNode(true) as SVGSVGElement
    // Only the blocks: no grid, scrollbars, zoom buttons, bin or warning bubbles.
    picture
      .querySelectorAll('.blocklyMainBackground, .blocklyScrollbarHorizontal, .blocklyScrollbarVertical, .blocklyZoom, .blocklyTrash, .blocklyBubbleCanvas')
      .forEach((part) => part.remove())
    const pad = 8
    const [width, height] = [bounds.right - bounds.left + 2 * pad, bounds.bottom - bounds.top + 2 * pad]
    picture.querySelector('.blocklyBlockCanvas')?.setAttribute('transform', `translate(${pad - bounds.left},${pad - bounds.top})`)
    picture.setAttribute('viewBox', `0 0 ${width} ${height}`)
    picture.setAttribute('width', String(width))
    picture.removeAttribute('height')
    picture.setAttribute('aria-hidden', 'true')
    picture.style.cssText = 'position: static; display: block; max-width: 100%; height: auto; background: transparent'
    // Blockly's styles (white text, the fields' colours) hang on the classes of the canvas's frame.
    const frame = document.createElement('div')
    frame.className = workspace.getInjectionDiv().className
    frame.style.cssText = 'position: static; height: auto; overflow: visible'
    frame.append(picture)
    target.replaceChildren(frame)
  }, [workspace])
  return <div ref={box} className="journal-blocks-picture" />
}

/** A data or analysis cell: its blocks, its run, its results, the Zwischenstand of a clicked step, a note. */
function BlockCellView({ cell, index, preview }: { cell: BlockCell; index: number; preview: boolean }) {
  const updateCell = useJournalStore((state) => state.updateCell)
  const setCode = useJournalStore((state) => state.setCode)
  const stored = useJournalStore((state) => state.runs[cell.id])
  const run = stored ?? runOf({}, cell.id)
  const code = useJournalStore((state) => state.codes[cell.id])
  const selectedId = useAppStore((state) => state.selectedBlockId)
  // Read so the results and the Zwischenstand follow each run.
  const snapshots = useAppStore((state) => state.snapshots)
  const [workspace, setWorkspace] = useState<Blockly.WorkspaceSvg | null>(null)
  const [showCode, setShowCode] = useState(false)
  const [showResult, setShowResult] = useState(true)
  const [showBlocks, setShowBlocks] = useState(false)

  // Made once: the canvas keeps its own blocks, and reports each change.
  const canvas = useMemo<CellCanvas>(
    () => ({
      initialState: cell.workspace,
      toolbox: cell.type === 'data' ? dataCellToolbox : analysisCellToolbox,
      onChange: (state, generated) => {
        useJournalStore.getState().updateCell(cell.id, { workspace: state })
        setCode(cell.id, generated)
      },
      onReady: (ready) => {
        setCanvas(cell.id, ready)
        setWorkspace(ready)
      },
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [cell.id],
  )

  const selected = workspace && selectedId ? workspace.getBlockById(selectedId) : null
  const showSnapshot = selected !== null && datasetOf(selected) !== null
  const running = run.status === 'running'

  // The finished data of this cell's datasets, after the run: what each one is now.
  const results = workspace && (run.status === 'done' || run.status === 'error') ? datasetResults(workspace, snapshots) : []
  return (
    <Card
      size="2"
      className={`journal-cell journal-${cell.type}${preview ? ' journal-preview-cell' : ''}`}
      id={`cell-${cell.id}`}
      // A cell without blocks has nothing to show; its canvas stays, hidden.
      style={preview && !hasBlocks(cell.workspace) ? { display: 'none' } : undefined}
    >
      {preview ? (
        <Flex align="center" justify="between" gap="2" wrap="wrap" mb="2">
          <Heading size="4">{cell.title}</Heading>
          <Button size="1" variant="ghost" color="gray" onClick={() => setShowBlocks(!showBlocks)} aria-expanded={showBlocks}>
            {t(showBlocks ? 'journal.preview.hideBlocks' : 'journal.preview.showBlocks')}
          </Button>
        </Flex>
      ) : (
      <>
      <div className="journal-cell-head">
        <Flex align="center" gap="2" className="journal-cell-name">
          <Badge color={cell.type === 'data' ? 'indigo' : 'orange'} variant="soft">
            {t(`journal.cell.${cell.type}`)}
          </Badge>
          <TextField.Root
            className="journal-cell-title"
            variant="soft"
            color="gray"
            value={cell.title}
            onChange={(event) => updateCell(cell.id, { title: event.target.value })}
            aria-label={t('journal.cell.titleLabel')}
          />
          <Badge color={STATUS_COLOR[run.status]} variant="soft">
            {t(`journal.status.${run.status}`)}
          </Badge>
        </Flex>
        <Flex align="center" gap="2" justify="end" wrap="wrap">
          <Button size="1" variant="soft" color="gray" onClick={() => setShowCode(!showCode)} aria-pressed={showCode}>
            {t(showCode ? 'journal.cell.hideCode' : 'journal.cell.showCode')}
          </Button>
          <Button size="1" color="grass" disabled={running} onClick={() => void runCell(cell.id)}>
            ▶ {t('journal.cell.run')}
          </Button>
          <CellActions id={cell.id} index={index} empty={!hasBlocks(cell.workspace)} />
        </Flex>
      </div>
      <Text as="p" size="1" color="gray" mb="2">
        {t(`journal.cell.${cell.type}.hint`)}
      </Text>
      </>
      )}

      {/* Out of sight in the preview, not removed: the runner and the results need the canvas, and the
          blocks' picture needs it drawn (a canvas that is not drawn can't measure its blocks). */}
      <div className={`journal-canvas${preview ? ' journal-canvas-away' : ''}`} aria-hidden={preview || undefined}>
        <BlocklyWorkspace cell={canvas} />
      </div>
      {preview && showBlocks && workspace && <BlocksPicture workspace={workspace} />}

      {!preview && showCode && <pre className="python-preview journal-code">{code?.shown || t('journal.cell.noCode')}</pre>}

      {run.status !== 'idle' && (
        <Box mt="3" className="journal-result" aria-live="polite">
          {!preview && (
          <Flex align="center" justify="between" gap="2" mb={showResult ? '2' : '0'}>
            <Heading size="3">{t('journal.result.title')}</Heading>
            <Button size="1" variant="ghost" color="gray" onClick={() => setShowResult(!showResult)} aria-expanded={showResult}>
              {t(showResult ? 'journal.result.hide' : 'journal.result.show')}
            </Button>
          </Flex>
          )}
          {(preview || showResult) && (
            <>
          {running && (
            <Text as="p" size="2" color="gray">
              {t('journal.result.running')}
            </Text>
          )}
          {!preview && run.status === 'stale' && (
            <Callout.Root color="blue" size="1" mb="2" role="status">
              <Callout.Text>{t('journal.cell.stale')}</Callout.Text>
            </Callout.Root>
          )}
          {run.error && (
            <Callout.Root color="red" size="1" mb="2" role="alert">
              <Callout.Text>
                <Text as="span" weight="bold">
                  {(() => {
                    if (run.error.title) return run.error.title
                    const failed = run.error.blockId && workspace ? workspace.getBlockById(run.error.blockId) : null
                    return failed ? t('error.title', { block: blockText(failed) }) : t('error.general')
                  })()}
                </Text>
                <br />
                {run.error.text}
              </Callout.Text>
            </Callout.Root>
          )}
          {run.hints.map((hint, i) => (
            <Callout.Root key={i} color="amber" size="1" mb="2" role="status">
              <Callout.Text>{hint}</Callout.Text>
            </Callout.Root>
          ))}
          {!running &&
            results.map((result) => (
              <Box key={result.blockId} className="journal-dataset-result">
                <Text as="p" size="2" weight="bold" mb="2">
                  {result.text}
                </Text>
                {result.snapshot.art === 'tabelle' ? (
                  <DataPreview
                    columns={result.snapshot.spalten}
                    types={result.snapshot.typen}
                    rows={result.snapshot.zeilen.slice(0, RESULT_ROWS)}
                    total={result.snapshot.anzahl}
                  />
                ) : (
                  !isEmpty(result.snapshot) && <pre className="snapshot-text journal-raw">{result.snapshot.text.slice(0, 3000)}</pre>
                )}
              </Box>
            ))}
          {!preview && !running && results.length > 0 && (
            <Text as="p" size="1" color="gray" mt="2">
              {t('journal.result.steps')}
            </Text>
          )}
          {!running && (run.views.length > 0 || (cell.type === 'analysis' && run.status === 'done' && results.length === 0)) && (
            <Box mt="2">
              <ResultsPanel views={run.views} ran={run.status === 'done'} workspace={workspace} />
            </Box>
          )}
          {!running && run.output.trim() && (
            <Box mt="2">
              <Text as="p" size="1" weight="bold" color="gray">
                {t('journal.result.output')}
              </Text>
              <pre className="python-output journal-output">{run.output.trim()}</pre>
            </Box>
          )}
            </>
          )}
        </Box>
      )}

      {!preview && showSnapshot && (
        <Box mt="3" className="journal-snapshot" id={`snapshot-${cell.id}`}>
          <Heading size="2" mb="2">
            {t('panel.snapshot')}
          </Heading>
          <SnapshotPanel busy={running} workspace={workspace} />
        </Box>
      )}

      {preview ? (
        cell.note.trim() && (
          <Text as="p" size="3" mt="3" className="journal-preview-note">
            {cell.note}
          </Text>
        )
      ) : (
      <Box mt="3">
        <Text as="label" size="1" weight="bold" color="gray">
          {t('journal.note.label')}
          <TextArea
            mt="1"
            rows={2}
            value={cell.note}
            placeholder={t(`journal.note.${cell.type}`)}
            onChange={(event) => updateCell(cell.id, { note: event.target.value })}
          />
        </Text>
      </Box>
      )}
    </Card>
  )
}

/** Where a new cell goes: between two cells, or the large choices at the end. */
function AddCell({ index, large = false }: { index: number; large?: boolean }) {
  const addCell = useJournalStore((state) => state.addCell)
  const add = (type: CellType) => {
    const id = addCell(type, index)
    requestAnimationFrame(() => document.getElementById(`cell-${id}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' }))
  }
  const types: CellType[] = ['text', 'data', 'analysis']
  if (large) {
    return (
      <Box mt="5">
        <Text as="p" size="2" color="gray" align="center" mb="2">
          {t('journal.add')}
        </Text>
        <div className="journal-add-cards">
          {types.map((type) => (
            <button key={type} type="button" className="journal-add-card" onClick={() => add(type)}>
              <Text as="div" weight="bold">
                + {t(`journal.cell.${type}`)}
              </Text>
              <Text as="div" size="1" color="gray">
                {t(`journal.cell.${type}.description`)}
              </Text>
            </button>
          ))}
        </div>
      </Box>
    )
  }
  return (
    <div className="journal-insert">
      <DropdownMenu.Root>
        <DropdownMenu.Trigger>
          <button type="button" className="journal-insert-button" aria-label={t('journal.add')}>
            +
          </button>
        </DropdownMenu.Trigger>
        <DropdownMenu.Content align="center">
          {types.map((type) => (
            <DropdownMenu.Item key={type} onSelect={() => add(type)}>
              {t(`journal.cell.${type}`)} – {t(`journal.cell.${type}.description`)}
            </DropdownMenu.Item>
          ))}
        </DropdownMenu.Content>
      </DropdownMenu.Root>
    </div>
  )
}

/**
 * "Link teilen": the whole journal in a link, ready to copy. Nothing is stored anywhere; the
 * dialog says what the reader gets, and warns when the link is long or the journal uses files
 * from this computer (which aren't in it).
 */
function ShareDialog() {
  const markShared = useJournalStore((state) => state.markShared)
  const [link, setLink] = useState<string | null>(null)
  const [copied, setCopied] = useState<'no' | 'yes' | 'failed'>('no')
  const field = useRef<HTMLInputElement | null>(null)
  const [usesFiles, setUsesFiles] = useState(false)

  const make = async () => {
    setLink(null)
    setCopied('no')
    const { journal } = useJournalStore.getState()
    setUsesFiles(journal.cells.some((cell) => cell.type !== 'text' && JSON.stringify(cell.workspace ?? {}).includes('"load_file"')))
    setLink(await shareLink(journal))
  }
  const copy = async () => {
    if (!link) return
    try {
      await navigator.clipboard.writeText(link)
      setCopied('yes')
    } catch {
      field.current?.select()
      setCopied('failed')
    }
    markShared()
  }

  return (
    <Dialog.Root onOpenChange={(open) => open && void make()}>
      <Dialog.Trigger>
        <Button variant="soft">{t('journal.share')}</Button>
      </Dialog.Trigger>
      <Dialog.Content maxWidth="560px">
        <Dialog.Title>{t('journal.share.title')}</Dialog.Title>
        <Dialog.Description size="2" mb="3">
          {t('journal.share.description')}
        </Dialog.Description>
        <TextField.Root
          ref={field}
          readOnly
          value={link ?? t('journal.share.making')}
          onFocus={(event) => event.target.select()}
          aria-label={t('journal.share.title')}
        />
        {link && link.length > LONG_LINK && (
          <Callout.Root color="amber" size="1" mt="3">
            <Callout.Text>{t('journal.share.long', { count: formatNumber(link.length) })}</Callout.Text>
          </Callout.Root>
        )}
        {usesFiles && (
          <Callout.Root color="amber" size="1" mt="3">
            <Callout.Text>{t('journal.share.files')}</Callout.Text>
          </Callout.Root>
        )}
        {copied === 'failed' && (
          <Text as="p" size="2" color="red" mt="2">
            {t('journal.share.copyFailed')}
          </Text>
        )}
        <Flex justify="end" gap="2" mt="4">
          <Dialog.Close>
            <Button variant="soft" color="gray">
              {t('journal.share.close')}
            </Button>
          </Dialog.Close>
          <Button disabled={!link} onClick={() => void copy()}>
            {copied === 'yes' ? t('journal.share.copied') : t('journal.share.copy')}
          </Button>
        </Flex>
      </Dialog.Content>
    </Dialog.Root>
  )
}

/** The five steps, which are done, and a tip for the next. */
function WorkflowStepper() {
  const journal = useJournalStore((state) => state.journal)
  const runs = useJournalStore((state) => state.runs)
  const snapshots = useAppStore((state) => state.snapshots)
  // The canvases are registered after the first render: count them in once they are.
  useJournalStore((state) => state.codes)
  const progress = workflowProgress(journal, runs, snapshots)
  const { current } = progress
  return (
    <Card size="2" mt="5" asChild>
      <nav aria-label={t('journal.workflow.label')}>
        <ol className="journal-steps">
          {STEPS.map((step, i) => (
            <li
              key={step}
              className={`journal-step${progress.done[step] ? ' done' : ''}${current === step ? ' current' : ''}`}
              aria-current={current === step ? 'step' : undefined}
            >
              <span className="journal-step-mark">{progress.done[step] ? '✓' : i + 1}</span>
              <span>{t(`journal.workflow.${step}`)}</span>
            </li>
          ))}
        </ol>
        <Callout.Root color="cyan" size="1" mt="3">
          <Callout.Text>
            {current ? (
              <>
                <Text weight="bold">{t(`journal.workflow.${current}`)}:</Text>{' '}
                {current === 'inspect' && progress.notInspected.length
                  ? t('journal.workflow.inspect.next', { names: progress.notInspected.map((n) => `„${n}“`).join(', ') })
                  : t(`journal.workflow.${current}.hint`)}
              </>
            ) : (
              t('journal.workflow.allDone')
            )}
          </Callout.Text>
        </Callout.Root>
      </nav>
    </Card>
  )
}

export function JournalApp() {
  const journal = useJournalStore((state) => state.journal)
  const setMeta = useJournalStore((state) => state.setMeta)
  const busy = useJournalStore((state) => Object.values(state.runs).some((run) => run.status === 'running'))
  const fileInput = useRef<HTMLInputElement | null>(null)
  // A shared journal (from a link) is only shown, never edited: its preview is all there is.
  const shared = sharedView.status !== 'own'
  const [preview, setPreview] = useState(shared)
  const codes = useJournalStore((state) => state.codes)
  const ranShared = useRef(false)

  // A shared journal computes its results by itself, once each cell's canvas has its code.
  useEffect(() => {
    if (sharedView.status !== 'shared' || ranShared.current) return
    const cells = journal.cells.filter((cell) => cell.type !== 'text' && hasBlocks(cell.workspace))
    if (!cells.every((cell) => codes[cell.id])) return
    ranShared.current = true
    if (cells.length) void runAll()
  }, [codes, journal.cells])

  /** The journal as a reader sees it. Cells not run yet, or changed since, run first so their results show. */
  const showPreview = () => {
    setPreview(true)
    window.scrollTo({ top: 0 })
    const { journal: current, runs } = useJournalStore.getState()
    const outdated = current.cells.some(
      (cell) => cell.type !== 'text' && hasBlocks(cell.workspace) && ['idle', 'stale'].includes(runs[cell.id]?.status ?? 'idle'),
    )
    if (outdated && !busy) void runAll()
  }

  // The result shows a dataset's finished data; inspecting it is following its steps: clicking one shows the data after it.
  useEffect(
    () =>
      useAppStore.subscribe((state) => {
        if (!state.selectedBlockId) return
        const found = findBlock(state.selectedBlockId)
        const dataset = found ? datasetOf(found.block) : null
        if (!found || !dataset || !state.snapshots[found.block.id]) return
        const cell = useJournalStore.getState().journal.cells.find((c) => c.id === found.cellId)
        if (cell?.type === 'data') useJournalStore.getState().markInspected(String(dataset.getFieldValue('NAME') ?? '').trim())
      }),
    [],
  )

  const startNew = () => {
    if (!window.confirm(t('journal.newConfirm'))) return
    stopJournal()
    useJournalStore.getState().replaceJournal(newJournal())
    // The canvases are made anew with the new cells.
    window.location.reload()
  }

  return (
    <Box className="journal-shell">
      <header className="journal-header">
        <Flex align="center" gap="3" wrap="wrap">
          <Heading size="6">spockly</Heading>
          <ModeSwitch mode="journal" />
          <Box flexGrow="1" />
          {busy ? (
            <Button color="red" onClick={stopJournal}>
              {t('run.stop')}
            </Button>
          ) : (
            !preview && (
              <Button color="grass" onClick={() => void runAll()}>
                ▶ {t('journal.runAll')}
              </Button>
            )
          )}
          {shared ? (
            <>
              {sharedView.status === 'shared' && (
                <Button variant="solid" onClick={takeOver}>
                  {t('journal.shared.take')}
                </Button>
              )}
              <Button variant="soft" onClick={openOwnJournal}>
                {t('journal.shared.own')}
              </Button>
            </>
          ) : preview ? (
            <Button variant="solid" onClick={() => setPreview(false)}>
              ✎ {t('journal.preview.edit')}
            </Button>
          ) : (
            <Tooltip content={t('journal.preview.tooltip')}>
              <Button variant="soft" onClick={showPreview}>
                {t('journal.preview')}
              </Button>
            </Tooltip>
          )}
          {!preview && <ShareDialog />}
          {!preview && (
          <DropdownMenu.Root>
            <DropdownMenu.Trigger>
              <Button variant="soft" color="gray">
                {t('journal.menu')} <DropdownMenu.TriggerIcon />
              </Button>
            </DropdownMenu.Trigger>
            <DropdownMenu.Content>
              <DropdownMenu.Item onSelect={startNew}>{t('journal.new')}</DropdownMenu.Item>
              <DropdownMenu.Separator />
              <DropdownMenu.Item onSelect={() => exportJournal(journal)}>{t('journal.export')}</DropdownMenu.Item>
              <DropdownMenu.Item onSelect={() => fileInput.current?.click()}>{t('journal.import')}</DropdownMenu.Item>
            </DropdownMenu.Content>
          </DropdownMenu.Root>
          )}
          <LanguageSwitch />
        </Flex>
        <input
          ref={fileInput}
          type="file"
          accept=".json,application/json"
          hidden
          onChange={(event) => {
            const file = event.target.files?.[0]
            event.target.value = ''
            if (file) void importJournal(file)
          }}
        />
      </header>

      <main className={`journal-page${preview ? ' journal-preview' : ''}`}>
        {preview && (
          <>
            {sharedView.status === 'broken' ? (
              <Callout.Root color="red" size="2" mb="4" role="alert">
                <Callout.Text>{t('journal.shared.broken')}</Callout.Text>
              </Callout.Root>
            ) : (
              <Callout.Root color="cyan" size="1" mb="4" role="status">
                <Callout.Text>
                  {shared
                    ? t('journal.shared.notice', {
                        when: sharedView.sharedAt ? t('journal.shared.at', { date: formatDate(sharedView.sharedAt.slice(0, 10)) }) : '',
                      })
                    : t('journal.preview.notice')}
                </Callout.Text>
              </Callout.Root>
            )}
            {sharedView.status !== 'broken' && (
              <Heading as="h1" size="8" className="journal-preview-heading">
                {journal.title.trim() || t('journal.untitled')}
              </Heading>
            )}
            {journal.author.trim() && (
              <Text as="p" size="3" color="gray" mt="1">
                {journal.author}
              </Text>
            )}
          </>
        )}
        {!preview && (
        <>
        <input
          className="journal-title"
          value={journal.title}
          onChange={(event) => setMeta({ title: event.target.value })}
          placeholder={t('journal.titlePlaceholder')}
          aria-label={t('journal.titlePlaceholder')}
        />
        <input
          className="journal-author"
          value={journal.author}
          onChange={(event) => setMeta({ author: event.target.value })}
          placeholder={t('journal.authorPlaceholder')}
          aria-label={t('journal.authorPlaceholder')}
        />
        <WorkflowStepper />
        </>
        )}
        <Box mt="5">
          {journal.cells.map((cell, index) => (
            <Box key={cell.id} className="journal-cell-slot">
              {!preview && index > 0 && <AddCell index={index} />}
              {cell.type === 'text' ? (
                <TextCellView cell={cell} index={index} preview={preview} />
              ) : (
                <BlockCellView cell={cell} index={index} preview={preview} />
              )}
            </Box>
          ))}
          {!preview && <AddCell index={journal.cells.length} large />}
        </Box>
      </main>
    </Box>
  )
}
