import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-settings'

const LOCALE_TAG = /^[A-Za-z]{2,8}(?:[-_][A-Za-z0-9]{1,8})*$/u
type Entry = { readonly ns: string; readonly value?: unknown }

/** Return the explicit DSH locale preference, null when unset/invalid, or undefined if reading failed. */
export function readLocalePreference(settings: { describe(): readonly Entry[] }): string | null | undefined {
  let entries: readonly Entry[]
  try { entries = settings.describe() } catch { return undefined }
  const value = entries.find(item => item.ns === 'locale')?.value
  const pref = value && typeof value === 'object' && 'preference' in value ? value.preference : undefined
  if (typeof pref !== 'string') return null
  const trimmed = pref.trim()
  return LOCALE_TAG.test(trimmed) ? trimmed : null
}

/** Observe DSH's optional `locale.preference` setting and notify only when the normalized value changes. */
export function observeLocale(ctx: Pick<Context, 'inject'>, onChange: (locale: string | null) => void): void {
  let current: string | null | undefined
  ctx.inject(['settings'], (scope: Pick<Context, 'settings' | 'on'>) => {
    const sync = () => {
      const next = readLocalePreference(scope.settings)
      if (next !== undefined && next !== current) onChange(current = next)
    }
    scope.on('settings/document-updated', ns => { if (ns === 'locale') sync() })
    sync()
  })
}
