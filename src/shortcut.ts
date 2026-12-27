export const DICTATION_SHORTCUT = 'Dictation'
export const DEFAULT_SHORTCUTS = ['Control+Option+Space'] as const
export const DEFAULT_DICTATION_SHORTCUTS = [DICTATION_SHORTCUT] as const
export const MAX_SHORTCUTS = 16

type ShortcutPair = { shortcuts: string[]; dictationShortcuts: string[] }

/** The stored chord format is shared. Option means Alt and Command means the system key. */
export function shortcutDefaults(platform: string): ShortcutPair {
  return {
    shortcuts: [...DEFAULT_SHORTCUTS],
    dictationShortcuts: platform === 'darwin' ? [...DEFAULT_DICTATION_SHORTCUTS] : ['Control+Option+D'],
  }
}

export type ShortcutModifier = 'Control' | 'Option' | 'Shift' | 'Command'
export type ParsedShortcut =
  | { readonly kind: 'dictation' }
  | { readonly kind: 'chord'; readonly modifiers: readonly ShortcutModifier[]; readonly key: string }

/**
 * Canonical ASCII pattern: `Dictation`, any 0–4 modifiers with `F1`–`F20`, or at least one of
 * `Control`/`Option`/`Command` with a non-modifier key (rejecting bare typing keys and `Shift`-only chords).
 */
export const SHORTCUT_PATTERN = /^(?:Dictation|(?:Control\+)?(?:Option\+)?(?:Shift\+)?(?:Command\+)?F(?:[1-9]|1[0-9]|20)|(?:Control\+(?:Option\+)?(?:Shift\+)?(?:Command\+)?|Option\+(?:Shift\+)?(?:Command\+)?|(?:Shift\+)?Command\+)(?:[A-Z0-9]|Space|Return|Tab|Backspace|Delete|Up|Down|Left|Right|Home|End|PageUp|PageDown|Minus|Equal|BracketLeft|BracketRight|Backslash|Semicolon|Quote|Backquote|Comma|Period|Slash))$/

export function modifierLabels(platform: string): Record<ShortcutModifier, string> {
  return platform === 'darwin'
    ? { Control: '⌃', Option: '⌥', Shift: '⇧', Command: '⌘' }
    : { Control: 'Ctrl', Option: 'Alt', Shift: 'Shift', Command: platform === 'win32' ? 'Win' : 'Super' }
}

const KEY_LABELS: Readonly<Record<string, string>> = {
  Space: 'Space', Return: '↩', Tab: '⇥', Backspace: '⌫', Delete: '⌦',
  Up: '↑', Down: '↓', Left: '←', Right: '→', Home: '↖', End: '↘', PageUp: '⇞', PageDown: '⇟',
  Minus: '-', Equal: '=', BracketLeft: '[', BracketRight: ']', Backslash: '\\',
  Semicolon: ';', Quote: "'", Backquote: '`', Comma: ',', Period: '.', Slash: '/',
}

const PC_KEY_LABELS: Readonly<Record<string, string>> = {
  ...KEY_LABELS, Return: 'Enter', Tab: 'Tab', Backspace: 'Backspace', Delete: 'Del',
  Home: 'Home', End: 'End', PageUp: 'PgUp', PageDown: 'PgDn',
}

const DOM_ALIASES: Readonly<Record<string, string>> = {
  Enter: 'Return', NumpadEnter: 'Return', IntlBackslash: 'Backslash',
  ArrowUp: 'Up', ArrowDown: 'Down', ArrowLeft: 'Left', ArrowRight: 'Right',
}

const MODIFIER_CODES = new Set([
  'MetaLeft', 'MetaRight', 'ControlLeft', 'ControlRight',
  'AltLeft', 'AltRight', 'ShiftLeft', 'ShiftRight', 'CapsLock', 'Fn',
])
const FUNCTION_KEY = /^F(?:[1-9]|1[0-9]|20)$/

export function parseShortcut(spec: string): ParsedShortcut | null {
  if (!SHORTCUT_PATTERN.test(spec)) return null
  if (spec === DICTATION_SHORTCUT) return { kind: 'dictation' }
  const parts = spec.split('+')
  const key = parts.pop()!
  return { kind: 'chord', modifiers: parts as ShortcutModifier[], key }
}

