import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { Theme } from '@radix-ui/themes'
import '@radix-ui/themes/styles.css'

import './index.css'
import App from './App.tsx'
import { currentMode } from './components/mode'
import { enableJournalScope } from './journal/canvases'
import { JournalApp } from './journal/JournalApp'
import { openSharedJournal } from './journal/shared'
import { isSharedLink } from './journal/share'

// The journal's cells use the datasets of the cells above them (blocks/program: datasetBlocks).
const journal = currentMode() === 'journal'
if (journal) enableJournalScope()

const render = () =>
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <Theme appearance="light" accentColor="cyan" grayColor="slate" radius="large" panelBackground="solid">
        {journal ? <JournalApp /> : <App />}
      </Theme>
    </StrictMode>,
  )

// A link pasted into a tab with spockly open changes only the part after #: the page is made anew for it.
const openedAt = window.location.hash
window.addEventListener('hashchange', () => {
  if (window.location.hash !== openedAt) window.location.reload()
})

// A shared journal is read from the link first, so its cells are there from the start.
if (journal && isSharedLink()) void openSharedJournal(window.location.hash).then(render)
else render()
