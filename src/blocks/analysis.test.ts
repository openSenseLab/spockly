// @vitest-environment jsdom
import * as Blockly from 'blockly'
import { describe, expect, it, vi } from 'vitest'

import type { Snapshot } from '../core/fromPython'
import { adviceFor } from './advice'
import { explainError } from './errors'
import { generate } from './index'

const stack = (...blocks: object[]) =>
  blocks.reduceRight<object | undefined>((next, block) => ({ ...block, ...(next ? { next: { block: next } } : {}) }), undefined)!

const dataset = (id: string, name: string, ...steps: object[]) => ({
  type: 'spockly_dataset',
  id,
  fields: { NAME: name },
  ...(steps.length ? { inputs: { STEPS: { block: stack(...steps) } } } : {}),
})

/** A dataset made from a file, then "auswertung" taking it, with these analysis steps. */
function analysed(...steps: object[]) {
  const workspace = new Blockly.Workspace()
  Blockly.serialization.workspaces.load(
    {
      blocks: {
        languageVersion: 0,
        blocks: [
          stack(
            dataset('quelle', 'messwerte', { type: 'load_file', fields: { FILE: 'werte.csv' } }, { type: 'step_translate_csv' }, { type: 'step_json_table' }),
            dataset('auswertung', 'auswertung', { type: 'analysis_take', id: 'nimm', fields: { DATASET: 'messwerte' } }, ...steps),
          ),
        ],
      },
    },
    workspace,
  )
  return workspace
}

/** The data after "nimm": openSenseMap's values still text, real words, numbers and dates. */
const taken: Snapshot = {
  art: 'tabelle',
  spalten: ['wert', 'titel', 'zahl', 'zeit'],
  typen: { wert: 'object', titel: 'object', zahl: 'float64', zeit: 'datetime64[ns, UTC]' },
  zeilen: [
    ['12.5', 'Temperatur', 12.5, '2026-05-01T10:00:00Z'],
    ['3', 'PM10', 3, '2026-05-02T10:00:00Z'],
  ],
  anzahl: 2,
}

/** What the run says when this analysis step (id "schritt", right under "nimm") fails with this Python error. */
function failing(step: object, error: string) {
  const workspace = analysed({ ...step, id: 'schritt' })
  // Every block before it ran (noted); the failed one did not.
  const snapshots = Object.fromEntries(workspace.getAllBlocks(false).filter((b) => b.id !== 'schritt').map((b) => [b.id, taken]))
  return explainError(`Traceback …\n${error}`, workspace, snapshots)
}

describe('errors in the analysis blocks', () => {
  it('say at the block that text which looks like numbers must become numbers first', () => {
    const problem = failing({ type: 'analysis_filter', fields: { COLUMN: 'wert', OP: 'gt', VALUE: '0' } }, "TypeError: '>' not supported between instances of 'str' and 'int'")
    expect(problem.blockId).toBe('schritt')
    expect(problem.text).toContain('„mach aus wert eine Zahl“')
  })

  it('suggest another column, not converting, for real words', () => {
    const problem = failing({ type: 'analysis_summarise', fields: { HOW: 'mean', COLUMN: 'titel', GROUP: '' } }, 'TypeError: Could not convert string to numeric')
    expect(problem.text).toContain('Text wie „Temperatur“')
  })

  it('blame the typed value when the column is right', () => {
    expect(failing({ type: 'analysis_filter', fields: { COLUMN: 'zahl', OP: 'gt', VALUE: 'warm' } }, 'TypeError: Invalid comparison').text).toContain('„warm“ ist keine Zahl')
    expect(failing({ type: 'analysis_filter', fields: { COLUMN: 'zeit', OP: 'ge', VALUE: 'gestern' } }, 'TypeError: Invalid comparison').text).toContain('2026-05-01 (Jahr-Monat-Tag)')
    expect(failing({ type: 'analysis_filter', fields: { COLUMN: 'wert', OP: 'ge', VALUE: '2026-05-01' } }, 'TypeError: Invalid comparison').text).toContain('ein Datum')
  })

  it('say what the summary over time needs: dates to find the days, numbers for a mean', () => {
    const time = (fields: object) => failing({ type: 'analysis_summarise_time', fields: { HOW: 'mean', COLUMN: 'zahl', PERIOD: 'tag', TIME: 'zeit', GROUP: '', ...fields } }, 'AttributeError: Can only use .dt accessor with datetimelike values')
    expect(time({ TIME: 'wert' }).text).toContain('„mach aus wert ein Datum“')
    expect(time({ TIME: 'zahl' }).text).toContain('stehen Zahlen, keine Daten')
    expect(failing({ type: 'analysis_summarise_time', fields: { HOW: 'mean', COLUMN: 'wert', PERIOD: 'tag', TIME: 'zeit', GROUP: '' } }, "TypeError: dtype 'str' does not support operation 'mean'").text).toContain('„mach aus wert eine Zahl“')
  })

  it('name a missing column as before', () => {
    expect(failing({ type: 'analysis_sort', fields: { COLUMN: 'value', ORDER: 'up' } }, "KeyError: 'value'").text).toContain('keine Spalte „value“')
  })

  it('repeat why "nimm" took nothing, instead of Python\'s "not defined"', () => {
    const workspace = new Blockly.Workspace()
    Blockly.serialization.workspaces.load(
      { blocks: { languageVersion: 0, blocks: [dataset('a', 'auswertung', { type: 'analysis_take', id: 'nimm', fields: { DATASET: 'Sensoren' } })] } },
      workspace,
    )
    const problem = explainError("NameError: name 'auswertung' is not defined", workspace, {})
    expect(problem.blockId).toBe('nimm')
    expect(problem.text).toContain('Es gibt keinen Datensatz „Sensoren“')
  })
})

