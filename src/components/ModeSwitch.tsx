import { SegmentedControl } from '@radix-ui/themes'

import { saveFilesForReload } from '../blocks/fileStore'
import { t } from '../i18n'
import { saveWorkspaceForReload } from './blockly/carryWorkspace'

import type { Mode } from './mode'

/**
 * The single canvas, or the journal. Switching reloads the page (each mode sets up its blocks
 * its own way); the canvas's blocks and the picked files are kept, the journal keeps itself.
 */
export function ModeSwitch({ mode }: { mode: Mode }) {
  const onChange = (next: string) => {
    if (next === mode) return
    saveWorkspaceForReload()
    saveFilesForReload()
    window.location.hash = next === 'journal' ? '#/journal' : ''
    window.location.reload()
  }
  return (
    <SegmentedControl.Root value={mode} onValueChange={onChange} aria-label={t('mode.label')}>
      <SegmentedControl.Item value="canvas">{t('mode.canvas')}</SegmentedControl.Item>
      <SegmentedControl.Item value="journal">{t('mode.journal')}</SegmentedControl.Item>
    </SegmentedControl.Root>
  )
}
