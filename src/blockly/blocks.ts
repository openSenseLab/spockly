import * as Blockly from 'blockly'
import 'blockly/blocks'

import { format, getMessages, type Messages } from '../i18n'
import { SAMPLES } from '../journal/samples'
import { knownValues } from './fields'
import { toIdentifier } from './python'
import { PIPELINE, columnKindAt, columnsAt } from './schema'
import { COLOUR_CHECK, COLUMN_BLOCK, COLUMN_CHECK, COLUMN_TYPES, DATASET_BLOCK, DATASET_CHECK, colourSlot, columnSlot, datasetSlot } from './selection'
import { VALUE_SLOTS, addDefaultShadows, valueSlot } from './valueInputs'
import { newId } from '../utils/id'
import { useKernelStore } from '../kernel/kernel'

/** Block colours: blue and green from the Geoinformatik palette; white labels stay readable on all. */
export const COLOURS = {
  data: '#007eaa',
  transform: '#55821a',
  spatial: '#d9480f',
  output: '#9c36b5',
  value: '#4f6f86',
  column: '#0b7285',
} as const

type BlockMessages = Messages['blocks']
type Json = Record<string, unknown>

/** Column of the dataset chosen in the same block's DATASET field. */
const datasetColumn = (name: string) => ({ type: 'field_spk_dataset_column', name })
const dataset = (name: string) => ({ type: 'field_spk_dataset', name })
const input = (name: string, text: string) => ({ type: 'field_input', name, text })
const dropdown = (name: string, options: [string, string][]) => ({
  type: 'field_dropdown',
  name,
  options,
})

const aggOptions = (t: BlockMessages, withCount: boolean): [string, string][] => [
  ...(withCount ? [[t.agg.count, 'count'] as [string, string]] : []),
  [t.agg.mean, 'mean'],
  [t.agg.median, 'median'],
  [t.agg.sum, 'sum'],
  [t.agg.min, 'min'],
  [t.agg.max, 'max'],
  [t.agg.std, 'std'],
  [t.agg.nunique, 'nunique'],
]

/** The "Show" blocks: inputs sit outside, one per row, so the blocks plugged in read like a list. */
const EXTERNAL_INPUTS = ['spk_show_chart', 'spk_show_stat', 'spk_show_map', 'spk_map_layer']

/** Each block reads its texts from the active language when it is created. */
const define = (type: string, build: (t: BlockMessages) => Json, setup?: (block: Blockly.Block) => void) => {
  Blockly.Blocks[type] = {
    init(this: Blockly.Block) {
      const json = build(getMessages().blocks)
      // Blocks with slots keep them inline, so they read like a sentence with gaps. The "Show"
      // blocks are set to external explicitly: left unset, Blockly picks inline for them too.
      const external = EXTERNAL_INPUTS.includes(type)
      const slots = !external && (VALUE_SLOTS[type] || JSON.stringify(json).includes('"input_value"'))
      this.jsonInit(external ? { inputsInline: false, ...json } : slots ? { inputsInline: true, ...json } : json)
      addDefaultShadows(this)
      setup?.(this)
    },
  }
}

/** Dataset names become Python variables, so keep them valid identifiers while typing. */
const identifierNames = (block: Blockly.Block, ...fields: string[]) => {
  for (const name of fields) block.getField(name)?.setValidator((value: string) => toIdentifier(value))
}

/** Long web addresses would make blocks very wide: show the start, edit the full text. */
const shortUrl = (block: Blockly.Block) => {
  const field = block.getField('URL')
  if (field) field.maxDisplayLength = 32
}

const load = (json: Json): Json => ({
  previousStatement: 'load',
  nextStatement: 'load',
  colour: COLOURS.data,
  ...json,
})

// --- Loading data (data cells) -----------------------------------------------

define(
  'spk_load_example',
  (t) =>
    load({
      message0: t.loadExample,
      args0: [
        dropdown('EXAMPLE', SAMPLES.map((sample): [string, string] => [getMessages().samples[sample.id].title, sample.id])),
        input('NAME', 'stations'),
      ],
      tooltip: t.loadExampleTip,
    }),
  (block) => {
    identifierNames(block, 'NAME')
    // Keep the dataset name in sync with the chosen example until the learner renames it.
    block.getField('EXAMPLE')?.setValidator(function (this: Blockly.Field<string>, value: string) {
      const name = block.getField('NAME')
      if (name && name.getValue() === this.getValue()) name.setValue(value)
      return value
    })
  },
)

