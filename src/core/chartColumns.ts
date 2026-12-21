import { t } from '../i18n'

/**
 * Why the chosen columns can't be drawn as meant: the time still text (the chart stays empty), the
 * value still text (it can only count rows). Each says which block makes it right, in which dataset.
 */
export function chartColumnProblems(
  kindOf: (column: string) => 'date' | 'number' | 'other' | undefined,
  chosen: { time?: string | null; value?: string | null; dataset: string },
): { time: string | null; value: string | null } {
  const words = (column: string) => ({ column, dataset: chosen.dataset, general: t('toolbox.general') })
  const kind = (column?: string | null) => (column ? kindOf(column) : undefined)
  const time = kind(chosen.time)
  const value = kind(chosen.value)
  return {
    time: time && time !== 'date' ? t('chart.timeNotDate', words(chosen.time!)) : null,
    value: value && value !== 'number' ? t('chart.valueNotNumber', words(chosen.value!)) : null,
  }
}
