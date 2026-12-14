/**
 * A journal as a file: to hand in, keep, or open on another computer. The file holds the
 * text, the blocks and the notes; results come back by running the cells again. Picked data
 * files are not in it (they stay on the student's computer).
 */
import { t } from '../i18n'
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

const isJournal = (value: unknown): value is Journal => {
  const journal = value as Journal | null
  return Boolean(journal && typeof journal.title === 'string' && Array.isArray(journal.cells))
}

export async function importJournal(file: File) {
  try {
    const parsed = JSON.parse(await file.text()) as { format?: string; journal?: unknown }
    if (parsed.format !== FORMAT || !isJournal(parsed.journal)) throw new Error('not a journal')
    if (!window.confirm(t('journal.importConfirm'))) return
    const journal = parsed.journal
    // A file from an older or hand-edited journal may lack these.
    useJournalStore.getState().replaceJournal({
      ...journal,
      author: journal.author ?? '',
      inspected: Array.isArray(journal.inspected) ? journal.inspected : [],
      shared: false,
    })
  } catch {
    window.alert(t('journal.importFailed', { name: file.name }))
  }
}
