/**
 * The canvases of the journal's block cells, while they are on screen. A cell's blocks can use
 * the datasets of the cells above it, as Python has them from running those cells first.
 */
import type * as Blockly from 'blockly'

import { ownDatasetBlocks, setDatasetScope } from '../blocks/program'
import { isBlockCell, useJournalStore } from './store'

const canvases = new Map<string, Blockly.WorkspaceSvg>()

export const canvasOf = (cellId: string) => canvases.get(cellId) ?? null

export function setCanvas(cellId: string, workspace: Blockly.WorkspaceSvg | null) {
  if (workspace) canvases.set(cellId, workspace)
  else canvases.delete(cellId)
}

/** The cell a canvas belongs to, or null (e.g. a toolbox's flyout). */
export function cellOfCanvas(workspace: Blockly.Workspace): string | null {
  for (const [id, canvas] of canvases) if (canvas === workspace || canvas.id === workspace.id) return id
  return null
}

/** The block with this id, in whichever cell it is. */
export function findBlock(id: string): { block: Blockly.Block; cellId: string } | null {
  for (const [cellId, canvas] of canvases) {
    const block = canvas.getBlockById(id)
    if (block) return { block, cellId }
  }
  return null
}

/** The datasets of the block cells above the cell of `workspace`, top to bottom. */
function earlierDatasets(workspace: Blockly.Workspace): Blockly.Block[] {
  const own = cellOfCanvas(workspace)
  if (!own) return []
  const datasets: Blockly.Block[] = []
  for (const cell of useJournalStore.getState().journal.cells) {
    if (cell.id === own) break
    const canvas = isBlockCell(cell) ? canvases.get(cell.id) : undefined
    if (canvas) datasets.push(...ownDatasetBlocks(canvas))
  }
  return datasets
}

/** From now on, blocks look for datasets in the cells above them too. */
export const enableJournalScope = () => setDatasetScope({ earlier: earlierDatasets, journal: true })