define(
  'spk_load_url',
  (t) =>
    load({
      message0: t.loadUrl,
      args0: [input('URL', 'https://'), input('NAME', 'data')],
      tooltip: t.loadUrlTip,
    }),
  (block) => {
    identifierNames(block, 'NAME')
    shortUrl(block)
  },
)

define(
  'spk_load_file',
  (t) =>
    load({
      message0: t.loadFile,
      args0: [{ type: 'field_spk_file', name: 'FILE' }, input('NAME', 'data')],
      tooltip: t.loadFileTip,
    }),
  (block) => identifierNames(block, 'NAME'),
)

define(
  'spk_load_gis_file',
  (t) =>
    load({
      message0: t.loadGisFile,
      args0: [{ type: 'field_spk_file', name: 'FILE' }],
      message1: t.gisLayerAs,
      args1: [{ type: 'field_spk_layer', name: 'LAYER' }, input('NAME', 'data')],
      colour: COLOURS.spatial,
      tooltip: t.loadGisFileTip,
    }),
  (block) => identifierNames(block, 'NAME'),
)

define(
  'spk_load_gis_url',
  (t) =>
    load({
      message0: t.loadGisUrl,
      args0: [input('URL', 'https://')],
      message1: t.gisLayerAs,
      args1: [{ type: 'field_spk_layer', name: 'LAYER' }, input('NAME', 'data')],
      colour: COLOURS.spatial,
      tooltip: t.loadGisUrlTip,
    }),
  (block) => {
    identifierNames(block, 'NAME')
    shortUrl(block)
  },
)

define('spk_make_spatial', (t) =>
  load({
    message0: t.makeSpatial,
    args0: [dataset('DATASET'), datasetColumn('LON'), datasetColumn('LAT')],
    colour: COLOURS.spatial,
    tooltip: t.makeSpatialTip,
  }),
)

// --- Selecting parts of a dataset (data cells) -----------------------------------
// "select … from raw as dataset …": a new, smaller table (or one JSON value) from loaded data.
// They never change the dataset they select from: the result always gets its own name.

const takeSetup = (block: Blockly.Block) => {
  identifierNames(block, 'NAME')
  block.setOnChange(function (this: Blockly.Block, event) {
    if (event.isUiEvent || this.isInFlyout) return
    const same = toIdentifier(String(this.getFieldValue('NAME') ?? '')) === toIdentifier(String(this.getFieldValue('DATASET') ?? ''))
    this.setWarningText(same ? getMessages().blocks.sameName : null)
  })
}

define(
  'spk_take_table',
  (t) =>
    load({
      message0: t.takeTable,
      args0: [dataset('DATASET'), { type: 'field_spk_json_table', name: 'PATH' }],
      message1: t.takeColumnsAs,
      args1: [{ type: 'field_spk_pick_columns', name: 'COLUMNS', value: '[]' }, input('NAME', 'table')],
      tooltip: t.takeTableTip,
    }),
  takeSetup,
)

define(
  'spk_take_columns',
  (t) =>
    load({
      message0: t.takeColumns,
      args0: [dataset('DATASET'), { type: 'field_spk_pick_columns', name: 'COLUMNS', value: '[]' }, input('NAME', 'selection')],
      tooltip: t.takeColumnsTip,
    }),
  takeSetup,
)

define(
  'spk_take_value',
  (t) =>
    load({
      message0: t.takeValue,
      args0: [dataset('DATASET'), { type: 'field_spk_json_value', name: 'PATH' }, input('NAME', 'value')],
      tooltip: t.takeValueTip,
    }),
  takeSetup,
)

define(
  'spk_take_stat',
  (t) =>
    load({
      message0: t.takeStat,
      args0: [
        dataset('DATASET'),
        dropdown('AGG', [...aggOptions(t, true), [t.agg.first, 'first']]),
        datasetColumn('COLUMN'),
        input('NAME', 'value'),
      ],
      tooltip: t.takeStatTip,
    }),
  takeSetup,
)

const step = (colour: string, json: Json): Json => ({
  previousStatement: 'step',
  nextStatement: 'step',
  colour,
  ...json,
})

// --- Data ------------------------------------------------------------------

/** Opens the columns of a "use dataset" block's table to drag out; set by the toolbox (which imports this module). */
let showColumns: (pipeline: Blockly.BlockSvg) => void = () => {}
export const setShowColumns = (show: typeof showColumns) => {
  showColumns = show
}

