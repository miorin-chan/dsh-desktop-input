export const DICTATION_SHORTCUT = 'Dictation'
export const DEFAULT_SHORTCUTS = ['Control+Option+Space'] as const
export const DEFAULT_DICTATION_SHORTCUTS = [DICTATION_SHORTCUT] as const
export const MAX_SHORTCUTS = 16

export type ShortcutModifier = 'Control' | 'Option' | 'Shift' | 'Command'
export type ParsedShortcut =
  | { readonly kind: 'dictation' }
  | { readonly kind: 'chord'; readonly modifiers: readonly ShortcutModifier[]; readonly key: string }

/**
 * Canonical ASCII pattern: `Dictation`, any 0–4 modifiers with `F1`–`F20`, or at least one of
 * `Control`/`Option`/`Command` with a non-modifier key (rejecting bare typing keys and `Shift`-only chords).
 */
export const SHORTCUT_PATTERN = /^(?:Dictation|(?:Control\+)?(?:Option\+)?(?:Shift\+)?(?:Command\+)?F(?:[1-9]|1[0-9]|20)|(?:Control\+(?:Option\+)?(?:Shift\+)?(?:Command\+)?|Option\+(?:Shift\+)?(?:Command\+)?|(?:Shift\+)?Command\+)(?:[A-Z0-9]|Space|Return|Tab|Backspace|Delete|Up|Down|Left|Right|Home|End|PageUp|PageDown|Minus|Equal|BracketLeft|BracketRight|Backslash|Semicolon|Quote|Backquote|Comma|Period|Slash))$/

const MODIFIER_SYMBOLS: Readonly<Record<ShortcutModifier, string>> = {
  Control: '⌃', Option: '⌥', Shift: '⇧', Command: '⌘',
}

const KEY_LABELS: Readonly<Record<string, string>> = {
  Space: 'Space', Return: '↩', Tab: '⇥', Backspace: '⌫', Delete: '⌦',
  Up: '↑', Down: '↓', Left: '←', Right: '→', Home: '↖', End: '↘', PageUp: '⇞', PageDown: '⇟',
  Minus: '-', Equal: '=', BracketLeft: '[', BracketRight: ']', Backslash: '\\',
  Semicolon: ';', Quote: "'", Backquote: '`', Comma: ',', Period: '.', Slash: '/',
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
): { shortcuts: string[]; dictationShortcuts: string[] } {
  const toggle = normalizeShortcuts(shortcuts, DEFAULT_SHORTCUTS)
  const used = new Set(toggle)
  const dictation = normalizeShortcuts(dictationShortcuts, DEFAULT_DICTATION_SHORTCUTS).filter(item => !used.has(item))
  return { shortcuts: toggle, dictationShortcuts: dictation }
}

export function areDefaultShortcuts(
  list: readonly string[],
  expected: readonly string[] = DEFAULT_SHORTCUTS,
): boolean {
  const norm = normalizeShortcuts(list, [])
  return norm.length === expected.length && norm.every((item, i) => item === expected[i])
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
  if (/^Key[A-Z]$/.test(code)) return code.slice(3)
  if (/^Digit[0-9]$/.test(code)) return code.slice(5)
  if (FUNCTION_KEY.test(code)) return code
  const candidate = Object.hasOwn(DOM_ALIASES, code) ? DOM_ALIASES[code] : code
  return Object.hasOwn(KEY_LABELS, candidate) ? candidate : null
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
  const shortcut = [...modifiers, key].join('+')
  return SHORTCUT_PATTERN.test(shortcut) ? { kind: 'recorded', shortcut } : { kind: 'ignore' }
}
