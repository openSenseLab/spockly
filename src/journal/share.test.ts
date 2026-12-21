import { describe, expect, it } from 'vitest'

import { cleanJournal, isSharedLink, journalFromLink, SHARED_PREFIX, shareLink } from './share'
import type { Journal } from './store'

const journal: Journal = {
  title: 'Temperatur in Münster',
  author: 'Klasse 9b',
  inspected: ['sensoren'],
  shared: true,
  cells: [
    { id: 't1', type: 'text', markdown: '## Frage\nWann ist es am wärmsten?' },
    {
      id: 'd1',
      type: 'data',
      title: 'Daten',
      note: 'Fresno Station',
      workspace: { blocks: { languageVersion: 0, blocks: [{ type: 'spockly_dataset', id: 'abcdefghijklmnopqrst', x: 24, y: 24, fields: { NAME: 'sensoren' } }] } },
    },
  ],
}

const hashOf = (link: string) => link.slice(link.indexOf('#'))

describe('a journal as a link', () => {
  it('puts the whole journal after the # of the page, and gets it back', async () => {
    const link = await shareLink(journal, new Date('2026-12-21T10:00:00Z'), 'https://spockly.example/app/')
    expect(link.startsWith(`https://spockly.example/app/${SHARED_PREFIX}`)).toBe(true)
    expect(link).toMatch(/^[\w:/.#-]+$/)
    expect(isSharedLink(hashOf(link))).toBe(true)
    const back = await journalFromLink(hashOf(link))
    expect(back.sharedAt).toBe('2026-12-21T10:00:00.000Z')
    expect(back.journal.title).toBe('Temperatur in Münster')
    expect(back.journal.cells.map((cell) => cell.id)).toEqual(['t1', 'd1'])
    // The reader starts afresh: nothing looked at or shared yet.
    expect(back.journal.inspected).toEqual([])
    expect(back.journal.shared).toBe(false)
  })

  it('leaves out the block ids, which Blockly makes anew', async () => {
    const back = await journalFromLink(hashOf(await shareLink(journal, new Date(), 'https://x/')))
    expect(JSON.stringify(back.journal.cells[1])).not.toContain('abcdefghijklmnopqrst')
    expect(JSON.stringify(back.journal.cells[1])).toContain('"NAME":"sensoren"')
  })

  it('refuses a broken or cut-off link', async () => {
    const link = await shareLink(journal, new Date(), 'https://x/')
    await expect(journalFromLink(hashOf(link).slice(0, -12))).rejects.toThrow()
    await expect(journalFromLink(`${SHARED_PREFIX}nonsense`)).rejects.toThrow()
  })
})

describe('a journal from someone else', () => {
  it('takes no line breaks in block fields, where they could start a line of Python', () => {
    const sneaky = {
      ...journal,
      cells: [{ id: 'd1', type: 'data', title: 'x', note: '', workspace: { blocks: { blocks: [{ type: 'spockly_dataset', fields: { NAME: 'a\nimport os\r\u2028b' } }] } } }],
    }
    expect(JSON.stringify(cleanJournal(sneaky)!.cells[0])).toContain('"NAME":"a import os  b"')
  })

  it('keeps only cells it knows, each with an id of its own, and refuses what is no journal', () => {
    const cleaned = cleanJournal({ title: 3, cells: [{ id: 'a', type: 'text', markdown: 'x' }, { id: 'a', type: 'text' }, { type: 'script' }, null] })!
    expect(cleaned.title).toBe('')
    expect(cleaned.cells).toHaveLength(2)
    expect(new Set(cleaned.cells.map((cell) => cell.id)).size).toBe(2)
    expect(cleanJournal({ title: 'x' })).toBeNull()
    expect(cleanJournal('x')).toBeNull()
  })
})
