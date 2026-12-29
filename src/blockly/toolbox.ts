import * as Blockly from 'blockly'

import { format, getMessages, type Messages } from '../i18n'
import { useKernelStore } from '../kernel/kernel'
import { toIdentifier } from './python'
import { COLOURS, setShowColumns } from './blocks'
import { knownDatasets, knownValues } from './fields'
import { LIBRARY_CATEGORY } from './library'
import { PIPELINE, OTHER_DATASET_INPUTS, pipelineColumns } from './schema'
import { COLUMN_TYPES, columnBlock, datasetBlock, selectionValue } from './selection'

const block = (type: string, extra: Record<string, unknown> = {}) => ({ kind: 'block', type, ...extra })

/** spk_compute with a ready-made "… × 1" calculation: a column block goes into the gap. */
const computeExample = {
  inputs: {
    VALUE: {
      block: {
        type: 'math_arithmetic',
        fields: { OP: 'MULTIPLY' },
        inputs: { B: { shadow: { type: 'math_number', fields: { NUM: 1 } } } },
      },
    },
  },
}

const label = (text: string) => ({ kind: 'label', text })

export const DATA_CATEGORY = 'SPK_DATA'

/** Load blocks for the lab, which has no separate data cells. */
const LAB_LOADS = ['spk_load_example', 'spk_load_file', 'spk_load_url', 'spk_load_gis_file', 'spk_load_gis_url']
/** Blocks that make a new table (or a single value) from loaded data. */
const TAKE_BLOCKS = ['spk_take_columns', 'spk_take_table', 'spk_take_value']

/**
 * The "Data" category, built each time it opens: one block per dataset, the blocks that work
 * with a dataset ("use dataset" comes with the first dataset already in its gap), then the
 * selections and columns.
 */
export const dataFlyout =
  (withLoad: boolean) =>
  (workspace: Blockly.WorkspaceSvg): Blockly.utils.toolbox.FlyoutItemInfoArray => {
    const t = getMessages().toolbox
    const names = knownDatasets(workspace)
    return [
      ...(withLoad ? [...LAB_LOADS.map((type) => block(type)), label(t.pickHint), ...TAKE_BLOCKS.map((type) => block(type)), { kind: 'sep', gap: 24 }] : []),
      label(t.datasets),
      ...(names.length ? names.map((name) => ({ kind: 'block', ...datasetBlock(name) })) : [label(t.datasetsNone)]),
      label(t.steps),
      block(PIPELINE, names[0] ? { inputs: { DATASET: { block: datasetBlock(names[0]) } } } : {}),
      block('spk_save'),
      block('spk_join'),
      ...pipelineColumnItems(workspace),
    ]
  }

/**
 * The columns of the tables this workspace works with: for each "use dataset" block the columns
 * at its end (after its steps), and the columns of map layers that draw another dataset.
 * A flyout can't know where a block will be dropped; an analysis block usually has one pipeline.
 */
const pipelineColumnItems = (workspace: Blockly.WorkspaceSvg): Blockly.utils.toolbox.FlyoutItemInfoArray => {
  const t = getMessages().toolbox
  const pipelines = workspace.getTopBlocks(true).filter((top) => top.type === PIPELINE)
  if (!pipelines.length) return [label(t.columnsNoPipeline)]
  const items: Blockly.utils.toolbox.FlyoutItemInfoArray = []
  const shown = new Set<string>()
  const section = (title: string, columns: { name: string; kind?: string }[] | null) => items.push(...columnSection(title, columns))
  for (const pipeline of pipelines) {
    const { dataset, columns } = pipelineColumns(pipeline)
    if (!dataset || shown.has(`pipeline:${dataset}`)) continue
    shown.add(`pipeline:${dataset}`)
    section(format(t.columnsOf, { dataset }), columns)
  }
  // Map layers that draw another dataset need that dataset's columns.
  for (const layer of workspace.getBlocksByType('spk_map_layer', false)) {
    const dataset = selectionValue(layer, 'DATASET')
    if (!dataset || shown.has(`layer:${dataset}`)) continue
    shown.add(`layer:${dataset}`)
    section(format(t.columnsOfLayer, { dataset }), useKernelStore.getState().schemas[toIdentifier(dataset)] ?? null)
  }
  // Steps that take a column of another dataset (mean pm10 of stations within …).
  for (const type of Object.keys(OTHER_DATASET_INPUTS)) {
    for (const step of workspace.getBlocksByType(type, false)) {
      const dataset = selectionValue(step, 'DATASET')
      if (!dataset || shown.has(`other:${dataset}`) || shown.has(`layer:${dataset}`)) continue
      shown.add(`other:${dataset}`)
      section(format(t.columnsOfOther, { dataset }), useKernelStore.getState().schemas[toIdentifier(dataset)] ?? null)
    }
  }
  return items
}

/**
 * One table's columns for a flyout: a label, then a typed column block per column (geometry left
 * out), or a note that the data block has to run first (columns unknown).
 */
const columnSection = (title: string, columns: { name: string; kind?: string }[] | null): Blockly.utils.toolbox.FlyoutItemInfoArray => [
  label(title),
  ...(columns
    ? columns
        .filter((column) => column.name !== 'geometry')
        .map((column) => {
          const type = column.kind ? COLUMN_TYPES[column.kind] : undefined
          return { kind: 'block', ...columnBlock(column.name, type ? { type } : undefined) }
        })
    : [label(getMessages().toolbox.columnsRunFirst)]),
]

