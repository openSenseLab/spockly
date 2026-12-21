/**
 * A journal as a file: to hand in, keep, or open on another computer. The file holds the
 * text, the blocks and the notes; results come back by running the cells again. Picked data
 * files are not in it (they stay on the student's computer).
 */
import { t } from '../i18n'
import { cleanJournal } from './share'
import { useJournalStore, type Journal } from './store'

const FORMAT = 'spockly-journal'

/** A file name from the title, e.g. "Feinstaub in Münster" → "feinstaub-in-munster.spockly.json". */
const fileName = (title: string) =>
  `${
    title
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[^\w\s-]/g, '')
      .trim()
      .replace(/\s+/g, '-')
      .slice(0, 60) || 'journal'
  }.spockly.json`

export function exportJournal(journal: Journal) {
  const json = JSON.stringify({ format: FORMAT, version: 1, journal }, null, 2)
  const url = URL.createObjectURL(new Blob([json], { type: 'application/json' }))
  const link = Object.assign(document.createElement('a'), { href: url, download: fileName(journal.title) })
  link.click()
  URL.revokeObjectURL(url)
  useJournalStore.getState().markShared()
}

export async function importJournal(file: File) {
  try {
    const parsed = JSON.parse(await file.text()) as { format?: string; journal?: unknown }
    // Only what a journal has (a file may be old, hand-edited or from someone else).
    const journal = parsed.format === FORMAT ? cleanJournal(parsed.journal) : null
    if (!journal) throw new Error('not a journal')
    if (!window.confirm(t('journal.importConfirm'))) return
    useJournalStore.getState().replaceJournal(journal)
  } catch {
    window.alert(t('journal.importFailed', { name: file.name }))
  }
}
