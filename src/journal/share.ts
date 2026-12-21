/**
 * A journal as a link: the whole journal, compressed, after the # of the address. Nothing is
 * stored on a server: the # part never even reaches one. Opening the link shows the journal as
 * a preview and computes its results again in the reader's browser; the reader's own journal
 * stays as it is.
 *
 * What comes from a link or a file was written by someone else: cleanJournal takes only what a
 * journal has, and removes line breaks from the blocks' fields, since the Python made from the
 * blocks puts some of them into comments, where a line break would start a line of code.
 */
import type { Cell, Journal } from './store'

/** The start of a shared journal's address, after the page's own. */
export const SHARED_PREFIX = '#/journal/view/'

/** Whether the page shows a shared journal (and not the reader's own). */
export const isSharedLink = (hash = globalThis.location?.hash ?? '') => hash.startsWith(SHARED_PREFIX)

/** Links longer than this get cut by some chat apps and e-mail programs. */
export const LONG_LINK = 8000

const FORMAT = 1

/** What is in the link: the journal and when it was shared. */
type Payload = { v: number; at: string; journal: Pick<Journal, 'title' | 'author' | 'cells'> }

// Bytes as base64url (letters, digits, - and _), which stays as it is in an address.
const toBase64Url = (bytes: Uint8Array) => {
  let binary = ''
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}
const fromBase64Url = (text: string) => {
  const binary = atob(text.replace(/-/g, '+').replace(/_/g, '/'))
  return Uint8Array.from(binary, (c) => c.charCodeAt(0))
}

const squeeze = async (text: string) =>
  new Uint8Array(await new Response(new Blob([text]).stream().pipeThrough(new CompressionStream('deflate-raw'))).arrayBuffer())
const unsqueeze = async (bytes: Uint8Array) =>
  new Response(new Blob([bytes as BlobPart]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).text()

/** Blockly gives every block a new id when it loads them: the link doesn't need the old ones. */
function withoutBlockIds(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(withoutBlockIds)
  if (!node || typeof node !== 'object') return node
  return Object.fromEntries(Object.entries(node).filter(([key]) => key !== 'id').map(([key, value]) => [key, withoutBlockIds(value)]))
}

/** The link that opens this journal, e.g. https://…/#/journal/view/… */
export async function shareLink(journal: Journal, now = new Date(), page = `${location.origin}${location.pathname}`): Promise<string> {
  const payload: Payload = {
    v: FORMAT,
    at: now.toISOString(),
    journal: {
      title: journal.title,
      author: journal.author,
      cells: journal.cells.map((cell) => (cell.type === 'text' ? cell : { ...cell, workspace: withoutBlockIds(cell.workspace) as object | null })),
    },
  }
  return `${page}${SHARED_PREFIX}${toBase64Url(await squeeze(JSON.stringify(payload)))}`
}

/** The journal in a shared link, and when it was shared. Throws if the link is broken or cut off. */
export async function journalFromLink(hash: string): Promise<{ journal: Journal; sharedAt: string | null }> {
  const payload = JSON.parse(await unsqueeze(fromBase64Url(hash.slice(SHARED_PREFIX.length)))) as Partial<Payload>
  const journal = cleanJournal(payload.journal)
  if (!journal) throw new Error('not a journal')
  return { journal, sharedAt: typeof payload.at === 'string' && !Number.isNaN(Date.parse(payload.at)) ? payload.at : null }
}

const text = (value: unknown) => (typeof value === 'string' ? value : '')

/** Line breaks and other control characters: none belong in a block's field. */
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g

/** The blocks' fields, without control characters; everything else of the blocks as it is. */
function cleanFields(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(cleanFields)
  if (!node || typeof node !== 'object') return node
  return Object.fromEntries(
    Object.entries(node).map(([key, value]) => [
      key,
      key === 'fields' && value && typeof value === 'object'
        ? Object.fromEntries(Object.entries(value).map(([name, v]) => [name, typeof v === 'string' ? v.replace(CONTROL, ' ') : v]))
        : cleanFields(value),
    ]),
  )
}

let made = 0
const freshId = () => `c${Date.now().toString(36)}${(made++).toString(36)}`

/**
 * A journal from someone else (a link or a file), or null if it isn't one: only what a journal
 * has, each cell with an id of its own, and fields without line breaks.
 */
export function cleanJournal(value: unknown): Journal | null {
  const journal = value as Partial<Journal> | null
  if (!journal || typeof journal !== 'object' || !Array.isArray(journal.cells)) return null
  const ids = new Set<string>()
  const cells = journal.cells.flatMap((raw): Cell[] => {
    if (!raw || typeof raw !== 'object') return []
    const cell = raw as unknown as { id?: unknown; type?: unknown; markdown?: unknown; title?: unknown; note?: unknown; workspace?: unknown }
    let id = text(cell.id)
    if (!id || ids.has(id)) id = freshId()
    ids.add(id)
    if (cell.type === 'text') return [{ id, type: 'text', markdown: text(cell.markdown) }]
    if (cell.type !== 'data' && cell.type !== 'analysis') return []
    const workspace = cell.workspace && typeof cell.workspace === 'object' ? (cleanFields(cell.workspace) as object) : null
    return [{ id, type: cell.type, title: text(cell.title), note: text(cell.note), workspace }]
  })
  return {
    title: text(journal.title),
    author: text(journal.author),
    cells,
    inspected: Array.isArray(journal.inspected) ? journal.inspected.filter((name): name is string => typeof name === 'string') : [],
    shared: false,
  }
}
