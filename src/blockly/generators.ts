import type * as Blockly from 'blockly'
import { Order, pythonGenerator, type PythonGenerator } from 'blockly/python'

import { parsePath, parseSelection, pythonTable, pythonValue } from '../journal/extract'
import { SAMPLES, sampleUrl } from '../journal/samples'
import { useKernelStore } from '../kernel/kernel'
import { CATEGORICAL, SEQUENTIAL } from '../components/outputs/palette'
import { getEditorContext } from './context'
import { csvDateOptions, csvOptions, downloadName, formatOf, gisPath, literal, str, toIdentifier } from './python'
import { PIPELINE, centreColumns, crsAt, isNumericColumn, isRepeatedJoin } from './schema'
import { selectionValue } from './selection'
import { shadowValue } from './valueInputs'
import { parseValues } from './valuePicker'

/**
 * Every block generates plain Python: pandas, GeoPandas, Altair and folium.
 * The only thing the app adds is display(), which works like in Jupyter.
 */

/** A field's value, or the column / dataset name on the block in the slot of that name. */
const f = (block: Blockly.Block, name: string) => selectionValue(block, name)
/** The colour of a colour block in the gap `input` (e.g. "#2a78d6"), if one is plugged in. */
const fixedColour = (block: Blockly.Block, input: string) => {
  const target = block.getInputTargetBlock(input)
  return target?.type === 'spk_colour' && target.isEnabled() ? String(target.getFieldValue('COLOUR') ?? '') || undefined : undefined
}
/** The name shown on a column / value block (used as column name in a chart's table). */
const labelOf = (block: Blockly.Block) => String(block.getFieldValue('COLUMN') ?? block.getFieldValue('NAME') ?? '')
/** An axis label as Python: the text of a text block, or the value block plugged in; '' when empty (column name). */
const axisLabel = (block: Blockly.Block, generator: PythonGenerator, input: string) => {
  const target = block.getInputTargetBlock(input)
  if (!target?.isEnabled()) return ''
  if (target.type === 'text') {
    const text = String(target.getFieldValue('TEXT') ?? '').trim()
    return text ? str(text) : ''
  }
  return generator.valueToCode(block, input, Order.NONE)
}

/**
 * A number slot (see valueInputs): the number typed into its shadow block, or the Python
 * expression of the value block plugged into it (e.g. a value taken in a data block).
 */
const slot = (block: Blockly.Block, generator: PythonGenerator, name: string, order: Order = Order.NONE) => {
  const typed = shadowValue(block, name)
  if (typed !== undefined) {
    const value = Number(typed) || 0
    return { value, code: String(value) }
  }
  return { value: undefined, code: generator.valueToCode(block, name, order) || '0' }
}

/** Whole numbers for positions and counts: written as they are, or int(…) around an expression. */
const whole = (block: Blockly.Block, generator: PythonGenerator, name: string, offset = 0) => {
  const { value, code } = slot(block, generator, name, Order.FUNCTION_CALL)
  if (value !== undefined) return String(Math.max(0, Math.round(value) + offset))
  return offset ? `max(0, int(${code}) ${offset < 0 ? '-' : '+'} ${Math.abs(offset)})` : `int(${code})`
}
const col = (name: string) => `df[${str(name)}]`
/** Vega-Lite reads "." (and "[ ]") in a field name as a path into nested data, e.g. "PM2.5" or "lastMeasurement.value". */
const isPath = (name: string) => /[.[\]]/.test(name)
/** A column name as a chart field: such characters escaped ("PM2\\.5"), so the column itself is meant. */
const chartField = (name: string) => str(name.replace(/[.[\]]/g, '\\$&'))
const dataset = (block: Blockly.Block, name = 'DATASET') => toIdentifier(f(block, name))

const IMPORTS = {
  pd: 'import pandas as pd',
  gpd: 'import geopandas as gpd',
  np: 'import numpy as np',
  alt: 'import altair as alt',
  json: 'import json',
  requests: 'import requests',
  folium: 'import folium',
  branca: 'import branca',
  xyz: 'import xyzservices.providers as xyz',
  point: 'from shapely.geometry import Point',
  shapes: 'from shapely.geometry import Polygon, box',
} as const

/** Register an import; Blockly's Python generator puts all imports at the top of the code. */
const addImports = (generator: PythonGenerator, ...keys: (keyof typeof IMPORTS)[]) => {
  const definitions = (generator as unknown as { definitions_: Record<string, string> }).definitions_
  for (const key of keys) definitions[`import_${key}`] = IMPORTS[key]
}

/** Column kind (number, text, …) as last reported by Python, to write the right literal. */
const kindOf = (column: string) => {
  for (const fields of Object.values(useKernelStore.getState().schemas)) {
    const field = fields.find((candidate) => candidate.name === column)
    if (field) return field.kind
  }
  return undefined
}

const isNumeric = (column: string) => kindOf(column) === 'number'