/** Three bars: the button on "use dataset" that shows the table's columns. */
const COLUMNS_ICON = `data:image/svg+xml,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><circle cx="8" cy="8" r="7.5" fill="#fff" fill-opacity=".25"/><path d="M4.5 4.5v7M8 4.5v7M11.5 4.5v7" stroke="#fff" stroke-width="2" stroke-linecap="round"/></svg>',
)}`

define(
  PIPELINE,
  (t) => ({
    message0: t.pipeline,
    args0: [datasetSlot('DATASET')],
    message1: '%1',
    args1: [{ type: 'input_statement', name: 'STEPS', check: 'step' }],
    colour: COLOURS.data,
    tooltip: t.pipelineTip,
  }),
  (block) => {
    // Only where blocks are edited: not in the toolbox, not in the reader view. Not saved.
    if (block.isInFlyout || block.workspace.options.readOnly) return
    const button = new Blockly.FieldImage(COLUMNS_ICON, 16, 16, getMessages().blocks.columnsButton, () => showColumns(block as Blockly.BlockSvg))
    button.setTooltip(getMessages().blocks.columnsButton)
    block.appendDummyInput('COLUMNS').appendField(button)
    block.moveInputBefore('COLUMNS', 'STEPS')
  },
)

define(
  'spk_save',
  (t) =>
    step(COLOURS.data, {
      message0: t.save,
      args0: [input('NAME', 'result')],
      tooltip: t.saveTip,
    }),
  (block) => identifierNames(block, 'NAME'),
)

define('spk_join', (t) =>
  step(COLOURS.data, {
    message0: t.join,
    args0: [datasetSlot('DATASET'), columnSlot('COLUMN')],
    tooltip: t.joinTip,
  }),
)

// --- Transform -------------------------------------------------------------

define('spk_filter', (t) =>
  step(COLOURS.transform, {
    message0: t.filter,
    args0: [
      columnSlot('COLUMN'),
      dropdown('OP', [
        ['=', 'eq'],
        ['≠', 'neq'],
        ['<', 'lt'],
        ['≤', 'lte'],
        ['>', 'gt'],
        ['≥', 'gte'],
        [t.ops.contains, 'contains'],
        [t.ops.missing, 'missing'],
        [t.ops.notmissing, 'notmissing'],
      ]),
      valueSlot('spk_filter', 'VALUE'),
    ],
    tooltip: t.filterTip,
  }),
)

define('spk_filter_in', (t) =>
  step(COLOURS.transform, {
    message0: t.filterIn,
    args0: [
      columnSlot('COLUMN'),
      dropdown('MODE', [
        [t.filterInModes.in, 'in'],
        [t.filterInModes.notIn, 'notin'],
      ]),
      { type: 'field_spk_values', name: 'VALUES', value: '[]' },
    ],
    tooltip: t.filterInTip,
  }),
)

define('spk_rows', (t) =>
  step(COLOURS.transform, {
    message0: t.rows,
    args0: [valueSlot('spk_rows', 'FROM'), valueSlot('spk_rows', 'TO')],
    tooltip: t.rowsTip,
  }),
)

define('spk_sort', (t) =>
  step(COLOURS.transform, {
    message0: t.sort,
    args0: [
      columnSlot('COLUMN'),
      dropdown('DIR', [
        [t.ascending, 'asc'],
        [t.descending, 'desc'],
      ]),
    ],
    tooltip: t.sortTip,
  }),
)

define('spk_head', (t) =>
  step(COLOURS.transform, {
    message0: t.head,
    args0: [valueSlot('spk_head', 'N')],
    tooltip: t.headTip,
  }),
)

define('spk_group', (t) =>
  step(COLOURS.transform, {
    message0: t.group,
    args0: [columnSlot('BY'), dropdown('AGG', aggOptions(t, true)), columnSlot('COLUMN')],
    tooltip: t.groupTip,
  }),
)

define('spk_pivot', (t) =>
  step(COLOURS.transform, {
    message0: t.pivot,
    args0: [columnSlot('COLUMNS'), columnSlot('VALUES'), columnSlot('INDEX')],
    tooltip: t.pivotTip,
  }),
)

define('spk_compute', (t) =>
  step(COLOURS.transform, {
    message0: t.compute,
    args0: [input('NAME', 'new_column'), { type: 'input_value', name: 'VALUE' }],
    tooltip: t.computeTip,
  }),
)

define('spk_convert', (t) =>
  step(COLOURS.transform, {
    message0: t.convert,
    args0: [
      columnSlot('COLUMN'),
      dropdown('TYPE', [
        [t.convertTypes.number, 'number'],
        [t.convertTypes.date, 'date'],
        [t.convertTypes.text, 'text'],
      ]),
    ],
    tooltip: t.convertTip,
  }),
)

