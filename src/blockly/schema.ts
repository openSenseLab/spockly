import type * as Blockly from 'blockly'

import { useKernelStore, type CoordinateSystem } from '../kernel/kernel'
import { toIdentifier } from './python'
import { selectionValue } from './selection'

export const PIPELINE = 'spk_pipeline'

const isStep = (block: Blockly.Block) =>
  block.type !== PIPELINE && block.type !== 'spk_map_layer' && !!block.previousConnection

const allColumns = () => {
  const columns = new Set<string>()
  for (const fields of Object.values(useKernelStore.getState().schemas)) {
    for (const field of fields) columns.add(field.name)
  }
  return [...columns]
}

const datasetColumns = (name: string) =>
  useKernelStore.getState().schemas[toIdentifier(name)]?.map((field) => field.name) ?? null

/**
 * The new columns of a pivot step: the distinct values of its "one column per" column (e.g. the sensor
 * names), as Python reported them for the pipeline's dataset (small columns only). Empty when unknown.
 */
const pivotColumns = (step: Blockly.Block): string[] => {
  const column = selectionValue(step, 'COLUMNS')
  let pipeline = step.getParent()
  while (pipeline && pipeline.type !== PIPELINE) pipeline = pipeline.getParent()
  const dataset = pipeline ? selectionValue(pipeline, 'DATASET') : ''
  const values = useKernelStore.getState().schemas[toIdentifier(dataset)]?.find((field) => field.name === column)?.values
  return (values ?? []).map(String)
}

/** Whether the dataset of a join step is already joined further up in the same pipeline (it would add nothing new). */
export const isRepeatedJoin = (step: Blockly.Block) => {
  const name = toIdentifier(selectionValue(step, 'DATASET'))
  for (let above = step.getPreviousBlock(); above && above.type !== PIPELINE; above = above.getPreviousBlock()) {
    if (above.type === 'spk_join' && toIdentifier(selectionValue(above, 'DATASET')) === name) return true
  }
  return false
}

/**
 * Whether a step's gaps are filled in. A step dragged in a moment ago changes nothing yet: its empty gaps
 * must not hide the columns the learner needs to fill them.
 */
const isComplete = (step: Blockly.Block) => {
  const field = (name: string) => selectionValue(step, name)
  switch (step.type) {
    case 'spk_pivot':
      return !!(field('COLUMNS') && field('VALUES') && field('INDEX'))
    case 'spk_group':
      return !!field('BY') && (field('AGG') === 'count' || !!field('COLUMN'))
    case 'spk_rename':
      return !!(field('COLUMN') && field('NAME'))
    case 'spk_join':
      return !!(field('DATASET') && field('COLUMN')) && !isRepeatedJoin(step)
    default:
      return true
  }
}

/** Apply what a step does to the column list, without running Python. */
const applyStep = (columns: string[], step: Blockly.Block): string[] => {
  const field = (name: string) => selectionValue(step, name)
  const add = (...names: string[]) => [...columns.filter((c) => !names.includes(c)), ...names]
  if (!isComplete(step)) return columns
  switch (step.type) {
    case 'spk_compute':
    case 'spk_distance':
    case 'spk_area':
    case 'spk_count_within':
    case 'spk_length':
    case 'spk_nearest':
      return add(field('NAME'))
    case 'spk_aggregate_within':
      return add(field('NAME') || (field('AGG') === 'count' ? 'count' : `${field('AGG')}_${field('COLUMN')}`))
    case 'spk_spatial_join': {
      const other = datasetColumns(field('DATASET')) ?? []
      return add(...other.filter((c) => c !== 'geometry' && !columns.includes(c)))
    }
    case 'spk_buffer':
    case 'spk_to_centroids':
      return columns.includes('geometry') ? columns : add('geometry')
    case 'spk_dissolve':
      return columns
    case 'spk_convex_hull':
      return ['geometry']
    case 'spk_grid':
      return ['geometry', 'count']
    case 'spk_points':
      return add('geometry')
    case 'spk_centroid':
      return add(...centreColumns(step))
    case 'spk_drop':
      return columns.filter((c) => c !== field('COLUMN'))
    case 'spk_rename':
      return columns.map((c) => (c === field('COLUMN') ? field('NAME') : c))
    case 'spk_group': {
      const agg = field('AGG')
      return [field('BY'), agg === 'count' ? 'count' : toIdentifier(`${agg}_${field('COLUMN')}`)]
    }
    case 'spk_join': {
      // As in the generated merge: columns both tables have (apart from the join column) keep their name here
      // and get the other dataset's name there (value, value_station2).
      const key = field('COLUMN')
      const suffix = `_${toIdentifier(field('DATASET'))}`
      const other = (datasetColumns(field('DATASET')) ?? []).filter((c) => c !== 'geometry' && c !== key)
      return [...columns, ...other.map((c) => (columns.includes(c) ? `${c}${suffix}` : c))]
    }
    case 'spk_pivot':
      return [field('INDEX'), ...pivotColumns(step)]
    default:
      return columns
  }
}