pythonGenerator.addReservedWords(
  'df,chart_data,pd,gpd,np,alt,json,requests,folium,branca,xyz,Point,Polygon,box,display,m,chart,joined,nearest,points,grid,cells,size,centre,centres,xmin,ymin,xmax,ymax,r,file,item,item2,item3,key,value',
)

type Generator = (block: Blockly.Block, generator: PythonGenerator) => string

// --- Loading data (data cells) ------------------------------------------------

const loadJson = (name: string, source: string, format: 'geojson' | 'json', fromFile: boolean, generator: PythonGenerator) => {
  addImports(generator, 'json', ...(fromFile ? [] : (['requests'] as const)))
  const read = fromFile ? `json.load(open(${str(source)}, encoding="utf-8"))` : `requests.get(${str(source)}).json()`
  if (format === 'geojson') {
    addImports(generator, 'gpd')
    return `${name}_json = ${read}\n${name} = gpd.GeoDataFrame.from_features(${name}_json, crs="EPSG:4326")\n`
  }
  addImports(generator, 'pd')
  return `${name}_json = ${read}\n${name} = pd.json_normalize(${name}_json)\n`
}

/** GDAL formats via gpd.read_file; files from the web are downloaded into the working folder first. */
const loadGis = (name: string, source: string, layer: string, fromUrl: boolean, generator: PythonGenerator) => {
  addImports(generator, 'gpd')
  let file = source
  let code = ''
  if (fromUrl) {
    addImports(generator, 'requests')
    file = downloadName(source)
    code += `with open(${str(file)}, "wb") as file:\n    file.write(requests.get(${str(source)}).content)\n`
  }
  return code + `${name} = gpd.read_file(${str(gisPath(file))}${layer ? `, layer=${str(layer)}` : ''})\n`
}

const toPoints = (name: string, lon: string, lat: string, generator: PythonGenerator) => {
  addImports(generator, 'gpd')
  return `${name} = gpd.GeoDataFrame(${name}, geometry=gpd.points_from_xy(${name}[${str(lon)}], ${name}[${str(lat)}]), crs="EPSG:4326")\n`
}

/** Python that turns text columns holding ISO dates and times (e.g. "2026-12-28T17:50:00Z") into dates. */
const isoDates = (name: string) =>
  `# text columns that hold dates and times become dates\n` +
  `for column in ${name}.select_dtypes("object"):\n` +
  `    dates = pd.to_datetime(${name}[column], errors="coerce", format="ISO8601")\n` +
  `    if dates.notna().mean() > 0.9:\n` +
  `        ${name}[column] = dates\n`

const sameAsSource = (block: Blockly.Block) => dataset(block, 'NAME') === dataset(block)
const sameNameComment = (block: Blockly.Block) =>
  `# ${dataset(block, 'NAME')}: choose a name that differs from the dataset, so the dataset stays as it is\n`

const loaders: Record<string, Generator> = {
  spk_load_example: (block, generator) => {
    const name = dataset(block, 'NAME')
    const sample = SAMPLES.find((s) => s.id === f(block, 'EXAMPLE')) ?? SAMPLES[0]
    if (sample.format === 'geojson') return loadJson(name, sampleUrl(sample), 'geojson', false, generator)
    addImports(generator, 'pd')
    const dates = sample.parseDates ? `, parse_dates=[${sample.parseDates.map(str).join(', ')}]` : ''
    let code = `${name} = pd.read_csv(${str(sampleUrl(sample))}${dates})\n`
    if (sample.lonLat) code += toPoints(name, sample.lonLat[0], sample.lonLat[1], generator)
    return code
  },
  spk_load_url: (block, generator) => {
    const name = dataset(block, 'NAME')
    const url = f(block, 'URL').trim()
    const format = formatOf(url)
    if (format === 'gis') return loadGis(name, url, '', true, generator)
    if (format !== 'csv') return loadJson(name, url, format, false, generator)
    addImports(generator, 'pd')
    // The file is only known after downloading it: text columns that hold ISO dates become dates.
    return `${name} = pd.read_csv(${str(url)})\n${isoDates(name)}`
  },
  spk_load_file: (block, generator) => {
    const name = dataset(block, 'NAME')
    const file = f(block, 'FILE')
    const content = getEditorContext().fileContent(file)
    const format = formatOf(file, content)
    if (format === 'gis') return loadGis(name, file, '', false, generator)
    if (format !== 'csv') return loadJson(name, file, format, true, generator)
    addImports(generator, 'pd')
    return `${name} = pd.read_csv(${str(file)}${csvOptions(content)}${csvDateOptions(content)})\n`
  },
  spk_load_gis_file: (block, generator) => loadGis(dataset(block, 'NAME'), f(block, 'FILE'), f(block, 'LAYER'), false, generator),
  spk_load_gis_url: (block, generator) => loadGis(dataset(block, 'NAME'), f(block, 'URL').trim(), f(block, 'LAYER'), true, generator),
  spk_make_spatial: (block, generator) => toPoints(dataset(block), f(block, 'LON'), f(block, 'LAT'), generator),

  // Parts of a dataset: JSON is read from <name>_json, the parsed file the load blocks keep.
  // The source dataset is never changed; a result with the same name would replace it.
  spk_take_table: (block, generator) => {
    if (sameAsSource(block)) return sameNameComment(block)
    const selection = parseSelection(f(block, 'PATH'))
    if (!selection) return `# ${dataset(block, 'NAME')}: choose a list in the block (run the data block first)\n`
    addImports(generator, 'pd')
    const name = dataset(block, 'NAME')
    // JSON has no date type: times such as "2026-12-28T17:50:00Z" become dates, e.g. for a timeline.
    return pythonTable(name, `${dataset(block)}_json`, selection, parseValues(f(block, 'COLUMNS')).map(String)) + isoDates(name)
  },
  spk_take_columns: (block) => {
    if (sameAsSource(block)) return sameNameComment(block)
    const columns = parseValues(f(block, 'COLUMNS')).map(String)
    const selected = columns.length ? `[[${columns.map(str).join(', ')}]]` : ''
    return `${dataset(block, 'NAME')} = ${dataset(block)}${selected}.copy()\n`
  },
  spk_take_value: (block) => {
    if (sameAsSource(block)) return sameNameComment(block)
    const path = parsePath(f(block, 'PATH'))
    const name = dataset(block, 'NAME')
    if (!path) return `# ${name}: choose a value in the block (run the data block first)\n`
    return `${pythonValue(name, `${dataset(block)}_json`, path)}print(${str(`${name}:`)}, ${name})\n`
  },
  spk_take_stat: (block) => {
    if (sameAsSource(block)) return sameNameComment(block)
    const name = dataset(block, 'NAME')
    const source = dataset(block)
    const agg = f(block, 'AGG')
    const column = f(block, 'COLUMN')
    if (!column && agg !== 'count') return `# ${name}: choose a column in the block (run the data block first)\n`
    const values = `${source}[${str(column)}]`
    const expression =
      agg === 'count'
        ? column
          ? `int(${values}.count())`
          : `len(${source})`
        : agg === 'first'
          ? `${values}.dropna().iloc[0]`
          : agg === 'nunique'
            ? `int(${values}.nunique())`
            : `${values}.${agg}()`
    return `${name} = ${expression}\nprint(${str(`${name}:`)}, ${name})\n`
  },
}

