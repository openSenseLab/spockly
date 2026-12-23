import { createContext, useContext } from 'react'

/**
 * True when the inspection area has a height set by the learner (resize handle): its content
 * then stretches to fill that height (tables, maps, trees, lists) instead of using fixed caps.
 */
export const FillContext = createContext(false)

export const useFill = () => useContext(FillContext)