/**
 * Columns at the position of `block`, and the table they belong to: the pipeline's dataset
 * columns, transformed by every step above it (or a map layer's own dataset). Null when
 * unknown: outside a pipeline, or before the data block has run.
 */
/** Step inputs that take a column of the step's other dataset (DATASET field), not of the current table. */
export const OTHER_DATASET_INPUTS: Record<string, string> = { spk_aggregate_within: 'COLUMN' }

/** The other dataset when `block` sits in such an input, e.g. pm10 of stations in "mean pm10 of stations within". */
const otherDataset = (block: Blockly.Block | null): string | undefined => {
  const parent = block?.getParent()
  const input = parent && OTHER_DATASET_INPUTS[parent.type]
  if (!parent || !input || parent.getInputTargetBlock(input) !== block) return undefined
  return toIdentifier(selectionValue(parent, 'DATASET')) || undefined
}

export const columnsAt = (block: Blockly.Block | null): { dataset: string; columns: string[] } | null => {
  const other = otherDataset(block)
  if (other) {
    const columns = datasetColumns(other)
    return columns ? { dataset: other, columns } : null
  }
  // Map layers: another dataset's columns, or (current data) = the enclosing map block's position.
  let layer = block
  while (layer && layer.type !== 'spk_map_layer') layer = layer.getParent()
  if (layer) {
    const dataset = selectionValue(layer, 'DATASET')
    if (dataset) {
      const columns = datasetColumns(dataset)
      return columns ? { dataset: toIdentifier(dataset), columns } : null
    }
    block = layer.getSurroundParent()
  }
  const found = chainBefore(block)
  if (!found) return null
  const dataset = toIdentifier(selectionValue(found.pipeline, 'DATASET'))
  const base = datasetColumns(dataset)
  return base ? { dataset, columns: found.chain.reduce(applyStep, base).filter(Boolean) } : null
}

/** Columns available at the position of `block`; falls back to all known columns. */
export const columnsForBlock = (block: Blockly.Block | null): string[] => columnsAt(block)?.columns ?? allColumns()

/**
 * The table at the end of a "use dataset" block: its dataset and the columns after all its
 * steps, each with its kind when known (columns made by steps: number or unknown).
 */
export const pipelineColumns = (pipeline: Blockly.Block) => {
  // An empty gap has no dataset (toIdentifier would turn '' into a placeholder name).
  const name = selectionValue(pipeline, 'DATASET')
  const dataset = name ? toIdentifier(name) : ''
  const fields = useKernelStore.getState().schemas[dataset]
  if (!dataset || !fields) return { dataset, columns: null }
  const steps: Blockly.Block[] = []
  for (let step = pipeline.getInputTargetBlock('STEPS'); step; step = step.getNextBlock()) steps.push(step)
  const names = steps.reduce(applyStep, fields.map((field) => field.name)).filter(Boolean)
  const made = new Set(steps.flatMap(numericOutputs))
  const columns = names.map((name) => ({
    name,
    kind: made.has(name) ? 'number' : fields.find((field) => field.name === name)?.kind,
  }))
  return { dataset, columns }
}

/** Kind of `column` at the position of `block` (number, text, …), or undefined when unknown. */
export const columnKindAt = (block: Blockly.Block | null, column: string): string | undefined => {
  const other = otherDataset(block)
  if (other) return useKernelStore.getState().schemas[other]?.find((field) => field.name === column)?.kind
  if (isNumericColumn(block, column)) return 'number'
  const found = columnsAt(block)
  if (!found) return undefined
  return useKernelStore.getState().schemas[found.dataset]?.find((field) => field.name === column)?.kind
}