// --- Pipelines: df is the data flowing through the steps ------------------------

const OPERATORS: Record<string, string> = { eq: '==', neq: '!=', lt: '<', lte: '<=', gt: '>', gte: '>=' }

/**
 * Where to measure. Data in a metric (projected) system such as EPSG:25832 is used as it is;
 * data in degrees (WGS 84) is projected to its UTM zone first and the result converted back.
 */
const measure = (block: Blockly.Block) => {
  const projected = crsAt(block)?.projected ?? false
  return {
    projected,
    /** The data in metres */
    metric: projected ? 'df' : 'df.to_crs(df.estimate_utm_crs())',
    /** The metric system as an expression */
    system: projected ? 'df.crs' : 'df.estimate_utm_crs()',
    /** Back to the data's own system after measuring in UTM */
    back: projected ? '' : '.to_crs(df.crs)',
  }
}

const gridSize = (block: Blockly.Block, generator: PythonGenerator) => {
  const { value, code } = slot(block, generator, 'KM', Order.MULTIPLICATIVE)
  return value !== undefined ? String(value * 1000) : `${code} * 1000`
}

const steps: Record<string, Generator> = {
  [PIPELINE]: (block, generator) => {
    if (!f(block, 'DATASET')) return `# use dataset: put a dataset block into the gap\n`
    const first = block.getInputTargetBlock('STEPS')
    const body = first ? (generator.blockToCode(first) as string) : ''
    return `df = ${dataset(block)}.copy()\n${body}\n`
  },
  spk_save: (block) => `${dataset(block, 'NAME')} = df.copy()\n`,
  spk_join: (block) =>
    !f(block, 'DATASET') || !f(block, 'COLUMN')
      ? '# join: choose a dataset and a column\n'
      : isRepeatedJoin(block)
        ? `# join: ${dataset(block)} is already joined above\n`
        : // Columns both tables have keep their name here and get the joined dataset's name there (value, value_station2),
        // so several joins never collide (pandas' default _x/_y would on the third one).
        `df = df.merge(${dataset(block)}.drop(columns="geometry", errors="ignore"), on=${str(f(block, 'COLUMN'))}, how="left", suffixes=("", ${str(`_${dataset(block)}`)}))\n`,
  spk_filter: (block, generator) => {
    const column = f(block, 'COLUMN')
    const op = f(block, 'OP')
    if (op === 'missing') return `df = df[${col(column)}.isna()]\n`
    if (op === 'notmissing') return `df = df[${col(column)}.notna()]\n`
    // Typed into the block: written to match the column. A value block: used as it is.
    const typed = shadowValue(block, 'VALUE')
    const plugged = () => generator.valueToCode(block, 'VALUE', Order.RELATIONAL) || 'None'
    if (op === 'contains') {
      const text = typed !== undefined ? str(typed) : `str(${generator.valueToCode(block, 'VALUE', Order.NONE) || '""'})`
      return `df = df[${col(column)}.astype(str).str.contains(${text}, case=False, na=False)]\n`
    }
    return `df = df[${col(column)} ${OPERATORS[op]} ${typed !== undefined ? literal(typed, kindOf(column)) : plugged()}]\n`
  },
  spk_filter_in: (block) => {
    const values = parseValues(f(block, 'VALUES'))
      .map((value) => (typeof value === 'boolean' ? (value ? 'True' : 'False') : typeof value === 'number' ? String(value) : str(value)))
      .join(', ')
    return `df = df[${f(block, 'MODE') === 'notin' ? '~' : ''}${col(f(block, 'COLUMN'))}.isin([${values}])]\n`
  },
  // Positions as people count them (1 = first row); iloc counts from 0 and excludes the end.
  spk_rows: (block, generator) => `df = df.iloc[${whole(block, generator, 'FROM', -1)}:${whole(block, generator, 'TO')}]\n`,
  spk_sort: (block) => `df = df.sort_values(${str(f(block, 'COLUMN'))}, ascending=${f(block, 'DIR') === 'asc' ? 'True' : 'False'})\n`,
  spk_head: (block, generator) => `df = df.head(${whole(block, generator, 'N')})\n`,
  spk_group: (block) => {
    const by = str(f(block, 'BY'))
    const agg = f(block, 'AGG')
    const column = f(block, 'COLUMN')
    const named = agg === 'count' ? `count=(${by}, "size")` : `${toIdentifier(`${agg}_${column}`)}=(${str(column)}, ${str(agg)})`
    return `df = df.groupby(${by}, as_index=False).agg(${named})\n`
  },
  spk_pivot: (block) => {
    const [columns, values, index] = ['COLUMNS', 'VALUES', 'INDEX'].map((name) => f(block, name))
    if (!columns || !values || !index) return '# one column per …: fill in all three gaps\n'
    // mean: two values for the same row and column (e.g. a repeated measurement) don't stop the step.
    return (
      `df = df.pivot_table(index=${str(index)}, columns=${str(columns)}, values=${str(values)}, aggfunc="mean").reset_index()\n` +
      `df.columns.name = None\n`
    )
  },
  spk_compute: (block, generator) => {
    const value = generator.valueToCode(block, 'VALUE', Order.NONE) || 'None'
    return `df[${str(f(block, 'NAME'))}] = ${value}\n`
  },
  spk_convert: (block, generator) => {
    addImports(generator, 'pd')
    const column = f(block, 'COLUMN')
    const to = f(block, 'TYPE')
    const expression =
      to === 'number' ? `pd.to_numeric(${col(column)}, errors="coerce")` : to === 'date' ? `pd.to_datetime(${col(column)}, errors="coerce")` : `${col(column)}.astype(str)`
    return `df[${str(column)}] = ${expression}\n`
  },
  spk_round: (block, generator) => `df[${str(f(block, 'COLUMN'))}] = ${col(f(block, 'COLUMN'))}.round(${whole(block, generator, 'DIGITS')})\n`,
  spk_rename: (block) => `df = df.rename(columns={${str(f(block, 'COLUMN'))}: ${str(f(block, 'NAME'))}})\n`,
  spk_drop: (block) => `df = df.drop(columns=[${str(f(block, 'COLUMN'))}])\n`,
  spk_drop_missing: (block) => `df = df.dropna(subset=[${str(f(block, 'COLUMN'))}])\n`,

  // Spatial: GeoPandas. Measurements happen in a metric UTM projection estimated from the data.
  spk_points: (block, generator) => {
    addImports(generator, 'gpd')
    return `df = gpd.GeoDataFrame(df, geometry=gpd.points_from_xy(${col(f(block, 'LON'))}, ${col(f(block, 'LAT'))}), crs="EPSG:4326")\n`
  },
  // Centroid: computed in metres (UTM). Point inside: always within the shape, even for concave ones.
  spk_to_centroids: (block) => {
    if (f(block, 'MODE') === 'inside') return `df["geometry"] = df.representative_point()\n`
    const { metric, back } = measure(block)
    return `df["geometry"] = ${metric}.centroid${back}\n`
  },
  spk_to_crs: (block) => `df = df.to_crs(${str(f(block, 'CRS'))})\n`,
  // Coordinates in the data's own system (x/y in metres for EPSG:25832) or as longitude/latitude.
  spk_centroid: (block) => {
    const { metric, back } = measure(block)
    const [x, y] = centreColumns(block)
    const target = f(block, 'MODE') === 'wgs84' ? '.to_crs("EPSG:4326")' : back
    return `centres = ${metric}.centroid${target}\ndf[${str(x)}] = centres.x\ndf[${str(y)}] = centres.y\n`
  },
  spk_near: (block, generator) => {
    addImports(generator, 'gpd', 'point')
    return (
      `centre = gpd.GeoSeries([Point(${slot(block, generator, 'LON').code}, ${slot(block, generator, 'LAT').code})], crs="EPSG:4326").to_crs(${measure(block).system})\n` +
      `df = df[${measure(block).projected ? 'df' : 'df.to_crs(centre.crs)'}.distance(centre.iloc[0]) <= ${slot(block, generator, 'KM', Order.MULTIPLICATIVE).code} * 1000]\n`
    )
  },
  spk_distance: (block, generator) => {
    addImports(generator, 'gpd', 'point')
    return (
      `centre = gpd.GeoSeries([Point(${slot(block, generator, 'LON').code}, ${slot(block, generator, 'LAT').code})], crs="EPSG:4326").to_crs(${measure(block).system})\n` +
      `df[${str(f(block, 'NAME'))}] = ${measure(block).projected ? 'df' : 'df.to_crs(centre.crs)'}.distance(centre.iloc[0]) / 1000\n`
    )
  },
  spk_area: (block) => `df[${str(f(block, 'NAME'))}] = ${measure(block).metric}.area / 1e6\n`,
  spk_length: (block) => `df[${str(f(block, 'NAME'))}] = ${measure(block).metric}.length / 1000\n`,
  spk_nearest: (block, generator) => {
    addImports(generator, 'gpd')
    const name = str(f(block, 'NAME'))
    return (
      `nearest = gpd.sjoin_nearest(${measure(block).metric}, ${dataset(block)}.to_crs(${measure(block).system})[["geometry"]], distance_col=${name})\n` +
      `df[${name}] = nearest.groupby(level=0)[${name}].min() / 1000\n`
    )
  },
  spk_inside: (block) => `df = df[${f(block, 'MODE') === 'outside' ? '~' : ''}df.within(${dataset(block)}.to_crs(df.crs).union_all())]\n`,
  spk_spatial_join: (block, generator) => {
    addImports(generator, 'gpd')
    return `df = gpd.sjoin(df, ${dataset(block)}.to_crs(df.crs), how="left", predicate="within").drop(columns="index_right")\n`
  },
  spk_count_within: (block, generator) => {
    addImports(generator, 'gpd')
    return (
      `joined = gpd.sjoin(${dataset(block)}[["geometry"]].to_crs(df.crs), df[["geometry"]], predicate="within")\n` +
      `df[${str(f(block, 'NAME'))}] = joined.groupby("index_right").size().reindex(df.index, fill_value=0)\n`
    )
  },
  spk_aggregate_within: (block, generator) => {
    addImports(generator, 'gpd')
    const agg = f(block, 'AGG')
    const column = f(block, 'COLUMN')
    const name = str(f(block, 'NAME') || `${agg}_${column}`)
    if (agg === 'count' || !column) {
      return (
        `joined = gpd.sjoin(${dataset(block)}[["geometry"]].to_crs(df.crs), df[["geometry"]], predicate="within")\n` +
        `df[${name}] = joined.groupby("index_right").size().reindex(df.index, fill_value=0)\n`
      )
    }
    return (
      `joined = gpd.sjoin(${dataset(block)}[[${str(column)}, "geometry"]].to_crs(df.crs), df[["geometry"]], predicate="within")\n` +
      `df[${name}] = joined.groupby("index_right")[${str(column)}].${agg}().reindex(df.index)\n`
    )
  },
  spk_buffer: (block, generator) => `df["geometry"] = ${measure(block).metric}.buffer(${slot(block, generator, 'METRES').code})${measure(block).back}\n`,
  spk_dissolve: (block) => (f(block, 'BY') ? `df = df.dissolve(by=${str(f(block, 'BY'))}, as_index=False)\n` : `df = df.dissolve()\n`),
  spk_convex_hull: (_block, generator) => {
    addImports(generator, 'gpd')
    return `df = gpd.GeoDataFrame(geometry=[df.union_all().convex_hull], crs=df.crs)\n`
  },
  spk_grid: (block, generator) => {
    addImports(generator, 'gpd', 'np', 'shapes')
    const hexagon = f(block, 'SHAPE') === 'hexagon'
    const cells = hexagon
      ? `r = size / np.sqrt(3)\n` +
        `cells = [\n` +
        `    Polygon([(x + r * np.cos(np.radians(a)), y + r * np.sin(np.radians(a))) for a in range(30, 390, 60)])\n` +
        `    for i, y in enumerate(np.arange(ymin, ymax + 1.5 * r, 1.5 * r))\n` +
        `    for x in np.arange(xmin - (i % 2) * size / 2, xmax + size, size)\n` +
        `]\n`
      : `cells = [box(x, y, x + size, y + size) for x in np.arange(xmin, xmax + size, size) for y in np.arange(ymin, ymax + size, size)]\n`
    return (
      `points = ${measure(block).metric}\n` +
      `xmin, ymin, xmax, ymax = points.total_bounds\n` +
      `size = ${gridSize(block, generator)}\n` +
      cells +
      `grid = gpd.GeoDataFrame(geometry=cells, crs=points.crs)\n` +
      `grid["count"] = gpd.sjoin(points[["geometry"]], grid, predicate="within").groupby("index_right").size().reindex(grid.index, fill_value=0)\n` +
      `df = grid[grid["count"] > 0]${measure(block).back}\n`
    )
  },

  // Outputs
  spk_show_table: (block) => (f(block, 'TITLE') ? `display(df.style.set_caption(${str(f(block, 'TITLE'))}))\n` : `display(df)\n`),
  spk_show_summary: () => `display(df.describe())\n`,
  // Columns come in as blocks (stations["pm10"], or df["pm10"] inside a pipeline on stations).
  spk_show_stat: (block, generator) => {
    const agg = f(block, 'AGG')
    const target = block.getInputTargetBlock('COLUMN')
    const values = target?.isEnabled() ? generator.valueToCode(block, 'COLUMN', Order.MEMBER) : ''
    const label = f(block, 'LABEL') || `${agg} ${values ? labelOf(target!) : ''}`.trim()
    if (!values && agg !== 'count') return `# show ${agg}: put a column block into the gap\n`
    const value = !values ? 'len(df)' : agg === 'count' ? `${values}.count()` : agg === 'nunique' ? `${values}.nunique()` : `round(${values}.${agg}(), 2)`
    return `print(${str(`${label}:`)}, ${value})\n`
  },
  spk_show_chart: (block, generator) => {
    addImports(generator, 'alt', 'pd')
    const kind = f(block, 'KIND')
    const title = f(block, 'TITLE')
    // The chart's table is built from the column blocks plugged in: x, the y axes and colour.
    const used = new Set<string>()
    const column = (input: string) => {
      const target = block.getInputTargetBlock(input)
      const code = target?.isEnabled() ? generator.valueToCode(block, input, Order.NONE) : ''
      if (!code) return undefined
      const base = labelOf(target!) || input.toLowerCase()
      let name = base
      for (let n = 2; used.has(name); n++) name = `${base}_${n}`
      used.add(name)
      // An escaped name would show its backslash as the axis title: such columns get their name as title.
      return { name, code, label: axisLabel(block, generator, `${input}_LABEL`) || (isPath(name) ? str(name) : '') }
    }
    const xColumn = column('X')
    if (!xColumn) return `# chart: put a column block into "x axis"\n`
    // Y, then the extra y axes in the order of the rows. Histograms count rows: they use no y axis.
    const yInputs = block.inputList.map((input) => input.name).filter((name) => /^Y(\d+|_[0-9a-f]+)?$/.test(name))
    const yColumns = yInputs.map(column).filter((entry) => entry !== undefined)
    const ys = kind === 'histogram' ? yColumns.slice(0, 1) : yColumns
    const several = kind !== 'histogram' && ys.length > 1
    const together = several && f(block, 'LAYOUT') !== 'stacked'
    // A colour block instead of a column: one colour for all marks. Drawn together, the series take the colours.
    const fixed = together ? undefined : fixedColour(block, 'COLOR')
    const colorColumn = together || fixed ? undefined : column('COLOR')

    const x = xColumn.name
    const color = colorColumn?.name ?? ''
    const colorEncoding = !color ? [] : isPath(color) ? [`color=alt.Color(${chartField(color)}, title=${str(color)})`] : [`color=${str(color)}`]
    // Drawn together, a series' label is its name in the table, so legend and tooltip show it.
    const key = (entry: { name: string; label: string }) => (together && entry.label) || str(entry.name)
    const entries = [xColumn, ...yColumns, ...(colorColumn ? [colorColumn] : [])].map(
      (entry) => `    ${ys.includes(entry) ? key(entry) : str(entry.name)}: ${entry.code},\n`,
    )
    const table = `chart_data = pd.DataFrame({\n${entries.join('')}})\n`
    const options = fixed ? `color=${str(fixed)}` : ''
    // Data points: small (default), none (line only) or large. A scatter plot always needs dots.
    const points = f(block, 'POINTS') || 'small'
    const linePoint = { small: 'point=alt.OverlayMarkDef(size=12)', none: '', large: 'point=True' }[points] ?? ''
    const dotSize = points === 'large' ? 60 : 12
    const args = (...parts: string[]) => parts.filter(Boolean).join(', ')
    // Line and scatter charts zoom to the data range unless "y axis from 0" is chosen; bars always start at 0.
    const fit = (kind === 'line' || kind === 'scatter') && f(block, 'YSTART') !== 'zero'
    const yScale = fit ? 'scale=alt.Scale(zero=False)' : ''
    const mark =
      { bar: `mark_bar(${options})`, line: `mark_line(${args(linePoint, options)})`, scatter: `mark_circle(${args(`size=${dotSize}`, options)})`, histogram: `mark_bar(${options})` }[kind] ??
      `mark_bar(${options})`
    const xTitle = xColumn.label ? [`title=${xColumn.label}`] : []
    const xEncoding =
      kind === 'histogram'
        ? `x=alt.X(${[chartField(x), 'bin=True', ...xTitle].join(', ')})`
        : kind === 'bar'
          ? `x=alt.X(${[chartField(x), 'sort=None', 'axis=alt.Axis(labelAngle=0)', ...xTitle].join(', ')})`
          : xTitle.length
            ? `x=alt.X(${[chartField(x), ...xTitle].join(', ')})`
            : `x=${chartField(x)}`
    const titled = title ? [`title=${str(title)}`] : []
    const ignoredColour = together && block.getInputTargetBlock('COLOR')?.isEnabled() ? '# drawn together, every y axis gets its own colour: the colour gap is not used\n' : ''

    if (together) {
      // Long format: one row per x value and series, so each series becomes a line of its own colour.
      const keys = ys.map(key)
      const literal = keys.every((k) => /^"([^"\\]|\\.)*"$/.test(k))
      // The fold reads field names: escaped like any chart field (the legend still shows the plain names).
      const folded = keys.map((k) => (/^"([^"\\]|\\.)*"$/.test(k) ? chartField(JSON.parse(k) as string) : k))
      const yTitle = literal ? str(keys.map((k) => JSON.parse(k) as string).join(', ')) : `", ".join([${keys.join(', ')}])`
      const encode = [
        xEncoding,
        // stack=None: bars of different series overlap (or sit side by side) instead of adding up.
        `y=alt.Y(${args('"value:Q"', `title=${yTitle}`, kind === 'bar' ? 'stack=None' : '', yScale)})`,
        'color=alt.Color("series:N", title=None)',
        ...(kind === 'bar' ? ['xOffset="series:N"'] : []),
      ]
      return (
        `${table}${ignoredColour}chart = alt.Chart(chart_data).transform_fold([${folded.join(', ')}], as_=["series", "value"]).${mark}` +
        `.encode(${encode.join(', ')}).properties(${[...titled, 'width="container"'].join(', ')})\ndisplay(chart)\n`
      )
    }
    if (several) {
      // One panel per y axis, one above the other, each with its own scale (and label).
      const labelled = ys.some((entry) => entry.label)
      const yPanel = labelled || yScale ? `y=alt.Y(${args('column', labelled ? 'title=label' : '', yScale)})` : 'y=column'
      const encode = [xEncoding, yPanel, ...colorEncoding]
      const panel = `alt.Chart(chart_data).${mark}.encode(${encode.join(', ')}).properties(height=160, width="container")`
      const loop = labelled
        ? `for column, label in [${ys.map((entry) => `(${chartField(entry.name)}, ${entry.label || str(entry.name)})`).join(', ')}]`
        : `for column in [${ys.map((entry) => chartField(entry.name)).join(', ')}]`
      return `${table}chart = alt.vconcat(*[${panel} ${loop}])${titled.length ? `.properties(${titled.join(', ')})` : ''}\ndisplay(chart)\n`
    }
    const y = ys[0]
    const yEncoding =
      kind === 'histogram' || !y
        ? 'y="count()"'
        : y.label || yScale
          ? `y=alt.Y(${args(chartField(y.name), y.label ? `title=${y.label}` : '', yScale)})`
          : `y=${chartField(y.name)}`
    const encode = [xEncoding, yEncoding, ...colorEncoding]
    return `${table}chart = alt.Chart(chart_data).${mark}.encode(${encode.join(', ')}).properties(${[...titled, 'width="container"'].join(', ')})\ndisplay(chart)\n`
  },
  spk_map: (block, generator) => mapCode(block, generator),
  spk_show_map: (block, generator) =>
    mapCode(block, generator, [
      {
        source: 'df',
        name: currentName(block),
        style: 'auto',
        color: f(block, 'COLOR'),
        fixed: fixedColour(block, 'COLOR'),
        size: '',
        label: '',
        numeric: f(block, 'COLOR') ? isNumericColumn(block, f(block, 'COLOR')) : undefined,
      },
    ]),
  spk_map_layer: () => '',
}

