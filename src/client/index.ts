import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type { Preferences } from '../host'
import { LABELS, NS } from './labels'
import { PACKAGE, SETTINGS, Settings, type SettingsInjected } from './settings'

export const inject = ['slots', 'locale', 'configForms']

export function apply(ctx: Context): void {
  const preferences = ctx.configForms.get<Preferences>(NS)
  ctx.effect(() => ctx.locale.register(NS, LABELS))
  ctx.slots.inject(SETTINGS, () => ctx.slots.register({
    name: SETTINGS, key: PACKAGE, locale: NS,
    inject: (): SettingsInjected => ({
      writeShortcuts: shortcuts => preferences.set('shortcuts', shortcuts),
      writeDictationShortcuts: shortcuts => preferences.set('dictationShortcuts', shortcuts),
      writeAutoDictate: autoDictate => preferences.set('autoDictate', autoDictate),
      writeCompatInsert: compatInsert => preferences.set('compatInsert', compatInsert),
      setRecording: active => {
        void (ctx.get('shortcuts') as { recording?(active: boolean): Promise<void> } | undefined)?.recording?.(active)?.catch(() => {})
      },
      hooks: { preferences },
    }),
  }, Settings))
}