/** Columns a step adds that always hold numbers (measurements, counts, statistics). */
const numericOutputs = (step: Blockly.Block): string[] => {
  const field = (name: string) => selectionValue(step, name)
  if (!isComplete(step)) return []
  switch (step.type) {
    case 'spk_distance':
    case 'spk_area':
    case 'spk_length':
    case 'spk_nearest':
    case 'spk_count_within':
    case 'spk_compute':
      return [field('NAME')]
    case 'spk_aggregate_within':
      return [field('NAME') || (field('AGG') === 'count' ? 'count' : `${field('AGG')}_${field('COLUMN')}`)]
    case 'spk_group':
      return field('AGG') === 'count' ? ['count'] : [toIdentifier(`${field('AGG')}_${field('COLUMN')}`)]
    case 'spk_grid':
      return ['count']
    case 'spk_centroid':
      return centreColumns(step)
    case 'spk_pivot':
      return pivotColumns(step)
    default:
      return []
  }
}

/**
 * Whether a column holds numbers at the position of `block` (e.g. to pick a
 * continuous or a categorical colour scale). Undefined when unknown.
 */
export const isNumericColumn = (block: Blockly.Block | null, column: string): boolean | undefined => {
  const kinds = (name: string) => useKernelStore.getState().schemas[toIdentifier(name)]
  let layer = block
  while (layer && layer.type !== 'spk_map_layer') layer = layer.getParent()
  if (layer) {
    const dataset = selectionValue(layer, 'DATASET')
    if (dataset) {
      const field = kinds(dataset)?.find((f) => f.name === column)
      return field ? field.kind === 'number' : undefined
    }
    block = layer.getSurroundParent()
  }
  let step = block
  while (step && !isStep(step) && step.type !== PIPELINE) step = step.getParent()
  if (!step) return undefined
  let current: Blockly.Block | null = step.type === PIPELINE ? step : step.getPreviousBlock()
  const chain: Blockly.Block[] = []
  while (current && current.type !== PIPELINE) {
    chain.unshift(current)
    current = current.getPreviousBlock()
  }
  // The last step that produced the column decides; otherwise the dataset's own type.
  for (const previous of [...chain].reverse()) {
    if (numericOutputs(previous).includes(column)) return true
  }
  const field = current ? kinds(selectionValue(current, 'DATASET'))?.find((f) => f.name === column) : undefined
  return field ? field.kind === 'number' : undefined
}

const WGS84: CoordinateSystem = { crs: 'EPSG:4326', projected: false }

/** The pipeline block and the steps before `block` (in order), or null outside a pipeline. */
const chainBefore = (block: Blockly.Block | null) => {
  let step = block
  while (step && !isStep(step) && step.type !== PIPELINE) step = step.getParent()
  if (!step) return null
  const chain: Blockly.Block[] = []
  let current: Blockly.Block | null = step.type === PIPELINE ? step : step.getPreviousBlock()
  while (current && current.type !== PIPELINE) {
    chain.unshift(current)
    current = current.getPreviousBlock()
  }
  return current ? { pipeline: current, chain } : null
}

/**
 * Coordinate system of the data at the position of `block`: the dataset's own system
 * (reported by Python), changed by "transform coordinate system" or "create points".
 * Undefined when not known yet (before the first run).
 */
export const crsAt = (block: Blockly.Block | null): CoordinateSystem | undefined => {
  const found = chainBefore(block)
  if (!found) return undefined
  let system: CoordinateSystem | undefined =
    useKernelStore.getState().crs[toIdentifier(selectionValue(found.pipeline, 'DATASET'))]
  for (const step of found.chain) {
    if (step.type === 'spk_to_crs') {
      const crs = String(step.getFieldValue('CRS') ?? '')
      system = { crs, projected: crs !== 'EPSG:4326' }
    }
    if (step.type === 'spk_points') system = WGS84
  }
  return system
}

/** Names of the columns "add centre coordinates" creates: x/y in a metric system, lon/lat in degrees. */
export const centreColumns = (step: Blockly.Block): [string, string] =>
  String(step.getFieldValue('MODE') ?? 'own') === 'own' && crsAt(step)?.projected
    ? ['centroid_x', 'centroid_y']
    : ['centroid_lon', 'centroid_lat']