// --- Maps: folium --------------------------------------------------------------

/** color: column to colour by; fixed: one colour for all features (colour block). */
type Layer = { source: string; name: string; style: string; color: string; fixed?: string; size: string; label: string; numeric?: boolean }

const BASEMAPS: Record<string, string> = {
  light: 'xyz.Esri.WorldGrayCanvas',
  osm: '"OpenStreetMap"',
  topo: 'xyz.OpenTopoMap',
  satellite: 'xyz.Esri.WorldImagery',
  dark: 'xyz.Esri.WorldGrayCanvas',
}

const currentName = (block: Blockly.Block) => {
  const root = block.getRootBlock()
  return root.type === PIPELINE ? dataset(root) : 'df'
}

const layersOf = (block: Blockly.Block): Layer[] => {
  const layers: Layer[] = []
  for (let layer = block.getInputTargetBlock('LAYERS'); layer; layer = layer.getNextBlock()) {
    if (layer.type !== 'spk_map_layer' || !layer.isEnabled()) continue
    const other = f(layer, 'DATASET')
    const color = f(layer, 'COLOR')
    layers.push({
      source: other ? toIdentifier(other) : 'df',
      name: other ? toIdentifier(other) : currentName(block),
      style: f(layer, 'STYLE'),
      color,
      fixed: fixedColour(layer, 'COLOR'),
      size: f(layer, 'SIZE'),
      label: f(layer, 'LABEL'),
      numeric: color ? isNumericColumn(layer, color) : undefined,
    })
  }
  return layers.length ? layers : [{ source: 'df', name: currentName(block), style: 'auto', color: '', size: '', label: '' }]
}