// The button on "use dataset": the toolbox flyout with only that table's columns, to drag out.
setShowColumns((pipeline) => {
  const toolbox = pipeline.workspace.getToolbox()
  const flyout = toolbox?.getFlyout()
  if (!toolbox || !flyout) return
  const t = getMessages().toolbox
  const { dataset, columns } = pipelineColumns(pipeline)
  // Open it as the Data category, so it closes like any category (click on the workspace, a
  // drag out, or a click on "Data"); Blockly only closes the flyout of a selected category.
  const data = toolbox
    .getToolboxItems()
    .find((item) => item.isSelectable() && String((item as Blockly.ToolboxCategory).getContents?.()).startsWith(DATA_CATEGORY))
  if (data && toolbox.getSelectedItem() !== data) toolbox.setSelectedItem(data)
  flyout.show(dataset ? columnSection(format(t.columnsOf, { dataset }), columns) : [label(t.columnsNoDataset)])
})

/** Data cells only load data: a small always-open flyout instead of categories. */
export const buildDataToolbox = (t: Messages['toolbox']): Blockly.utils.toolbox.ToolboxDefinition => ({
  kind: 'flyoutToolbox',
  contents: [
    { kind: 'label', text: t.loadHint },
    block('spk_load_example'),
    block('spk_load_file'),
    block('spk_load_url'),
    { kind: 'label', text: t.gisHint },
    block('spk_load_gis_file'),
    block('spk_load_gis_url'),
    block('spk_make_spatial'),
    // New, smaller tables (and single JSON values) from the loaded data.
    { kind: 'label', text: t.pickHint },
    ...TAKE_BLOCKS.map((type) => block(type)),
  ],
})

export const VALUES_CATEGORY = 'SPK_VALUES'

/**
 * The "Values" category, built each time it opens: one ready block per value taken in a
 * data block (typed, so it only fits matching slots), then numbers, text and calculations.
 */
export const valuesFlyout = (workspace: Blockly.WorkspaceSvg): Blockly.utils.toolbox.FlyoutItemInfoArray => {
  const t = getMessages().toolbox
  // Values taken with "select value" in a data block, typed once Python has run.
  const taken = knownValues(workspace)
  return [
    { kind: 'label', text: t.valuesYours },
    ...taken.map((value) => block('spk_value', { fields: { NAME: value.name } })),
    ...(taken.length ? [] : [{ kind: 'label', text: t.valuesNone }]),
    { kind: 'label', text: t.valuesGeneral },
    block('spk_colour'),
    block('math_number'),
    block('math_arithmetic'),
    block('math_single'),
    block('text'),
  ]
}

/** Analysis toolbox; the lab also gets the load blocks, since it has no separate data cells. */
export const buildToolbox = (
  t: Messages['toolbox'],
  { withLoad = false } = {},
): Blockly.utils.toolbox.ToolboxDefinition => ({
  kind: 'categoryToolbox',
  contents: [
    // The lab's data category also holds the load blocks (see dataFlyout).
    { kind: 'category', name: t.data, colour: COLOURS.data, custom: withLoad ? `${DATA_CATEGORY}_LAB` : DATA_CATEGORY },
    {
      kind: 'category',
      name: t.transform,
      colour: COLOURS.transform,
      contents: [
        block('spk_filter'),
        block('spk_filter_in'),
        block('spk_rows'),
        block('spk_sort'),
        block('spk_head'),
        block('spk_group'),
        block('spk_pivot'),
        block('spk_compute', computeExample),
        block('spk_convert'),
        block('spk_round'),
        block('spk_rename'),
        block('spk_drop'),
        block('spk_drop_missing'),
      ],
    },
    {
      kind: 'category',
      name: t.spatial,
      colour: COLOURS.spatial,
      contents: [
        { kind: 'label', text: t.spatialCreate },
        block('spk_points'),
        block('spk_to_centroids'),
        block('spk_to_crs'),
        block('spk_centroid'),
        { kind: 'label', text: t.spatialMeasure },
        block('spk_distance'),
        block('spk_nearest'),
        block('spk_area'),
        block('spk_length'),
        { kind: 'label', text: t.spatialSelect },
        block('spk_near'),
        block('spk_inside'),
        { kind: 'label', text: t.spatialCombine },
        block('spk_spatial_join'),
        block('spk_count_within'),
        block('spk_aggregate_within', { fields: { NAME: 'mean_value', AGG: 'mean' } }),
        { kind: 'label', text: t.spatialProcess },
        block('spk_buffer'),
        block('spk_dissolve'),
        block('spk_convex_hull'),
        block('spk_grid'),
      ],
    },
    {
      kind: 'category',
      name: t.output,
      colour: COLOURS.output,
      contents: [
        block('spk_show_table'),
        block('spk_show_summary'),
        block('spk_show_chart'),
        block('spk_colour'),
        block('spk_map', { inputs: { LAYERS: { block: { type: 'spk_map_layer' } } } }),
        block('spk_map_layer'),
        block('spk_show_map'),
        block('spk_show_stat'),
      ],
    },
    {
      kind: 'category',
      name: t.values,
      colour: COLOURS.value,
      custom: VALUES_CATEGORY,
    },
    { kind: 'sep' },
    {
      kind: 'category',
      name: t.library,
      colour: '#7ab629',
      custom: LIBRARY_CATEGORY,
    },
    {
      kind: 'category',
      name: t.more,
      colour: '#868e96',
      contents: [
        {
          kind: 'category',
          name: t.programming,
          colour: '#868e96',
          contents: [
            block('text_print'),
            block('controls_if'),
            block('logic_compare'),
            block('controls_repeat_ext'),
            block('controls_forEach'),
            block('lists_create_with'),
          ],
        },
        {
          kind: 'category',
          name: t.variables,
          categorystyle: 'variable_category',
          custom: Blockly.VARIABLE_CATEGORY_NAME,
        },
      ],
    },
  ],
})
