export const DICTATION_SHORTCUT = 'Dictation'
export const DEFAULT_CHORD_SHORTCUT = 'Control+Option+Space'
export const DEFAULT_SHORTCUTS = [DICTATION_SHORTCUT, DEFAULT_CHORD_SHORTCUT] as const
export const MAX_SHORTCUTS = 16
export const MODIFIERS = ['Control', 'Option', 'Shift', 'Command'] as const

export type ShortcutModifier = (typeof MODIFIERS)[number]
export type ParsedShortcut =
  | { readonly kind: 'dictation' }
  | { readonly kind: 'chord'; readonly modifiers: readonly ShortcutModifier[]; readonly key: string }

/**
 * Canonical ASCII pattern: `Dictation`, any 0–4 modifiers with `F1`–`F20`, or at least one of
 * `Control`/`Option`/`Command` with a non-modifier key (rejecting bare typing keys and `Shift`-only chords).
 */
export const SHORTCUT_PATTERN = /^(?:Dictation|(?:Control\+)?(?:Option\+)?(?:Shift\+)?(?:Command\+)?F(?:[1-9]|1[0-9]|20)|(?:Control\+(?:Option\+)?(?:Shift\+)?(?:Command\+)?|Option\+(?:Shift\+)?(?:Command\+)?|(?:Shift\+)?Command\+)(?:[A-Z0-9]|Space|Return|Tab|Backspace|Delete|Up|Down|Left|Right|Home|End|PageUp|PageDown|Minus|Equal|BracketLeft|BracketRight|Backslash|Semicolon|Quote|Backquote|Comma|Period|Slash))$/

const MODIFIER_SYMBOLS: Readonly<Record<ShortcutModifier, string>> = {
  Control: '⌃',
  Option: '⌥',
  Shift: '⇧',
  Command: '⌘',
}

const KEY_LABELS: Readonly<Record<string, string>> = {
  Space: 'Space',
  Return: '↩',
  Tab: '⇥',
  Backspace: '⌫',
  Delete: '⌦',
  Up: '↑',
  Down: '↓',
  Left: '←',
  Right: '→',
  Home: '↖',
  End: '↘',
  PageUp: '⇞',
  PageDown: '⇟',
  Minus: '-',
  Equal: '=',
  BracketLeft: '[',
  BracketRight: ']',
  Backslash: '\\',
  Semicolon: ';',
  Quote: "'",
  Backquote: '`',
  Comma: ',',
  Period: '.',
  Slash: '/',
}

const DOM_SPECIAL_KEYS: Readonly<Record<string, string>> = {
  Space: 'Space',
  Enter: 'Return',
  NumpadEnter: 'Return',
  Tab: 'Tab',
  Backspace: 'Backspace',
  Delete: 'Delete',
  ArrowUp: 'Up',
  ArrowDown: 'Down',
  ArrowLeft: 'Left',
  ArrowRight: 'Right',
  Home: 'Home',
  End: 'End',
  PageUp: 'PageUp',
  PageDown: 'PageDown',
  Minus: 'Minus',
  Equal: 'Equal',
  BracketLeft: 'BracketLeft',
  BracketRight: 'BracketRight',
  Backslash: 'Backslash',
  IntlBackslash: 'Backslash',
  Semicolon: 'Semicolon',
  Quote: 'Quote',
  Backquote: 'Backquote',
  Comma: 'Comma',
  Period: 'Period',
  Slash: 'Slash',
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

export function formatShortcut(shortcut: ParsedShortcut): string {
  return shortcut.kind === 'dictation' ? DICTATION_SHORTCUT : [...shortcut.modifiers, shortcut.key].join('+')
}

export function normalizeShortcuts(list: readonly string[] | undefined): string[] {
  if (list === undefined) return [...DEFAULT_SHORTCUTS]
  const seen = new Set<string>()
  const result: string[] = []
  for (const item of list) {
    if (typeof item !== 'string' || !SHORTCUT_PATTERN.test(item) || seen.has(item)) continue
    seen.add(item)
    result.push(item)
    if (result.length >= MAX_SHORTCUTS) break
  }
  return result
}

export function areDefaultShortcuts(list: readonly string[]): boolean {
  const norm = normalizeShortcuts(list)
  return norm.length === DEFAULT_SHORTCUTS.length && norm.every((item, i) => item === DEFAULT_SHORTCUTS[i])
}

export function shortcutKeycaps(spec: string): readonly string[] | 'dictation' {
  if (spec === DICTATION_SHORTCUT) return 'dictation'
  const parsed = parseShortcut(spec)
  if (!parsed || parsed.kind === 'dictation') return [spec]
  return [...parsed.modifiers.map(mod => MODIFIER_SYMBOLS[mod]), KEY_LABELS[parsed.key] ?? parsed.key]
}

export type ShortcutRecordEvent = Pick<KeyboardEvent,
  'code' | 'key' | 'ctrlKey' | 'altKey' | 'shiftKey' | 'metaKey' | 'isComposing' | 'keyCode'>

export type ShortcutRecordResult =
  | { readonly kind: 'ignore' }
  | { readonly kind: 'cancel' }
  | { readonly kind: 'needModifier' }
  | { readonly kind: 'recorded'; readonly shortcut: string }

function domCodeToKey(code: string): string | null {
  const letter = /^Key([A-Z])$/.exec(code)
  if (letter) return letter[1]
  const digit = /^Digit([0-9])$/.exec(code)
  if (digit) return digit[1]
  if (FUNCTION_KEY.test(code)) return code
  return Object.hasOwn(DOM_SPECIAL_KEYS, code) ? DOM_SPECIAL_KEYS[code] : null
}

export function recordShortcutKeyDown(event: ShortcutRecordEvent): ShortcutRecordResult {
  if (event.isComposing || event.keyCode === 229) return { kind: 'ignore' }
  const noModifiers = !event.ctrlKey && !event.altKey && !event.shiftKey && !event.metaKey
  if ((event.code === 'Escape' || event.key === 'Escape') && noModifiers) return { kind: 'cancel' }
  if (MODIFIER_CODES.has(event.code)) return { kind: 'ignore' }
  const key = domCodeToKey(event.code)
  if (!key) return { kind: 'ignore' }
  if (!FUNCTION_KEY.test(key) && !event.ctrlKey && !event.altKey && !event.metaKey) return { kind: 'needModifier' }
  const modifiers: ShortcutModifier[] = []
  if (event.ctrlKey) modifiers.push('Control')
  if (event.altKey) modifiers.push('Option')
  if (event.shiftKey) modifiers.push('Shift')
  if (event.metaKey) modifiers.push('Command')
  const shortcut = formatShortcut({ kind: 'chord', modifiers, key })
  return SHORTCUT_PATTERN.test(shortcut) ? { kind: 'recorded', shortcut } : { kind: 'ignore' }
}
