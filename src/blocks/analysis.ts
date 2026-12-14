/**
 * Working with a table that is ready: a new dataset that starts as a copy of
 * another one („nimm den Datensatz …“), then steps that keep some rows, sort
 * them, calculate a column or sum them up. Each is one line of pandas, so the
 * Python reads like the blocks.
 */
import * as Blockly from 'blockly'
import { pythonGenerator } from 'blockly/python'

import { t } from '../i18n'
import { columnField, columnsFor, FieldDataset, NO_COLUMN } from './fields'
import { datasetBlocks, datasetNameOf, datasetOf, literal, needs, pythonNameOf, quoted, SOURCES, stepShape, variableFor, whileRunning } from './program'

export const TAKE = 'analysis_take'
export const FILTER = 'analysis_filter'
export const SORT = 'analysis_sort'
export const COMPUTE = 'analysis_compute'
export const SUMMARISE = 'analysis_summarise'
/** The same, per hour, day, week or month of a date column: values over time. */
export const SUMMARISE_TIME = 'analysis_summarise_time'
export const ANALYSIS_BLOCKS = [TAKE, FILTER, SORT, COMPUTE, SUMMARISE, SUMMARISE_TIME]

SOURCES.add(TAKE)

/** The datasets to take from: all the canvas can use, except the one the block sits in. */
class FieldOtherDataset extends FieldDataset {
  static override fromJson(options: Blockly.FieldDropdownFromJsonConfig & { value?: string }) {
    const names = (block: Blockly.Block | null) => {
      if (!block) return []
      const own = datasetOf(block)
      return datasetBlocks(block.workspace)
        .filter((d) => d !== own)
        .map(datasetNameOf)
        .filter(Boolean)
    }
    return new FieldOtherDataset(names, () => t('field.noDatasets'), options.value)
  }
}
Blockly.fieldRegistry.register('field_other_dataset', FieldOtherDataset)
/**
 * "je …" in a summary: any column, or none (all rows together). Not only the columns the time
 * chart draws lines by: after a filter one station may be left, and it is still a group.
 */
Blockly.fieldRegistry.register('field_by_column', columnField(columnsFor, 'field.noGroups', [t('field.allRows'), NO_COLUMN]))
/** "getrennt nach …" in a summary over time: any column, e.g. one line per station, or none. */
Blockly.fieldRegistry.register('field_split_by_column', columnField(columnsFor, 'field.noGroups', [t('field.notSplit'), NO_COLUMN]))

const options = (prefix: string, values: string[]) => values.map((value) => [t(`${prefix}.${value}`), value])

const FILTER_OPS = ['eq', 'ne', 'gt', 'ge', 'lt', 'le', 'contains']
const PYTHON_OPS: Record<string, string> = { eq: '==', ne: '!=', gt: '>', ge: '>=', lt: '<', le: '<=' }
const MATH_OPS: Record<string, string> = { add: '+', sub: '-', mul: '*', div: '/' }
const SUMMARIES = ['mean', 'median', 'sum', 'min', 'max', 'count']
/** The time spans of spockly.py's zeitabschnitt. */
const PERIODS = ['stunde', 'tag', 'woche', 'monat']

const step = (type: string, takes: Parameters<typeof stepShape>[0], args: object[]) => ({
  type,
  message0: t(`block.${type}`),
  args0: args,
  ...stepShape(takes, 'table'),
  style: 'analysis_blocks',
  tooltip: t(`block.${type}.tooltip`),
})

Blockly.common.defineBlocksWithJsonArray([
  step(TAKE, ['start'], [{ type: 'field_other_dataset', name: 'DATASET', value: '' }]),
  step(FILTER, ['table'], [
    { type: 'field_column', name: 'COLUMN', value: 'value' },
    { type: 'field_dropdown', name: 'OP', options: options('analysis.op', FILTER_OPS) },
    { type: 'field_input', name: 'VALUE', text: '0', spellcheck: false },
  ]),
  step(SORT, ['table'], [
    { type: 'field_column', name: 'COLUMN', value: 'value' },
    { type: 'field_dropdown', name: 'ORDER', options: options('analysis.order', ['up', 'down']) },
  ]),
  step(COMPUTE, ['table'], [
    { type: 'field_input', name: 'NAME', text: t('analysis.newColumn'), spellcheck: false },
    { type: 'field_column', name: 'COLUMN', value: 'value' },
    { type: 'field_dropdown', name: 'OP', options: options('analysis.math', Object.keys(MATH_OPS)) },
    { type: 'field_input', name: 'BY', text: '1', spellcheck: false },
  ]),
  step(SUMMARISE, ['table'], [
    { type: 'field_dropdown', name: 'HOW', options: options('analysis.summary', SUMMARIES) },
    { type: 'field_column', name: 'COLUMN', value: 'value' },
    { type: 'input_dummy' },
    { type: 'field_by_column', name: 'GROUP', value: NO_COLUMN },
  ]),
  step(SUMMARISE_TIME, ['table'], [
    { type: 'field_dropdown', name: 'HOW', options: options('analysis.summary', SUMMARIES) },
    { type: 'field_column', name: 'COLUMN', value: 'value' },
    { type: 'input_dummy' },
    { type: 'field_dropdown', name: 'PERIOD', options: options('analysis.period', PERIODS) },
    { type: 'field_time_column', name: 'TIME', value: 'createdAt' },
    { type: 'input_dummy' },
    { type: 'field_split_by_column', name: 'GROUP', value: NO_COLUMN },
  ]),
])

const text = (block: Blockly.Block, name: string) => String(block.getFieldValue(name) ?? '')

