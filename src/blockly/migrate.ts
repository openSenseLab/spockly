import { migrateSelections } from './selection'
import { migrateValueSlots } from './valueInputs'

/** Block types that no longer exist: dropped on load, the blocks after them move up. */
const REMOVED_BLOCKS = new Set([
  // "select … as …" from the former Select tab (a data block's selection).
  'spk_select',
])

type BlockState = { type?: unknown; x?: number; y?: number; next?: { block?: BlockState } } & Record<string, unknown>

/** The block itself, or the first block after it that still exists (keeping a top block's position). */
const firstKept = (block: BlockState | undefined): BlockState | undefined => {
  let current = block
  while (current && REMOVED_BLOCKS.has(String(current.type))) current = current.next?.block
  if (current && block && current !== block && block.x !== undefined) return { ...current, x: block.x, y: block.y }
  return current
}

/** Drop removed block types anywhere in a serialized workspace (top blocks, inputs, next). */
const dropRemovedBlocks = <T>(state: T): T => {
  const visitEntries = (record: Record<string, unknown>) =>
    Object.fromEntries(Object.entries(record).map(([key, value]) => [key, visit(value)]))
  const visit = (node: unknown): unknown => {
    if (Array.isArray(node)) return node.map(visit)
    if (!node || typeof node !== 'object') return node
    const { block, blocks, ...rest } = node as Record<string, unknown>
    const result = visitEntries(rest)
    // A connection ({ block, shadow }) whose block was removed: its successor, or nothing.
    if (block && typeof block === 'object') {
      const kept = firstKept(block as BlockState)
      if (kept) result.block = visit(kept)
    } else if (block !== undefined) result.block = block
    // Top blocks of a workspace.
    if (Array.isArray(blocks)) result.blocks = (blocks as BlockState[]).map(firstKept).filter(Boolean).map(visit)
    else if (blocks !== undefined) result.blocks = visit(blocks)
    return result
  }
  return visit(state) as T
}

/**
 * Axis labels of charts were shadow blocks (not draggable). A typed label becomes a real text
 * block with the same text; an empty one is dropped (an empty gap means the column name).
 */
const realChartLabels = <T>(state: T): T => {
  const visit = (node: unknown): unknown => {
    if (Array.isArray(node)) return node.map(visit)
    if (!node || typeof node !== 'object') return node
    const record = Object.fromEntries(Object.entries(node).map(([key, value]) => [key, visit(value)])) as Record<string, unknown>
    if (record.type !== 'spk_show_chart' || !record.inputs || typeof record.inputs !== 'object') return record
    const inputs = Object.fromEntries(
      Object.entries(record.inputs as Record<string, { block?: unknown; shadow?: { fields?: { TEXT?: unknown } } }>).map(([name, connection]) => {
        if (!name.endsWith('_LABEL') || !connection?.shadow) return [name, connection]
        const { shadow, ...rest } = connection
        const text = String(shadow.fields?.TEXT ?? '')
        return [name, rest.block || !text.trim() ? rest : { ...rest, block: { type: 'text', fields: { TEXT: text } } }]
      }),
    )
    return { ...record, inputs }
  }
  return visit(state) as T
}

/** Bring a workspace saved by an older version up to date before Blockly loads it. */
export const migrateWorkspace = <T>(state: T): T =>
  realChartLabels(migrateSelections(migrateValueSlots(dropRemovedBlocks(state))))