describe('advice on a time chart that mixes quantities', () => {
  const chart = () => {
    const workspace = analysed()
    Blockly.serialization.blocks.append(
      { type: 'view_chart', id: 'zeige', fields: { DATASET: 'auswertung', TIME: 'createdAt', VALUE: 'value', GROUP: 'sensor_title' } },
      workspace,
    )
    return workspace.getBlockById('zeige')!
  }
  const ran = (groessen?: Record<string, string>): Snapshot => ({ ...taken, ...(groessen ? { groessen } : {}) })

  it('says why PM10 and Temperatur get charts of their own, and how to look at one', () => {
    const text = adviceFor(chart(), { zeige: ran({ PM10: 'µg/m³', Temperatur: '°C' }) })!
    expect(text).toContain('PM10 (µg/m³), Temperatur (°C)')
    expect(text).toContain('„behalte nur die Zeilen, in denen sensor_title = PM10“')
  })

  it('warns when each line mixes quantities, e.g. a line per station over all sensors', () => {
    const snapshot: Snapshot = { ...taken, gemischt: ['sensor_unit', ['µg/m³', '°C', '%']] }
    const text = adviceFor(chart(), { zeige: snapshot })!
    expect(text).toContain('µg/m³, °C, % in „sensor_unit“')
    expect(text).toContain('„behalte nur die Zeilen, in denen sensor_unit = µg/m³“')
  })

  it('says nothing when the lines are one quantity, e.g. stations (Python found none to mix)', () => {
    expect(adviceFor(chart(), { zeige: ran() })).toBeNull()
  })

  /** The chart's data with createdAt and value as pandas keeps them. */
  const kinds = (createdAt: string, value: string): Snapshot => ({
    art: 'tabelle',
    spalten: ['createdAt', 'value', 'sensor_title'],
    typen: { createdAt, value, sensor_title: 'object' },
    zeilen: [['2026-12-21T12:25:08.028Z', 10.9, 'Temperatur']],
    anzahl: 1440,
  })

  it('says why the chart stays empty when the time is still text, and which block makes it a date', () => {
    const text = adviceFor(chart(), { zeige: kinds('object', 'float64') })!
    expect(text).toContain('„createdAt“ ist noch Text, kein Datum – darum bleibt der Zeitverlauf leer.')
    expect(text).toContain('„mach aus createdAt ein Datum“ (unter „Allgemeine Blöcke“) in den Datensatz „auswertung“')
  })

  it('says why the chart only counts rows when the value is still text, and both when both are', () => {
    expect(adviceFor(chart(), { zeige: kinds('datetime64[ns, UTC]', 'object') })).toContain('„mach aus value eine Zahl“')
    const both = adviceFor(chart(), { zeige: kinds('object', 'object') })!
    expect(both).toContain('ein Datum')
    expect(both).toContain('eine Zahl')
  })

  it('says nothing about the columns once they are a date and a number', () => {
    expect(adviceFor(chart(), { zeige: kinds('datetime64[ns, UTC]', 'float64') })).toBeNull()
  })
})

describe('advice on a summary that adds up different quantities', () => {
  /** Measurements of several sensors: units in sensor_unit (Python counted 3 in all rows). */
  const measurements: Snapshot = {
    art: 'tabelle',
    spalten: ['station_name', 'sensor_title', 'sensor_unit', 'value'],
    typen: { station_name: 'object', sensor_title: 'object', sensor_unit: 'object', value: 'float64' },
    zeilen: [
      ['Schule', 'PM10', 'µg/m³', 12],
      ['Schule', 'Temperatur', '°C', 8],
    ],
    anzahl: 300,
    verschieden: { station_name: 2, sensor_title: 4, sensor_unit: 3, value: 250 },
  }
  const advice = (fields: object) => {
    const workspace = analysed({ type: 'analysis_summarise', id: 'summe', fields: { HOW: 'mean', COLUMN: 'value', GROUP: 'station_name', ...fields } })
    return adviceFor(workspace.getBlockById('summe')!, { nimm: measurements, summe: taken })
  }

  it('says that a mean per station over all sensors adds PM10 and temperature, and what to do', () => {
    const text = advice({})!
    expect(text).toContain('In „sensor_unit“ stehen µg/m³, °C, …')
    expect(text).toContain('„behalte nur die Zeilen, in denen sensor_unit = µg/m³“')
  })

  it('says nothing when the groups are the quantities, or when it only counts', () => {
    expect(advice({ GROUP: 'sensor_title' })).toBeNull()
    expect(advice({ HOW: 'count' })).toBeNull()
  })
})

