export type Mode = 'canvas' | 'journal'

/** Which mode the page is in: the journal at #/journal (and a shared one at #/journal/view/…), the single canvas otherwise. */
export const currentMode = (): Mode => (/^#\/journal(\/|$)/.test(window.location.hash) ? 'journal' : 'canvas')
