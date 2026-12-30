import type { Context, Volatile } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-app-boot'
import type {} from '@deepseek-ai/dsh-client-connection'
import type {} from '@deepseek-ai/dsh-settings'
// Bundled from @deepseek-ai/schemastery 3.21.0, src/index.ts (array, boolean, object, string).
import z from '@deepseek-ai/schemastery'
import { jsonResponse, registerFetchRoute } from '@miorin/dsh-http-bridge/host'
import { disableAutoSettingsForm } from '@miorin/dsh-plugin-knobs-ui/host'
import { targetFor } from '../../platforms/targets.mts'
import { STATUS_PATH, type NativeStatus } from '../status.js'
import {
  MAX_SHORTCUTS, normalizeShortcutPair, shortcutDefaults, SHORTCUT_PATTERN,
} from '../shortcut.js'
import { startHelper, type Notify } from './helper.js'
import { observeLocale } from './locale.js'
import { resolveHelper } from './platform.js'
import { createServices } from './services.js'

export interface Preferences {
  /** Global shortcuts that toggle the floating editor; empty keeps only the menu bar item. */
  shortcuts: string[]
  /** Global shortcuts that open straight into recording or stop recording in the editor. */
  dictationShortcuts: string[]
  /** Automatically start dictation when opening an empty floating editor via toggle or menu bar. */
  autoDictate: boolean
  /** In apps that publish no controls, insert single-line drafts after confirming only the window. */
  compatInsert: boolean
}

export interface HostConfig {
  shortcuts: Volatile<string[]>
  dictationShortcuts: Volatile<string[]>
  autoDictate: Volatile<boolean>
  compatInsert: Volatile<boolean>
}

const defaults = shortcutDefaults(process.platform)
export const Config = z.object({
  shortcuts: z.array(z.string().pattern(SHORTCUT_PATTERN)).max(MAX_SHORTCUTS).default(defaults.shortcuts).volatile(),
  dictationShortcuts: z.array(z.string().pattern(SHORTCUT_PATTERN)).max(MAX_SHORTCUTS).default(defaults.dictationShortcuts).volatile(),
  autoDictate: z.boolean().default(false).volatile(),
  compatInsert: z.boolean().default(true).volatile(),
})

type PluginContext = Pick<Context, 'effect' | 'fiber' | 'get' | 'inject' | 'logger' | 'on'>

export function apply(ctx: PluginContext, config: HostConfig = Config({})): void {
  let status: NativeStatus = { state: 'web' }
  ctx.inject(['connection'], (scope: Pick<Context, 'connection' | 'effect'>) => {
    registerFetchRoute(scope, {
      path: STATUS_PATH,
      methods: ['GET'],
      requestBody: 'buffered',
      description: 'desktop-input: status',
      handle: () => jsonResponse(status),
    })
  })
  disableAutoSettingsForm(ctx)
  // The profile comes from the launcher. Shell environment variables can be inherited from another DSH.
  if (ctx.get('profileContext')?.name !== 'desktop') return
  const { platform, arch } = process
  const target = targetFor(platform, arch)
  if (!target) {
    status = { state: 'unsupported', platform, arch }
    return
  }
  const component = { package: target.package, version: target.version, platform: target.os }
  const log = ctx.logger('desktop-input')
  const result = resolveHelper(import.meta.url, target)
  if (!result.ok) {
    status = { state: 'failed', ...component, reason: result.reason }
    log.warn('Native input unavailable (%s). Expected %s@%s. Reinstall Desktop Input with optional dependencies.',
      result.reason, target.package, target.version)
    return
  }
  status = { state: 'starting', ...component }
  const readPair = () => normalizeShortcutPair(config.shortcuts.get(), config.dictationShortcuts.get(), platform)
  let pair = readPair()
  const switches = new Map<'autoDictate' | 'compatInsert', boolean>([['autoDictate', config.autoDictate.get()]])
  if (target.os === 'darwin') switches.set('compatInsert', config.compatInsert.get())
  let locale: string | null | undefined
  let push: Notify | undefined
  const shortcutPayload = () => ({ toggle: pair.shortcuts, dictation: pair.dictationShortcuts })
  ctx.on('loader/volatile-update', () => {
    const nextPair = readPair()
    if (nextPair.shortcuts.join('|') !== pair.shortcuts.join('|')
      || nextPair.dictationShortcuts.join('|') !== pair.dictationShortcuts.join('|')) {
      pair = nextPair
      push?.('shortcuts', shortcutPayload())
    }
    for (const [key, current] of switches) {
      const next = config[key].get()
      if (next === current) continue
      switches.set(key, next)
      push?.(key, next)
    }
  })
  observeLocale(ctx, next => {
    locale = next
    push?.('locale', next)
  })
  ctx.effect(() => startHelper(result.executable, [result.panel], log, {
    target, services: createServices(ctx),
    onCapabilities(capabilities) { status = { state: 'ready', ...component, capabilities } },
    onFailure(reason) { status = { state: 'failed', ...component, reason } },
    onReady(notify) {
      push = notify
      notify('shortcuts', shortcutPayload())
      for (const [key, enabled] of switches) notify(key, enabled)
      if (locale !== undefined) notify('locale', locale)
      return () => { if (push === notify) push = undefined }
    },
  }), 'desktop-input: native panel')
}
