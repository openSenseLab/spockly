/**
 * The page of a shared journal: read from the link before the page is drawn, shown as a
 * preview, kept only while the page is open. The reader can take it over as their own journal.
 */
import { t } from '../i18n'
import { isSharedLink, journalFromLink } from './share'
import { JOURNAL_KEY, useJournalStore } from './store'

/** What the page shows: the reader's own journal, a shared one, or a link that holds none. */
export const sharedView: { status: 'own' | 'shared' | 'broken'; sharedAt: string | null } = {
  status: isSharedLink() ? 'shared' : 'own',
  sharedAt: null,
}

export async function openSharedJournal(hash: string) {
  try {
    const { journal, sharedAt } = await journalFromLink(hash)
    useJournalStore.getState().replaceJournal(journal)
    Object.assign(sharedView, { status: 'shared', sharedAt })
  } catch {
    // Cut off or changed on the way: nothing to show, and nothing of the reader's own to run.
    useJournalStore.getState().replaceJournal({ title: '', author: '', cells: [], inspected: [], shared: false })
    Object.assign(sharedView, { status: 'broken', sharedAt: null })
  }
}

/** Back to the reader's own journal, which the shared one never changed. */
export function openOwnJournal() {
  window.location.hash = '#/journal'
  window.location.reload()
}

/** The shared journal becomes the reader's own (after asking: their journal is replaced). */
export function takeOver() {
  if (!window.confirm(t('journal.shared.takeConfirm'))) return
  const { journal } = useJournalStore.getState()
  window.localStorage.setItem(JOURNAL_KEY, JSON.stringify({ state: { journal: { ...journal, inspected: [], shared: false } }, version: 1 }))
  openOwnJournal()
}
