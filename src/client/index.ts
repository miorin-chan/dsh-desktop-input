import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type { Preferences } from '../host'
import { LABELS, NS } from './labels'
import { PACKAGE, SETTINGS, Settings, type SettingsInjected } from './settings'

export const inject = ['slots', 'locale', 'configForms'] satisfies (keyof Context)[]
type PluginContext = Pick<Context, (typeof inject)[number] | 'effect' | 'get'>

export function apply(ctx: PluginContext): void {
  const preferences = ctx.configForms.get<Preferences>(NS)
  ctx.effect(() => ctx.locale.register(NS, LABELS))
  ctx.slots.inject(SETTINGS, () => ctx.slots.register({
    name: SETTINGS, key: PACKAGE, locale: NS,
    inject: (): SettingsInjected => ({
      writeShortcuts: change => {
        if ('revision' in change) {
          // Moving a key must not lose it if the Host refuses the destination group.
          return preferences.mutate([
            { op: 'set', path: ['shortcuts'], value: change.shortcuts },
            { op: 'set', path: ['dictationShortcuts'], value: change.dictationShortcuts },
          ], change.revision)
        }
        return change.shortcuts ? preferences.set('shortcuts', change.shortcuts)
          : preferences.set('dictationShortcuts', change.dictationShortcuts)
      },
      writeAutoDictate: autoDictate => preferences.set('autoDictate', autoDictate),
      writeCompatInsert: compatInsert => preferences.set('compatInsert', compatInsert),
      setRecording: active => {
        void (ctx.get('shortcuts') as { recording?(active: boolean): Promise<void> } | undefined)?.recording?.(active)?.catch(() => {})
      },
      hooks: { preferences },
    }),
  }, Settings))
}