describe('the analysis blocks', () => {
  it('take a copy of another dataset, then keep, sort, calculate and sum up, one pandas line each', () => {
    const { shown } = generate(
      analysed(
        { type: 'analysis_filter', fields: { COLUMN: 'value', OP: 'gt', VALUE: '20,5' } },
        { type: 'analysis_sort', fields: { COLUMN: 'value', ORDER: 'down' } },
        { type: 'analysis_compute', fields: { NAME: 'fahrenheit', COLUMN: 'value', OP: 'mul', BY: '1,8' } },
        { type: 'analysis_summarise', fields: { HOW: 'mean', COLUMN: 'fahrenheit', GROUP: 'station_name' } },
      ),
    )
    expect(shown).toContain('auswertung = messwerte.copy()')
    expect(shown).toContain('auswertung = auswertung[auswertung["value"] > 20.5]')
    expect(shown).toContain('auswertung = auswertung.sort_values("value", ascending=False)')
    expect(shown).toContain('auswertung["fahrenheit"] = auswertung["value"] * 1.8')
    expect(shown).toContain(
      'auswertung = auswertung.groupby("station_name", as_index=False)["fahrenheit"].mean().rename(columns={"fahrenheit": "Mittelwert von fahrenheit"})',
    )
  })

  it('compare dates as dates, look for text in any case, and calculate with another column', () => {
    const { shown } = generate(
      analysed(
        { type: 'analysis_filter', fields: { COLUMN: 'createdAt', OP: 'ge', VALUE: '2026-05-01' } },
        { type: 'analysis_filter', fields: { COLUMN: 'station_name', OP: 'contains', VALUE: 'Schule' } },
        { type: 'analysis_compute', fields: { NAME: 'unterschied', COLUMN: 'max', OP: 'sub', BY: 'min' } },
      ),
    )
    expect(shown).toContain('auswertung["createdAt"] >= pd.Timestamp("2026-05-01", tz="UTC")')
    expect(shown).toContain('auswertung["station_name"].astype(str).str.contains("Schule", case=False, regex=False)')
    expect(shown).toContain('auswertung["unterschied"] = auswertung["max"] - auswertung["min"]')
  })

  it('sum up per day, per station, keeping the time column for the time chart', () => {
    const { shown } = generate(
      analysed({ type: 'analysis_summarise_time', fields: { HOW: 'mean', COLUMN: 'value', PERIOD: 'tag', TIME: 'createdAt', GROUP: 'station_name' } }),
    )
    expect(shown).toContain('from spockly import zeitabschnitt')
    expect(shown).toContain(
      'auswertung = auswertung.groupby([zeitabschnitt(auswertung["createdAt"], "tag"), "station_name"])["value"].mean().reset_index().rename(columns={"value": "Mittelwert von value"})',
    )
    const alone = generate(analysed({ type: 'analysis_summarise_time', fields: { HOW: 'count', COLUMN: 'value', PERIOD: 'woche', TIME: 'createdAt', GROUP: '' } })).shown
    expect(alone).toContain('auswertung.groupby(zeitabschnitt(auswertung["createdAt"], "woche"))["value"].count()')
  })

  it('sum up all rows into one when no group is chosen', () => {
    const { shown } = generate(analysed({ type: 'analysis_summarise', fields: { HOW: 'count', COLUMN: 'value', GROUP: '' } }))
    expect(shown).toContain('auswertung = pd.DataFrame({"Anzahl von value": [auswertung["value"].count()]})')
  })

  it('say when a filter leaves no row, in the run only', () => {
    const { shown, run } = generate(analysed({ type: 'analysis_filter', fields: { COLUMN: 'value', OP: 'eq', VALUE: 'hoch' } }))
    expect(shown).toContain('auswertung[auswertung["value"] == "hoch"]')
    expect(shown).not.toContain('hinweis')
    expect(run).toMatch(/if len\(auswertung\) == 0:\n {4}hinweis\(/)
  })

  it('take nothing from a dataset made further down, or from itself, and say why', () => {
    const workspace = new Blockly.Workspace()
    Blockly.serialization.workspaces.load(
      {
        blocks: {
          languageVersion: 0,
          blocks: [
            stack(
              dataset('a', 'auswertung', { type: 'analysis_take', id: 'spaeter', fields: { DATASET: 'messwerte' } }),
              dataset('b', 'messwerte', { type: 'load_file', fields: { FILE: 'werte.csv' } }),
              dataset('c', 'selbst', { type: 'analysis_take', id: 'selbst', fields: { DATASET: 'selbst' } }),
            ),
          ],
        },
      },
      workspace,
    )
    // Without a screen Blockly draws no warnings, so this watches the call.
    const warn = vi.spyOn(Blockly.Block.prototype, 'setWarningText')
    const { shown } = generate(workspace)
    expect(shown).not.toContain('.copy()')
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('„messwerte“ wird erst weiter unten gemacht'), 'source')
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('nicht selbst nehmen'), 'source')
    warn.mockRestore()
  })
})
