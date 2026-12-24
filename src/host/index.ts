import type { Context, Volatile } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-app-boot'
import type {} from '@deepseek-ai/dsh-settings'
// Bundled from @deepseek-ai/schemastery 3.20.2-alpha.3, src/index.ts (array, boolean, object, string).
import z from '@deepseek-ai/schemastery'
import { fileURLToPath } from 'node:url'
import {
  DEFAULT_DICTATION_SHORTCUTS, DEFAULT_SHORTCUTS, MAX_SHORTCUTS, normalizeShortcutPair, SHORTCUT_PATTERN,
} from '../shortcut.js'
import { startHelper, type Notify } from './helper.js'
import { observeLocale } from './locale.js'
import { createServices } from './services.js'

export interface Preferences {
  /** Global shortcuts that toggle the floating editor; empty keeps only the menu bar item. */
  shortcuts: string[]
  /** Global shortcuts that open straight into recording or stop recording in the editor. */
  dictationShortcuts: string[]
  /** Automatically start dictation when opening an empty floating editor via toggle or menu bar. */
  autoDictate: boolean
}

export interface HostConfig {
  shortcuts: Volatile<string[]>
  dictationShortcuts: Volatile<string[]>
  autoDictate: Volatile<boolean>
}

export const Config = z.object({
  shortcuts: z.array(z.string().pattern(SHORTCUT_PATTERN)).max(MAX_SHORTCUTS).default([...DEFAULT_SHORTCUTS]).volatile(),
  dictationShortcuts: z.array(z.string().pattern(SHORTCUT_PATTERN)).max(MAX_SHORTCUTS).default([...DEFAULT_DICTATION_SHORTCUTS]).volatile(),
  autoDictate: z.boolean().default(false).volatile(),
})

export function apply(ctx: Context, config: HostConfig = Config({})): void {
  ctx.inject(['settings'], scope => {
    scope.effect(() => scope.settings.configure({ auto: false }, ctx.fiber))
  })
  // The profile comes from the launcher. Shell environment variables can be inherited from another DSH.
  if (ctx.get('profileContext')?.name !== 'desktop' || process.platform !== 'darwin') return
  const executable = fileURLToPath(new URL('./bin/desktop-input', import.meta.url))
  const panel = fileURLToPath(new URL('./bin/panel.js', import.meta.url))
  let pair = normalizeShortcutPair(config.shortcuts.get(), config.dictationShortcuts.get())
  let autoDictate = config.autoDictate.get()
  let locale: string | null | undefined
  let push: Notify | undefined
  const shortcutPayload = () => ({ toggle: pair.shortcuts, dictation: pair.dictationShortcuts })
  ctx.on('loader/volatile-update', () => {
    const nextPair = normalizeShortcutPair(config.shortcuts.get(), config.dictationShortcuts.get())
    if (nextPair.shortcuts.join('|') !== pair.shortcuts.join('|')
      || nextPair.dictationShortcuts.join('|') !== pair.dictationShortcuts.join('|')) {
      pair = nextPair
      push?.('shortcuts', shortcutPayload())
    }
    const nextAuto = config.autoDictate.get()
    if (nextAuto !== autoDictate) {
      autoDictate = nextAuto
      push?.('autoDictate', autoDictate)
    }
  })
  observeLocale(ctx, next => {
    locale = next
    push?.('locale', next)
  })
  ctx.effect(() => startHelper(executable, [panel], ctx.logger('desktop-input'), undefined, undefined, createServices(ctx),
    notify => {
      push = notify
      notify('shortcuts', shortcutPayload())
      notify('autoDictate', autoDictate)
      if (locale !== undefined) notify('locale', locale)
      return () => { if (push === notify) push = undefined }
    }), 'desktop-input: macOS panel')
}