define('spk_round', (t) =>
  step(COLOURS.transform, {
    message0: t.round,
    args0: [columnSlot('COLUMN'), valueSlot('spk_round', 'DIGITS')],
    tooltip: t.roundTip,
  }),
)

define('spk_rename', (t) =>
  step(COLOURS.transform, {
    message0: t.rename,
    args0: [columnSlot('COLUMN'), input('NAME', 'new_name')],
    tooltip: t.renameTip,
  }),
)

define('spk_drop', (t) =>
  step(COLOURS.transform, { message0: t.drop, args0: [columnSlot('COLUMN')], tooltip: t.dropTip }),
)

define('spk_drop_missing', (t) =>
  step(COLOURS.transform, {
    message0: t.dropMissing,
    args0: [columnSlot('COLUMN')],
    tooltip: t.dropMissingTip,
  }),
)

// --- Spatial ---------------------------------------------------------------


define('spk_points', (t) =>
  step(COLOURS.spatial, {
    message0: t.points,
    args0: [columnSlot('LON'), columnSlot('LAT')],
    tooltip: t.pointsTip,
  }),
)

define('spk_near', (t) =>
  step(COLOURS.spatial, {
    message0: t.near,
    args0: [valueSlot('spk_near', 'KM'), valueSlot('spk_near', 'LAT'), valueSlot('spk_near', 'LON')],
    tooltip: t.nearTip,
  }),
)

define('spk_distance', (t) =>
  step(COLOURS.spatial, {
    message0: t.distance,
    args0: [input('NAME', 'distance_km'), valueSlot('spk_distance', 'LAT'), valueSlot('spk_distance', 'LON')],
    tooltip: t.distanceTip,
  }),
)

define('spk_area', (t) =>
  step(COLOURS.spatial, {
    message0: t.area,
    args0: [input('NAME', 'area_km2')],
    tooltip: t.areaTip,
  }),
)

define('spk_count_within', (t) =>
  step(COLOURS.spatial, {
    message0: t.countWithin,
    args0: [input('NAME', 'count'), datasetSlot('DATASET')],
    tooltip: t.countWithinTip,
  }),
)

define('spk_centroid', (t) =>
  step(COLOURS.spatial, {
    message0: t.centroid,
    args0: [
      dropdown('MODE', [
        [t.centroidModes.own, 'own'],
        [t.centroidModes.wgs84, 'wgs84'],
      ]),
    ],
    tooltip: t.centroidTip,
  }),
)

define('spk_to_centroids', (t) =>
  step(COLOURS.spatial, {
    message0: t.toCentroids,
    args0: [
      dropdown('MODE', [
        [t.centreModes.centroid, 'centroid'],
        [t.centreModes.inside, 'inside'],
      ]),
    ],
    tooltip: t.toCentroidsTip,
  }),
)

define('spk_to_crs', (t) =>
  step(COLOURS.spatial, {
    message0: t.toCrs,
    args0: [
      dropdown('CRS', [
        [t.crsOptions.wgs84, 'EPSG:4326'],
        [t.crsOptions.utm32, 'EPSG:25832'],
        [t.crsOptions.laea, 'EPSG:3035'],
        [t.crsOptions.webMercator, 'EPSG:3857'],
      ]),
    ],
    tooltip: t.toCrsTip,
  }),
)

define('spk_length', (t) =>
  step(COLOURS.spatial, { message0: t.length, args0: [input('NAME', 'length_km')], tooltip: t.lengthTip }),
)

define('spk_nearest', (t) =>
  step(COLOURS.spatial, {
    message0: t.nearest,
    args0: [input('NAME', 'nearest_km'), datasetSlot('DATASET')],
    tooltip: t.nearestTip,
  }),
)

define('spk_inside', (t) =>
  step(COLOURS.spatial, {
    message0: t.inside,
    args0: [
      dropdown('MODE', [
        [t.insideModes.inside, 'inside'],
        [t.insideModes.outside, 'outside'],
      ]),
      datasetSlot('DATASET'),
    ],
    tooltip: t.insideTip,
  }),
)

define('spk_spatial_join', (t) =>
  step(COLOURS.spatial, { message0: t.spatialJoin, args0: [datasetSlot('DATASET')], tooltip: t.spatialJoinTip }),
)