const mapCode = (block: Blockly.Block, generator: PythonGenerator, layers = layersOf(block)) => {
  addImports(generator, 'folium', 'xyz')
  const title = f(block, 'TITLE')
  const used = new Map<string, number>()
  let code = `m = folium.Map(tiles=${BASEMAPS[f(block, 'BASEMAP')] ?? BASEMAPS.light})\n`
  if (title) code += `m.get_root().html.add_child(folium.Element(${str(`<h3 style="font-family:sans-serif;margin:6px 8px">${title.replace(/[<>&]/g, '')}</h3>`)}))\n`

  layers.forEach((layer, index) => {
    // Unique, readable prefix per layer, e.g. zones_style, stations_style
    const count = (used.get(layer.name) ?? 0) + 1
    used.set(layer.name, count)
    const prefix = toIdentifier(count > 1 ? `${layer.name}_${count}` : layer.name)
    const fallback = layer.fixed ?? CATEGORICAL[index % CATEGORICAL.length]
    const asPoints = layer.style === 'points' || layer.style === 'bubbles'
    const data = asPoints ? `${layer.source}.assign(geometry=${layer.source}.representative_point())` : layer.source
    const numericColor = !!layer.color && (layer.numeric ?? isNumeric(layer.color))

    code += `\n# Layer: ${layer.name}\n`
    let fill = str(fallback)
    if (layer.color && numericColor) {
      addImports(generator, 'branca')
      code += `${prefix}_colors = branca.colormap.LinearColormap([${[SEQUENTIAL[0], SEQUENTIAL[2], SEQUENTIAL[4]].map(str).join(', ')}], vmin=${layer.source}[${str(layer.color)}].min(), vmax=${layer.source}[${str(layer.color)}].max(), caption=${str(layer.color)})\n`
      fill = `${prefix}_colors(value) if value is not None else "#cccccc"`
    } else if (layer.color) {
      code += `${prefix}_colors = dict(zip(${layer.source}[${str(layer.color)}].dropna().unique(), [${CATEGORICAL.map(str).join(', ')}]))\n`
      fill = `${prefix}_colors.get(value, "#9a9893")`
    }
    if (layer.size) code += `${prefix}_size_max = ${layer.source}[${str(layer.size)}].max()\n`

    const line = layer.style === 'lines'
    code += `\n\ndef ${prefix}_style(feature):\n`
    if (layer.color) code += `    value = feature["properties"][${str(layer.color)}]\n`
    code += `    return {\n`
    code += line ? `        "color": ${fill},\n        "weight": 3,\n` : `        "fillColor": ${fill},\n        "color": "white",\n        "weight": 1,\n        "fillOpacity": ${asPoints ? 0.6 : 0.7},\n`
    if (layer.size) code += `        "radius": 3 + 13 * ((feature["properties"][${str(layer.size)}] or 0) / ${prefix}_size_max) ** 0.5,\n`
    code += `    }\n\n\n`

    const tooltip = layer.label ? `,\n    tooltip=folium.GeoJsonTooltip(fields=[${str(layer.label)}])` : ''
    code += `folium.GeoJson(\n    ${data}.to_crs("EPSG:4326").to_json(default=str),\n    name=${str(layer.name)},\n    marker=folium.CircleMarker(radius=6, fill=True),\n    style_function=${prefix}_style${tooltip},\n).add_to(m)\n`
    if (numericColor) code += `${prefix}_colors.add_to(m)\n`
  })

  if (layers.length > 1) code += `folium.LayerControl().add_to(m)\n`
  code += `m.fit_bounds(m.get_bounds())\ndisplay(m)\n`
  return code
}

for (const [type, generator] of Object.entries({ ...loaders, ...steps })) {
  pythonGenerator.forBlock[type] = generator as (typeof pythonGenerator.forBlock)[string]
}

pythonGenerator.forBlock.spk_column = (block) =>
  // A column is a name in the table of its "use dataset" block; outside one it means nothing.
  block.getRootBlock().type === PIPELINE ? [col(f(block, 'COLUMN')), Order.MEMBER] : ['', Order.ATOMIC]
pythonGenerator.forBlock.spk_colour = (block) => [str(f(block, 'COLOUR')), Order.ATOMIC]
pythonGenerator.forBlock.spk_dataset = (block) => [dataset(block, 'NAME'), Order.ATOMIC]
pythonGenerator.forBlock.spk_value = (block) => [toIdentifier(f(block, 'NAME') || 'value'), Order.ATOMIC]
export { pythonGenerator }
