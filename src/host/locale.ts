import type { Context } from '@deepseek-ai/cordis'

export interface SettingsEntry {
  readonly ns: string
  readonly value?: unknown
}

export interface SettingsService {
  describe(options?: { redactSecrets?: boolean }): readonly SettingsEntry[]
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    settings?: SettingsService
  }
  interface Events {
    'settings/document-updated'(ns: string, revision: number): void
  }
}

const LOCALE_TAG_PATTERN = /^[A-Za-z]{2,8}(?:[-_][A-Za-z0-9]{1,8})*$/u

/** Return the explicit DSH locale preference, null when unset/invalid, or undefined if reading failed. */
export function readLocalePreference(settings: SettingsService): string | null | undefined {
  let entries: readonly SettingsEntry[]
  try {
    entries = settings.describe({ redactSecrets: true })
  } catch {
    return undefined
  }
  const entry = entries.find(item => item.ns === 'locale')
  const value = entry?.value
  if (typeof value !== 'object' || value === null || !('preference' in value) || typeof value.preference !== 'string') {
    return null
  }
  const trimmed = value.preference.trim()
  return LOCALE_TAG_PATTERN.test(trimmed) ? trimmed : null
}

/** Observe DSH's optional `locale.preference` setting and notify only when the normalized value changes. */
export function observeLocale(ctx: Context, onChange: (locale: string | null) => void): void {
  let current: string | null | undefined
  const publish = (next: string | null | undefined) => {
    if (next === undefined || next === current) return
    current = next
    onChange(next)
  }
  ctx.inject(['settings'], scope => {
    const sync = () => {
      if (scope.settings) publish(readLocalePreference(scope.settings))
    }
    scope.on('settings/document-updated', ns => {
      if (ns === 'locale') sync()
    })
    sync()
  })
}