define('spk_aggregate_within', (t) =>
  step(COLOURS.spatial, {
    message0: t.aggregateWithin,
    args0: [input('NAME', 'mean_value'), dropdown('AGG', aggOptions(t, true)), columnSlot('COLUMN'), datasetSlot('DATASET')],
    tooltip: t.aggregateWithinTip,
  }),
)

define('spk_buffer', (t) =>
  step(COLOURS.spatial, {
    message0: t.buffer,
    args0: [valueSlot('spk_buffer', 'METRES')],
    tooltip: t.bufferTip,
  }),
)

define('spk_dissolve', (t) =>
  step(COLOURS.spatial, { message0: t.dissolve, args0: [columnSlot('BY')], tooltip: t.dissolveTip }),
)

define('spk_convex_hull', (t) =>
  step(COLOURS.spatial, { message0: t.convexHull, tooltip: t.convexHullTip }),
)

define('spk_grid', (t) =>
  step(COLOURS.spatial, {
    message0: t.grid,
    args0: [
      dropdown('SHAPE', [
        [t.gridShapes.hexagon, 'hexagon'],
        [t.gridShapes.square, 'square'],
      ]),
      valueSlot('spk_grid', 'KM'),
    ],
    tooltip: t.gridTip,
  }),
)

// --- Outputs ---------------------------------------------------------------

define('spk_show_table', (t) =>
  step(COLOURS.output, {
    message0: t.showTable,
    args0: [input('TITLE', '')],
    tooltip: t.showTableTip,
  }),
)

define('spk_show_summary', (t) =>
  step(COLOURS.output, { message0: t.showSummary, tooltip: t.showSummaryTip }),
)

