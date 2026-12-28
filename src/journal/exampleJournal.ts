import { getMessages, useLanguageStore } from '../i18n'
import { createCell, newId } from './store'
import type { BlockCell, Cell, Journal } from './types'
import { columnBlock } from '../blockly/selection'
import { loadExample, loadWorkspace, pipelineWorkspace } from './workspaces'

const blockCell = (type: 'data' | 'analysis', title: string, workspace: object): BlockCell => ({
  ...(createCell(type) as BlockCell),
  title,
  workspace,
})

const text = (markdown: string): Cell => ({ id: newId(), type: 'text', markdown })

export type ExampleId = 'timeseries' | 'airquality'

/** A complete small journal that demonstrates the whole workflow in the active language. */
export const createExampleJournal = async (id: ExampleId): Promise<Journal> => (id === 'timeseries' ? timeSeriesJournal() : airQualityJournal())

const column = (name: string) => ({ block: columnBlock(name) })
const textShadow = (text: string) => ({ shadow: { type: 'text', fields: { TEXT: text } } })
/** A real (draggable) text block, e.g. an axis label. */
const textBlock = (text: string) => ({ block: { type: 'text', fields: { TEXT: text } } })
const filter = (name: string, op: string, value: string) => ({ type: 'spk_filter', fields: { OP: op }, inputs: { COLUMN: column(name), VALUE: textShadow(value) } })

/** Line chart of temperature and humidity over time, one panel each. */
const timeSeriesChart = (title: string, temperature: string, humidity: string) => ({
  type: 'spk_show_chart',
  extraState: { yAxes: ['Y_00000001'] },
  fields: { KIND: 'line', LAYOUT: 'stacked', TITLE: title },
  inputs: {
    X: column('createdAt'),
    Y: column('temperature'),
    Y_LABEL: textBlock(temperature),
    Y_00000001: column('humidity'),
    Y_00000001_LABEL: textBlock(humidity),
  },
})

/**
 * Use case 1: a week of readings from one measuring device at one place. Questions instead of answers:
 * learners look, find the glitches, clean them and compare for themselves.
 */
const timeSeriesJournal = (): Journal => {
  const t = getMessages().exampleTimeSeries
  return {
    id: newId(),
    title: t.title,
    subtitle: t.subtitle,
    author: '',
    language: useLanguageStore.getState().language,
    updatedAt: new Date().toISOString(),
    files: {},
    cells: [
      text(t.question),
      blockCell(
        'data',
        t.dataTitle,
        loadWorkspace([
          loadExample('measurements', 'raw'),
          { type: 'spk_take_columns', fields: { DATASET: 'raw', COLUMNS: JSON.stringify(['createdAt', 'temperature', 'humidity']), NAME: 'measurements' } },
        ]),
      ),
      text(t.look),
      blockCell(
        'analysis',
        t.firstLookTitle,
        pipelineWorkspace('measurements', [{ type: 'spk_show_summary' }, timeSeriesChart(t.firstLookChart, t.temperatureLabel, t.humidityLabel)]),
      ),
      text(t.cleaning),
      blockCell(
        'analysis',
        t.cleanedTitle,
        pipelineWorkspace('measurements', [
          { type: 'spk_drop_missing', inputs: { COLUMN: column('temperature') } },
          filter('temperature', 'gt', '-30'),
          filter('temperature', 'lt', '50'),
          filter('humidity', 'gt', '0'),
          filter('humidity', 'lt', '100'),
          { type: 'spk_save', fields: { NAME: 'measurements_clean' } },
          { type: 'spk_show_summary' },
          timeSeriesChart(t.cleanedChart, t.temperatureLabel, t.humidityLabel),
        ]),
      ),
      text(t.compare),
    ],
  }
}

/** Air quality in the city: the spatial blocks (maps, zones, hexagons). */
const airQualityJournal = (): Journal => {
  const t = getMessages().example
  return {
    id: newId(),
    title: t.title,
    subtitle: t.subtitle,
    author: '',
    language: useLanguageStore.getState().language,
    updatedAt: new Date().toISOString(),
    files: {},
    cells: [
      text(t.intro),
      blockCell('data', t.stationsTitle, loadWorkspace([loadExample('stations')])),
      text(t.afterInspection),
      blockCell(
        'analysis',
        t.byTypeTitle,
        pipelineWorkspace('stations', [
          { type: 'spk_group', fields: { BY: 'type', AGG: 'mean', COLUMN: 'pm10' } },
          { type: 'spk_round', fields: { COLUMN: 'mean_pm10', DIGITS: 1 } },
          { type: 'spk_sort', fields: { COLUMN: 'mean_pm10', DIR: 'desc' } },
          { type: 'spk_show_chart', fields: { KIND: 'bar', X: 'type', Y: 'mean_pm10', COLOR: '', TITLE: t.byTypeChart } },
        ]),
      ),
      blockCell(
        'analysis',
        t.mapTitle,
        pipelineWorkspace('stations', [
          { type: 'spk_drop_missing', fields: { COLUMN: 'pm10' } },
          { type: 'spk_show_map', fields: { COLOR: 'pm10', TITLE: t.mapChart } },
          { type: 'spk_show_stat', fields: { AGG: 'mean', COLUMN: 'pm10', LABEL: t.meanLabel } },
        ]),
      ),
      text(t.zonesIntro),
      blockCell('data', t.zonesDataTitle, loadWorkspace([loadExample('zones')])),
      blockCell(
        'analysis',
        t.zonesTitle,
        pipelineWorkspace('zones', [
          { type: 'spk_count_within', fields: { NAME: 'stations', DATASET: 'stations' } },
          { type: 'spk_aggregate_within', fields: { NAME: 'mean_pm10', DATASET: 'stations', AGG: 'mean', COLUMN: 'pm10' } },
          { type: 'spk_round', fields: { COLUMN: 'mean_pm10', DIGITS: 1 } },
          {
            type: 'spk_map',
            fields: { TITLE: t.zonesChart, BASEMAP: 'light' },
            inputs: {
              LAYERS: {
                block: {
                  type: 'spk_map_layer',
                  fields: { DATASET: '', STYLE: 'areas', COLOR: 'mean_pm10', SIZE: '', LABEL: 'zone' },
                  next: {
                    block: {
                      type: 'spk_map_layer',
                      fields: { DATASET: 'stations', STYLE: 'bubbles', COLOR: '', SIZE: 'pm10', LABEL: '' },
                    },
                  },
                },
              },
            },
          },
          { type: 'spk_show_table', fields: { TITLE: '' } },
        ]),
      ),
      blockCell(
        'analysis',
        t.densityTitle,
        pipelineWorkspace('stations', [
          { type: 'spk_grid', fields: { SHAPE: 'hexagon', KM: 3 } },
          {
            type: 'spk_map',
            fields: { TITLE: t.densityChart, BASEMAP: 'light' },
            inputs: {
              LAYERS: { block: { type: 'spk_map_layer', fields: { DATASET: '', STYLE: 'areas', COLOR: 'count', SIZE: '', LABEL: '' } } },
            },
          },
        ]),
      ),
      text(t.conclusion),
    ],
  }
}
