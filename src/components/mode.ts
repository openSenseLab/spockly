export type Mode = 'canvas' | 'journal'

/** Which mode the page is in: the journal at #/journal, the single canvas otherwise. */
export const currentMode = (): Mode => (window.location.hash === '#/journal' ? 'journal' : 'canvas')