// Small round + / − buttons for blocks whose rows can be added and removed.
const buttonIcon = (path: string) =>
  `data:image/svg+xml,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><circle cx="8" cy="8" r="7.5" fill="#fff" fill-opacity=".25"/><path d="${path}" stroke="#fff" stroke-width="2" stroke-linecap="round"/></svg>`,
  )}`
const PLUS_ICON = buttonIcon('M8 4.5v7M4.5 8h7')
/** A text gap for an axis label: type a label or plug in a value block. */
const labelSlot = (name: string) => ({ type: 'input_value', name, check: 'String' })
const MINUS_ICON = buttonIcon('M4.5 8h7')

define(
  'spk_show_chart',
  (t) =>
    step(COLOURS.output, {
      message0: t.showChart,
      args0: [
        dropdown('KIND', [
          [t.charts.bar, 'bar'],
          [t.charts.line, 'line'],
          [t.charts.scatter, 'scatter'],
          [t.charts.histogram, 'histogram'],
        ]),
      ],
      message1: t.chartX,
      args1: [columnSlot('X')],
      message2: t.chartLabel,
      args2: [labelSlot('X_LABEL')],
      message3: t.chartY,
      args3: [columnSlot('Y')],
      message4: t.chartLabel,
      args4: [labelSlot('Y_LABEL')],
      // The + adds another y axis (with its label), inserted above this row.
      message5: '%1 %2',
      args5: [{ type: 'field_image', name: 'ADD_Y', src: PLUS_ICON, width: 16, height: 16, alt: t.chartAddY }, { type: 'input_dummy', name: 'Y_ADD' }],
      // Only shown with two or more y axes.
      message6: `${t.chartLayout} %2`,
      args6: [
        dropdown('LAYOUT', [
          [t.chartLayouts.together, 'together'],
          [t.chartLayouts.stacked, 'stacked'],
        ]),
        { type: 'input_dummy', name: 'LAYOUT_ROW' },
      ],
      // How data points are drawn; only shown for line and scatter charts. The first option is the default.
      message7: `${t.chartPoints} %2`,
      args7: [
        dropdown('POINTS', [
          [t.chartPointsOptions.small, 'small'],
          [t.chartPointsOptions.none, 'none'],
          [t.chartPointsOptions.large, 'large'],
        ]),
        { type: 'input_dummy', name: 'POINTS_ROW' },
      ],
      // Line and scatter charts zoom to the data; "0" shows the whole range from zero (bars always start at 0).
      message8: `${t.chartYStart} %2`,
      args8: [
        dropdown('YSTART', [
          [t.chartYStarts.data, 'data'],
          [t.chartYStarts.zero, 'zero'],
        ]),
        { type: 'input_dummy', name: 'YSTART_ROW' },
      ],
      message9: t.chartColor,
      args9: [colourSlot('COLOR')],
      message10: t.chartTitle,
      args10: [input('TITLE', '')],
      tooltip: t.showChartTip,
    }),
  (block) => {
    yAxes(block)
    kindRows(block)
  },
)

/** The "data points" and "y axis from" rows only matter for line and scatter charts: hidden for bars and histograms. */
const kindRows = (block: Blockly.Block) => {
  const update = (kind: string) => {
    const shown = kind === 'line' || kind === 'scatter'
    block.getInput('POINTS_ROW')?.setVisible(shown)
    block.getInput('YSTART_ROW')?.setVisible(shown)
    // Redraw only a block that is set up: while loading, Blockly draws everything afterwards.
    if (block.rendered && block.initialized) (block as Blockly.BlockSvg).render()
  }
  block.getField('KIND')?.setValidator((kind: string) => {
    update(kind)
    return kind
  })
  update(String(block.getFieldValue('KIND')))
}

/** Extra state of "show chart": the input names of the extra y axes, in order ({ yAxes: 3 } is an older count). */
type YAxesState = { yAxes?: string[] | number; labels?: Record<string, string> } | null

/**
 * "show chart" takes several y axes to compare columns (e.g. temperature and humidity over
 * time): + adds a row, the − of a row removes it. Each extra row has a stable input name
 * (Y_1a2b3c4d, its label Y_1a2b3c4d_LABEL), so removing one moves no blocks between rows and
 * undo puts everything back where it was.
 */
const yAxes = (block: Blockly.Block) => {
  const t = getMessages().blocks
  const axisLabel = t.chartY.replace('%1', '').trim()
  const labelLabel = t.chartLabel.replace('%1', '').trim()
  let extra: string[] = []

  /** A y axis row and its label gap (empty: the column name; a text block from "Values" sets a label). */
  const addRow = (name: string) => {
    const remove = new Blockly.FieldImage(MINUS_ICON, 16, 16, t.chartRemoveY, () => removeRow(name))
    block.appendValueInput(name).setCheck(COLUMN_CHECK).appendField(axisLabel).appendField(remove)
    block.appendValueInput(`${name}_LABEL`).setCheck('String').appendField(labelLabel)
  }

  /** Make the rows match `names`: drop the others, add the missing ones, keep the order. */
  const shape = (names: string[]) => {
    for (const name of extra.filter((old) => !names.includes(old))) {
      block.removeInput(name)
      block.removeInput(`${name}_LABEL`)
    }
    for (const name of names.filter((wanted) => !block.getInput(wanted))) addRow(name)
    for (const name of names) {
      block.moveInputBefore(name, 'Y_ADD')
      block.moveInputBefore(`${name}_LABEL`, 'Y_ADD')
    }
    extra = [...names]
    block.getInput('LAYOUT_ROW')?.setVisible(extra.length > 0)
    // Redraw only a block that is set up (+ / − clicks, undo). While a workspace loads, this runs
    // before the block tree is set up: rendering then would draw the not yet initialised blocks
    // around it (e.g. the dataset in "use dataset") without their text, and they would stay empty.
    if (block.rendered && block.initialized) (block as Blockly.BlockSvg).render()
  }

  const state = (): YAxesState => (extra.length ? { yAxes: [...extra] } : null)
  /** For undo. Blocks in a removed row (column, label) are unplugged first, so undo plugs them back. */
  const undoState = () => JSON.stringify(state() ?? {})
  /** Change the rows as one undoable step: the block changes plus the new shape. */
  const change = (edit: () => void) => {
    if (!block.isEditable() || block.isInFlyout) return
    const before = undoState()
    Blockly.Events.setGroup(true)
    try {
      edit()
      Blockly.Events.fire(new Blockly.Events.BlockChange(block, 'mutation', null, before, undoState()))
    } finally {
      Blockly.Events.setGroup(false)
    }
  }

  const removeRow = (name: string) =>
    change(() => {
      // Unplug first (a move event), so undo plugs the blocks back into this row.
      for (const input of [name, `${name}_LABEL`]) {
        const target = block.getInputTargetBlock(input)
        if (target && !target.isShadow()) {
          target.unplug()
          target.dispose()
        }
      }
      shape(extra.filter((other) => other !== name))
    })

  ;(block.getField('ADD_Y') as Blockly.FieldImage | null)?.setOnClickHandler(() => change(() => shape([...extra, `Y_${newId().slice(0, 8)}`])))

  const mixin = block as Blockly.Block & { saveExtraState: () => YAxesState; loadExtraState: (state: YAxesState) => void }
  mixin.saveExtraState = state
  mixin.loadExtraState = (saved) => {
    const yAxes = saved?.yAxes
    // Older form: a count of rows.
    const names = Array.isArray(yAxes) ? yAxes : typeof yAxes === 'number' ? Array.from({ length: Math.max(0, yAxes - 1) }, (_, i) => `Y${i + 2}`) : []
    // An older undo state may carry `labels` (from label shadows): real label blocks come back by themselves.
    shape(names)
  }
  shape([])
}

define('spk_show_map', (t) =>
  step(COLOURS.output, {
    message0: t.showMap,
    args0: [colourSlot('COLOR')],
    message1: t.chartTitle,
    args1: [input('TITLE', '')],
    tooltip: t.showMapTip,
  }),
)

define('spk_map', (t) =>
  step(COLOURS.output, {
    message0: t.map,
    args0: [input('TITLE', '')],
    message1: t.mapBasemap,
    args1: [
      dropdown('BASEMAP', [
        [t.basemaps.light, 'light'],
        [t.basemaps.osm, 'osm'],
        [t.basemaps.topo, 'topo'],
        [t.basemaps.satellite, 'satellite'],
      ]),
    ],
    message2: '%1',
    args2: [{ type: 'input_statement', name: 'LAYERS', check: 'layer' }],
    tooltip: t.mapTip,
  }),
)

define('spk_map_layer', (t) => ({
  message0: t.mapLayer,
  args0: [
    datasetSlot('DATASET'),
    dropdown('STYLE', [
      [t.mapStyles.auto, 'auto'],
      [t.mapStyles.points, 'points'],
      [t.mapStyles.bubbles, 'bubbles'],
      [t.mapStyles.areas, 'areas'],
      [t.mapStyles.lines, 'lines'],
    ]),
  ],
  message1: t.mapLayerColor,
  args1: [colourSlot('COLOR')],
  message2: t.mapLayerSize,
  args2: [columnSlot('SIZE')],
  message3: t.mapLayerLabel,
  args3: [columnSlot('LABEL')],
  previousStatement: 'layer',
  nextStatement: 'layer',
  colour: COLOURS.output,
  tooltip: t.mapLayerTip,
}))

define('spk_show_stat', (t) =>
  step(COLOURS.output, {
    message0: t.showStat,
    args0: [
      dropdown('AGG', aggOptions(t, true)),
      columnSlot('COLUMN'),
      input('LABEL', ''),
    ],
    tooltip: t.showStatTip,
  }),
)

// --- Columns, datasets and values -------------------------------------------
// One small block per column ("pm10"), dataset ("stations") and taken value ("total"),
// offered in the toolbox. They plug into the slots of the analysis blocks.

/** Workspace a block will be used in: for a block in the toolbox flyout, the one it is dropped into. */
const homeWorkspace = (block: Blockly.Block) =>
  (block.workspace as { targetWorkspace?: Blockly.Workspace | null }).targetWorkspace ?? block.workspace

/** Set the output check computed by `checkOf` now and whenever the workspace changes. */
/** Blocks whose check or warning depends on the data: refreshed after every change and after a run. */
type Refreshable = Blockly.Block & { refreshData?: () => void }

const typedOutput = (
  block: Blockly.Block,
  checkOf: (block: Blockly.Block) => string[] | null,
  after?: (block: Blockly.Block) => void,
) => {
  const refresh = () => {
    const connection = block.outputConnection
    if (block.isDisposed() || !connection) return
    const check = checkOf(block)
    if (JSON.stringify(connection.getCheck()) !== JSON.stringify(check)) connection.setCheck(check)
    after?.(block)
  }
  ;(block as Refreshable).refreshData = refresh
  // One handler only: setOnChange replaces an earlier one.
  block.setOnChange((event) => {
    if (!event.isUiEvent) refresh()
  })
  // After loading: the field value is set once init has returned.
  queueMicrotask(refresh)
}

const label = (name: string) => ({ type: 'field_label_serializable', name, text: '' })

/**
 * Column and value blocks from the toolbox carry their type (NumberColumn, Number, …) so a
 * block not placed yet already fits only matching slots; it is saved with the block.
 * (Older journals also saved a reference into a dataset here: only its type is kept.)
 */
const savedTypes = new WeakMap<Blockly.Block, string>()
const savedType = (block: Blockly.Block) => savedTypes.get(block)

const withType = (block: Blockly.Block) => {
  const mixin = block as Blockly.Block & {
    saveExtraState: () => { type: string } | null
    loadExtraState: (state: { type?: unknown } | null) => void
  }
  mixin.saveExtraState = () => {
    const type = savedType(block)
    return type ? { type } : null
  }
  mixin.loadExtraState = (state) => {
    if (typeof state?.type === 'string') savedTypes.set(block, state.type)
    else savedTypes.delete(block)
  }
}

// --- Colours -------------------------------------------------------------------

/** A fixed colour, for the colour gap of charts and maps (instead of colouring by a column). */
define('spk_colour', (t) => ({
  message0: '%1',
  args0: [{ type: 'field_spk_colour', name: 'COLOUR' }],
  output: COLOUR_CHECK,
  colour: COLOURS.output,
  tooltip: t.colourTip,
}))

/** A value's check is its type (Number, String, Boolean) once Python has run, so it only fits matching slots. */
const valueCheck = (block: Blockly.Block) => {
  const saved = savedType(block)
  if (saved) return [saved]
  const name = toIdentifier(String(block.getFieldValue('NAME') ?? ''))
  const type = knownValues(homeWorkspace(block)).find((value) => value.name === name)?.type
  return type ? [type] : null
}

/**
 * A column fits every column slot; numeric columns also fit calculations and the filter's
 * value slot (as "NumberColumn"), so "pm10 > limit" and "pm10 × 2" work, "first pm10 rows" does not.
 * The kind comes from the table at the block's position; a block not placed yet keeps the
 * type it got in the toolbox.
 */
const columnCheck = (block: Blockly.Block) => {
  const saved = savedType(block)
  const name = String(block.getFieldValue('COLUMN') ?? '')
  const kind = columnKindAt(block, name)
  if (kind) return COLUMN_TYPES[kind] ? [COLUMN_CHECK, COLUMN_TYPES[kind]] : [COLUMN_CHECK]
  if (saved) return [COLUMN_CHECK, saved]
  // Kind not known yet (before the first run): keep the gap it was loaded into.
  const current = block.outputConnection?.getCheck()
  if (block.outputConnection?.isConnected() && current) return current
  return [COLUMN_CHECK]
}

/** Until its kind is known, a column block may go into any column gap (so saved journals load). */
const ANY_COLUMN = [COLUMN_CHECK, ...new Set(Object.values(COLUMN_TYPES))]

/**
 * A column is a name in the table of the "use dataset" block it sits in. Warn when it sits
 * outside one, or when that table has no such column at this position (e.g. after grouping).
 */
const columnWarning = (block: Blockly.Block) => {
  if (block.isInFlyout) return
  const t = getMessages().blocks
  const column = String(block.getFieldValue('COLUMN') ?? '')
  if (block.getRootBlock().type !== PIPELINE) {
    // Outside a pipeline a column has no table: it makes no code.
    block.setWarningText(t.columnOutside)
    return
  }
  const found = columnsAt(block)
  block.setWarningText(found && !found.columns.includes(column) ? format(t.columnMissing, { dataset: found.dataset, column }) : null)
}

// After a run the columns are known (or changed): refresh checks and warnings everywhere.
useKernelStore.subscribe((state, previous) => {
  if (state.schemas === previous.schemas) return
  for (const workspace of Blockly.Workspace.getAll()) {
    for (const block of workspace.getAllBlocks(false)) (block as Refreshable).refreshData?.()
  }
})

define(
  COLUMN_BLOCK,
  (t) => ({ message0: '%1', args0: [label('COLUMN')], output: ANY_COLUMN, colour: COLOURS.column, tooltip: t.columnValueTip }),
  (block) => {
    withType(block)
    typedOutput(block, columnCheck, columnWarning)
  },
)

define(DATASET_BLOCK, (t) => ({
  message0: '%1',
  args0: [label('NAME')],
  output: DATASET_CHECK,
  colour: COLOURS.data,
  tooltip: t.datasetBlockTip,
}))

define(
  'spk_value',
  (t) => ({ message0: '%1', args0: [label('NAME')], output: null, colour: COLOURS.value, tooltip: t.useValueTip }),
  (block) => {
    withType(block)
    typedOutput(block, valueCheck)
  },
)

// Calculations ("pm10 × 2") take numeric columns as well as numbers.
for (const [type, inputs] of [
  ['math_arithmetic', ['A', 'B']],
  ['math_single', ['NUM']],
] as const) {
  const original = Blockly.Blocks[type].init as (this: Blockly.Block) => void
  Blockly.Blocks[type].init = function (this: Blockly.Block) {
    original.call(this)
    for (const input of inputs) this.getInput(input)?.setCheck(['Number', 'NumberColumn'])
  }
}