export function normalizeShortcuts(
  list?: readonly string[],
  fallback: readonly string[] = DEFAULT_SHORTCUTS,
): string[] {
  if (list === undefined) return [...fallback]
  return [...new Set(list.filter(item => typeof item === 'string' && SHORTCUT_PATTERN.test(item)))].slice(0, MAX_SHORTCUTS)
}

export function normalizeShortcutPair(
  shortcuts?: readonly string[],
  dictationShortcuts?: readonly string[],
  platform = 'darwin',
): ShortcutPair {
  const defaults = shortcutDefaults(platform)
  const supported = (list?: readonly string[]) => platform === 'darwin' ? list : list?.filter(item => item !== DICTATION_SHORTCUT)
  const toggle = normalizeShortcuts(supported(shortcuts), defaults.shortcuts)
  const used = new Set(toggle)
  const dictation = normalizeShortcuts(supported(dictationShortcuts), defaults.dictationShortcuts).filter(item => !used.has(item))
  return { shortcuts: toggle, dictationShortcuts: dictation }
}

export function areDefaultShortcuts(
  list: readonly string[],
  expected: readonly string[] = DEFAULT_SHORTCUTS,
): boolean {
  const norm = normalizeShortcuts(list, [])
  return norm.length === expected.length && norm.every((item, i) => item === expected[i])
}

export function shortcutKeycaps(spec: string, platform = 'darwin'): readonly string[] | 'dictation' {
  if (spec === DICTATION_SHORTCUT) return 'dictation'
  const parsed = parseShortcut(spec)
  if (!parsed || parsed.kind === 'dictation') return [spec]
  const labels = modifierLabels(platform)
  const modifiers = parsed.modifiers.map(mod => labels[mod])
  if (platform === 'darwin') return [...modifiers, KEY_LABELS[parsed.key] ?? parsed.key]
  return [...modifiers.flatMap(label => [label, '+']), PC_KEY_LABELS[parsed.key] ?? parsed.key]
}

export type ShortcutRecordEvent = Pick<KeyboardEvent,
  'code' | 'key' | 'ctrlKey' | 'altKey' | 'shiftKey' | 'metaKey' | 'isComposing' | 'keyCode'>

export type ShortcutRecordResult =
  | { readonly kind: 'ignore' }
  | { readonly kind: 'cancel' }
  | { readonly kind: 'needModifier' }
  | { readonly kind: 'recorded'; readonly shortcut: string }

function domCodeToKey(code: string): string | null {
  if (/^Key[A-Z]$/.test(code)) return code.slice(3)
  if (/^Digit[0-9]$/.test(code)) return code.slice(5)
  if (FUNCTION_KEY.test(code)) return code
  const candidate = Object.hasOwn(DOM_ALIASES, code) ? DOM_ALIASES[code] : code
  return Object.hasOwn(KEY_LABELS, candidate) ? candidate : null
}

export function recordShortcutKeyDown(event: ShortcutRecordEvent, platform = 'darwin'): ShortcutRecordResult {
  if (event.isComposing || event.keyCode === 229) return { kind: 'ignore' }
  const noModifiers = !event.ctrlKey && !event.altKey && !event.shiftKey && !event.metaKey
  if ((event.code === 'Escape' || event.key === 'Escape') && noModifiers) return { kind: 'cancel' }
  if (MODIFIER_CODES.has(event.code)) return { kind: 'ignore' }
  // Carbon uses physical codes. Win32 and X11 bind letters by value, which differs on layouts such as AZERTY.
  const key = platform !== 'darwin' && /^[a-zA-Z]$/.test(event.key) ? event.key.toUpperCase() : domCodeToKey(event.code)
  if (!key) return { kind: 'ignore' }
  if (!FUNCTION_KEY.test(key) && !event.ctrlKey && !event.altKey && !event.metaKey) return { kind: 'needModifier' }
  const modifiers: ShortcutModifier[] = []
  if (event.ctrlKey) modifiers.push('Control')
  if (event.altKey) modifiers.push('Option')
  if (event.shiftKey) modifiers.push('Shift')
  if (event.metaKey) modifiers.push('Command')
  const shortcut = [...modifiers, key].join('+')
  return SHORTCUT_PATTERN.test(shortcut) ? { kind: 'recorded', shortcut } : { kind: 'ignore' }
}
