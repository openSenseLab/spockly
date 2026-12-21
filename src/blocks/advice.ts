/**
 * Advice after a run that went through, but not as students meant: no error,
 * yet a result that hides a mistake. "mache eine Tabelle aus der Liste" on
 * GeoJSON makes a table of one row, as GeoJSON is one object with its list
 * "features" inside; on a single openSenseMap station, too. On openSenseMap's
 * list of stations it works, but "mache eine Tabelle aus den Stationen" fits:
 * the measurements need it. The advice says why and which block fits, with
 * where to find it.
 */
import type * as Blockly from 'blockly'

import type { Snapshot } from '../core/fromPython'
import { chartColumnProblems } from '../core/chartColumns'
import { say, sourceOf } from './errors'
import { isDateType, isNumberType } from './fields'
import { datasetNameOf, datasetOf, stepBefore } from './program'
import { SUMMARISE, SUMMARISE_TIME } from './analysis'
import { JSON_TABLE } from './steps'
import { VIEW_CHART } from './views'

export interface Advice {
  blockId: string
  text: string
}

/** Advice for one block after the last run, or null: only for blocks that ran. */
export function adviceFor(block: Blockly.Block, snapshots: Record<string, Snapshot>): string | null {
  if (block.type === VIEW_CHART) return chartColumns(block, snapshots[block.id]) ?? mixedQuantities(block, snapshots[block.id])
  if ((block.type === SUMMARISE || block.type === SUMMARISE_TIME) && snapshots[block.id]) return summaryMixes(block, snapshots)
  if (block.type !== JSON_TABLE || !snapshots[block.id]) return null
  const before = stepBefore(block)
  const data = before ? snapshots[before.id] : undefined
  if (data?.art !== 'json') return null
  const dataset = datasetOf(block)
  const name = dataset ? datasetNameOf(dataset) : ''
  // A list starts with "[": then each entry is a row, as meant. One object starts with "{", unless a list
  // inside it became the rows (liste_in, e.g. {"count": …, "results": [...]}): then the table has more than one.
  const table = snapshots[block.id]
  const one = data.text.trimStart().startsWith('{') && !(table.art === 'tabelle' && table.anzahl > 1)
  // openSenseMap's stations have a block of their own, which "hole … die Messwerte" needs: a list of them works here, but say so.
  if (sourceOf(dataset) === 'osem') return say(one ? 'advice.osemOne' : 'advice.osemList', { name })
  if (!one) return null
  if (/"type":\s*"(FeatureCollection|Feature)"|"features":/.test(data.text)) return say('advice.geojson', { name })
  return say('advice.notList', { name })
}

/**
 * The time chart's time or value still text (createdAt and value come as text from openSenseMap):
 * the chart stays empty, or only counts rows. Its Zwischenstand is the data it got, with pandas' types.
 */
function chartColumns(block: Blockly.Block, snapshot: Snapshot | undefined): string | null {
  if (snapshot?.art !== 'tabelle' || snapshot.anzahl === 0) return null
  const kindOf = (column: string) => {
    const dtype = snapshot.typen[column]
    if (!snapshot.spalten.includes(column) || dtype === undefined) return undefined
    return isDateType(dtype) ? 'date' : isNumberType(dtype) ? 'number' : 'other'
  }
  const field = (name: string) => String(block.getFieldValue(name) ?? '')
  const problems = chartColumnProblems(kindOf, { time: field('TIME'), value: field('VALUE'), dataset: field('DATASET') })
  return [problems.time, problems.value].filter(Boolean).join('\n') || null
}

/**
 * „eine Linie je sensor_title“ puts PM10 (µg/m³), Temperatur (°C) and Luftfeuchte (%) on one
 * chart: different quantities on one axis, a picture that misleads. The chart draws each in a
 * chart of its own; this says why, and how to look at one of them. Python found the quantities
 * in all rows (spockly.py's messgroessen), noted with the block's Zwischenstand.
 */
function mixedQuantities(block: Blockly.Block, snapshot: Snapshot | undefined): string | null {
  if (snapshot?.art !== 'tabelle') return null
  // Each line mixes quantities (a line per station over all sensors): its mean means nothing.
  if (snapshot.gemischt) {
    const [source, values] = snapshot.gemischt
    return say('advice.mixedInLines', { source, quantities: values.slice(0, 4).join(', ') + (values.length > 4 ? ', …' : ''), example: values[0] })
  }
  if (!snapshot.groessen) return null
  const names = Object.keys(snapshot.groessen)
  if (names.length < 2) return null
  const shown = names.slice(0, 4).map((name) => (snapshot.groessen![name] ? `${name} (${snapshot.groessen![name]})` : name))
  return say('advice.mixedQuantities', {
    column: String(block.getFieldValue('GROUP') ?? ''),
    quantities: shown.join(', ') + (names.length > 4 ? ', …' : ''),
    example: names[0],
  })
}

/** A column of units (sensor_unit), and one that names what is measured (sensor_title), as spockly.py's messgroessen reads them. */
const UNIT = /(^|[_.])(unit|einheit)$/i
const QUANTITY = /(^|[_.])(title|titel|unit|einheit|phenomenon|sensortype|messgroesse|messgröße)$/i

/**
 * „fasse zusammen: den Mittelwert von value je station_name“ over all of a station's sensors
 * adds PM10, temperature and humidity together. The data before the block tells: a column of
 * units (or of what is measured) with more than one value in all rows, and no "je" that
 * separates them. Counting rows is fine; a sum or mean is not.
 */
function summaryMixes(block: Blockly.Block, snapshots: Record<string, Snapshot>): string | null {
  if (block.getFieldValue('HOW') === 'count') return null
  const before = stepBefore(block)
  const data = before ? snapshots[before.id] : undefined
  if (data?.art !== 'tabelle') return null
  const group = String(block.getFieldValue('GROUP') ?? '')
  if (QUANTITY.test(group)) return null
  const several = (column: string) => (data.verschieden?.[column] ?? 0) > 1
  const source = data.spalten.find((c) => UNIT.test(c) && several(c)) ?? data.spalten.find((c) => QUANTITY.test(c) && several(c))
  if (!source) return null
  // Examples from the first rows (all of them are counted by Python, only these are known here).
  const i = data.spalten.indexOf(source)
  const values = [...new Set(data.zeilen.map((row) => row[i]).filter((v) => v !== null && v !== undefined).map(String))]
  return say('advice.summaryMixes', {
    source,
    quantities: values.slice(0, 4).join(', ') + (values.length > 4 || (data.verschieden?.[source] ?? 0) > values.length ? ', …' : ''),
    example: values[0] ?? '…',
  })
}

/** All advice after the last run, in the order of the blocks on the canvas. */
export function allAdvice(workspace: Blockly.Workspace, snapshots: Record<string, Snapshot>): Advice[] {
  return workspace.getAllBlocks(true).flatMap((block) => {
    const text = adviceFor(block, snapshots)
    return text ? [{ blockId: block.id, text }] : []
  })
}
