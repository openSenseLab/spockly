import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { Theme } from '@radix-ui/themes'
import '@radix-ui/themes/styles.css'

import './index.css'
import App from './App.tsx'
import { currentMode } from './components/mode'
import { enableJournalScope } from './journal/canvases'
import { JournalApp } from './journal/JournalApp'

// The journal's cells use the datasets of the cells above them (blocks/program: datasetBlocks).
const journal = currentMode() === 'journal'
if (journal) enableJournalScope()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Theme appearance="light" accentColor="cyan" grayColor="slate" radius="large" panelBackground="solid">
      {journal ? <JournalApp /> : <App />}
    </Theme>
  </StrictMode>,
)