/** A day like 2026-05-01 (maybe with a time): compared with dates as dates, in UTC like „mach aus … ein Datum“. */
export const DAY = /^\d{4}-\d{2}-\d{2}([ T]\d{2}:\d{2}(:\d{2})?)?$/

/** The dataset „nimm den Datensatz …“ takes, and why it can't, if it can't. */
export function takenDataset(block: Blockly.Block): { source: Blockly.Block | null; problem: string | null } {
  const chosen = text(block, 'DATASET')
  const all = datasetBlocks(block.workspace)
  const own = datasetOf(block)
  const source = all.find((d) => d !== own && datasetNameOf(d) === chosen) ?? null
  // Python runs the datasets top to bottom: the one taken must be made before this one.
  const later = source && own && all.indexOf(source) > all.indexOf(own)
  const problem = !chosen
    ? t('block.analysis_take.choose')
    : chosen === (own ? datasetNameOf(own) : '')
      ? t('block.analysis_take.itself')
      : !source
        ? t('block.analysis_take.missing', { name: chosen })
        : later
          ? t('block.analysis_take.later', { name: chosen })
          : null
  return { source: problem ? null : source, problem }
}

pythonGenerator.forBlock[TAKE] = (block) => {
  const name = variableFor(block)
  if (!name) return ''
  const { source, problem } = takenDataset(block)
  block.setWarningText(problem, 'source')
  if (!source) return ''
  // A copy: what this dataset changes stays here, the other one keeps its data.
  return `${name} = ${pythonNameOf(source)}.copy()\n`
}

pythonGenerator.forBlock[FILTER] = (block, generator) => {
  const name = variableFor(block)
  if (!name) return ''
  const column = `${name}[${quoted(text(block, 'COLUMN'))}]`
  const op = text(block, 'OP')
  const value = text(block, 'VALUE').trim()
  let test: string
  if (op === 'contains') {
    test = `${column}.astype(str).str.contains(${quoted(value)}, case=False, regex=False)`
  } else {
    needs(generator, 'import pandas as pd')
    const right = DAY.test(value) ? `pd.Timestamp(${quoted(value)}, tz="UTC")` : literal(value)
    test = `${column} ${PYTHON_OPS[op] ?? '=='} ${right}`
  }
  const words = { column: text(block, 'COLUMN'), value }
  return (
    `${name} = ${name}[${test}]\n` +
    whileRunning(`if len(${name}) == 0:\n    hinweis(${JSON.stringify(t('hint.analysis.noRows', words))})\n`, 'from spockly import hinweis')
  )
}

pythonGenerator.forBlock[SORT] = (block) => {
  const name = variableFor(block)
  if (!name) return ''
  const up = text(block, 'ORDER') !== 'down' ? 'True' : 'False'
  return `${name} = ${name}.sort_values(${quoted(text(block, 'COLUMN'))}, ascending=${up})\n`
}

pythonGenerator.forBlock[COMPUTE] = (block) => {
  const name = variableFor(block)
  if (!name) return ''
  const target = text(block, 'NAME').trim()
  block.setWarningText(target ? null : t('block.analysis_compute.name'), 'name')
  if (!target) return ''
  const by = text(block, 'BY').trim()
  // A number, or else the name of a column: „value − temperature“.
  const right = /^-?\d+([.,]\d+)?$/.test(by) ? literal(by) : `${name}[${quoted(by)}]`
  const op = MATH_OPS[text(block, 'OP')] ?? '+'
  return `${name}[${quoted(target)}] = ${name}[${quoted(text(block, 'COLUMN'))}] ${op} ${right}\n`
}

pythonGenerator.forBlock[SUMMARISE] = (block, generator) => {
  const name = variableFor(block)
  if (!name) return ''
  needs(generator, 'import pandas as pd')
  const how = text(block, 'HOW')
  const column = quoted(text(block, 'COLUMN'))
  // The new column is called what was calculated, in the student's language: „Mittelwert“.
  const result = quoted(t(`analysis.summary.column.${how}`, { column: text(block, 'COLUMN') }))
  const group = text(block, 'GROUP')
  if (group === NO_COLUMN) return `${name} = pd.DataFrame({${result}: [${name}[${column}].${how}()]})\n`
  return `${name} = ${name}.groupby(${quoted(group)}, as_index=False)[${column}].${how}().rename(columns={${column}: ${result}})\n`
}

pythonGenerator.forBlock[SUMMARISE_TIME] = (block, generator) => {
  const name = variableFor(block)
  if (!name) return ''
  needs(generator, 'from spockly import zeitabschnitt')
  const how = text(block, 'HOW')
  const column = quoted(text(block, 'COLUMN'))
  const result = quoted(t(`analysis.summary.column.${how}`, { column: text(block, 'COLUMN') }))
  const time = quoted(text(block, 'TIME'))
  const period = PERIODS.includes(text(block, 'PERIOD')) ? text(block, 'PERIOD') : 'tag'
  // Each time becomes the start of its span (the day, the hour …); rows with the same start are one group.
  // The time column keeps its name, so „zeige … als Zeitverlauf“ can draw the result as it is.
  const spans = `zeitabschnitt(${name}[${time}], ${quoted(period)})`
  const group = text(block, 'GROUP')
  const by = group === NO_COLUMN ? spans : `[${spans}, ${quoted(group)}]`
  return (
    `# ${t('code.summariseTime', { period: t(`analysis.period.${period}`) })}
` +
    `${name} = ${name}.groupby(${by})[${column}].${how}().reset_index().rename(columns={${column}: ${result}})
`
  )
}
