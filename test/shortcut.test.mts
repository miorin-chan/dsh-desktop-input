import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  areDefaultShortcuts,
  DEFAULT_DICTATION_SHORTCUTS,
  DEFAULT_SHORTCUTS,
  DICTATION_SHORTCUT,
  MAX_SHORTCUTS,
  normalizeShortcutPair,
  normalizeShortcuts,
  parseShortcut,
  recordShortcutKeyDown,
  SHORTCUT_PATTERN,
  shortcutDefaults,
  shortcutKeycaps,
} from '../src/shortcut.ts'

test('parseShortcut accepts valid canonical bindings and rejects invalid forms', () => {
  assert.deepEqual(parseShortcut(DICTATION_SHORTCUT), { kind: 'dictation' })
  assert.deepEqual(parseShortcut('Control+Option+Space'), { kind: 'chord', modifiers: ['Control', 'Option'], key: 'Space' })
  assert.deepEqual(parseShortcut('F13'), { kind: 'chord', modifiers: [], key: 'F13' })
  assert.deepEqual(parseShortcut('Shift+F5'), { kind: 'chord', modifiers: ['Shift'], key: 'F5' })
  assert.deepEqual(parseShortcut('Control+Option+Shift+Command+Return'), {
    kind: 'chord', modifiers: ['Control', 'Option', 'Shift', 'Command'], key: 'Return',
  })
  assert.deepEqual(parseShortcut('Command+Slash'), { kind: 'chord', modifiers: ['Command'], key: 'Slash' })

  for (const invalid of ['', 'Space', 'A', 'Shift+A', 'Option+Control+Space', 'F0', 'F21', 'Command+Unknown', 'Control+Space+A', 'Dictation+Space']) {
    assert.equal(SHORTCUT_PATTERN.test(invalid), false, `expected ${invalid} to be rejected`)
    assert.equal(parseShortcut(invalid), null)
  }
})

test('normalizeShortcuts and normalizeShortcutPair enforce defaults, deduplication, and mutual exclusion', () => {
  assert.deepEqual(DEFAULT_SHORTCUTS, ['Control+Option+Space'])
  assert.deepEqual(DEFAULT_DICTATION_SHORTCUTS, ['Dictation'])
  assert.deepEqual(normalizeShortcuts(undefined), ['Control+Option+Space'])
  assert.deepEqual(normalizeShortcuts(undefined, DEFAULT_DICTATION_SHORTCUTS), ['Dictation'])
  assert.deepEqual(normalizeShortcuts([]), [])
  assert.deepEqual(normalizeShortcuts(['Option+Space', 'bad', 'Option+Space', 'Dictation', 'Shift+A']), ['Option+Space', 'Dictation'])
  const many = Array.from({ length: 20 }, (_, i) => `F${i + 1}`)
  assert.equal(normalizeShortcuts(many).length, MAX_SHORTCUTS)
  assert.deepEqual(normalizeShortcutPair(undefined, undefined), {
    shortcuts: ['Control+Option+Space'],
    dictationShortcuts: ['Dictation'],
  })
  assert.deepEqual(normalizeShortcutPair(['Option+Space', 'Dictation'], ['Dictation', 'F13', 'Option+Space']), {
    shortcuts: ['Option+Space', 'Dictation'],
    dictationShortcuts: ['F13'],
  })
  assert.equal(areDefaultShortcuts(['Control+Option+Space']), true)
  assert.equal(areDefaultShortcuts(['Dictation'], DEFAULT_DICTATION_SHORTCUTS), true)
  assert.equal(areDefaultShortcuts(['Control+Option+Space', 'Dictation']), false)
  assert.equal(areDefaultShortcuts(['Option+Space']), false)
  assert.equal(areDefaultShortcuts(['F13'], DEFAULT_DICTATION_SHORTCUTS), false)
})

test('shortcutKeycaps formats Dictation and chords with Mac symbols', () => {
  assert.equal(shortcutKeycaps('Dictation'), 'dictation')
  assert.deepEqual(shortcutKeycaps('Control+Option+Space'), ['⌃', '⌥', 'Space'])
  assert.deepEqual(shortcutKeycaps('Shift+Command+Return'), ['⇧', '⌘', '↩'])
  assert.deepEqual(shortcutKeycaps('F13'), ['F13'])
})

test('Windows and Linux ignore Apple Dictation without stealing F5 or refilling empty groups', () => {
  for (const platform of ['win32', 'linux']) {
    const defaults = { shortcuts: ['Control+Option+Space'], dictationShortcuts: ['Control+Option+D'] }
    assert.deepEqual(shortcutDefaults(platform), defaults)
    assert.deepEqual(normalizeShortcutPair(undefined, undefined, platform), defaults)
    assert.deepEqual(normalizeShortcutPair(['Dictation'], [], platform), { shortcuts: [], dictationShortcuts: [] })
    assert.deepEqual(normalizeShortcutPair(['F5', 'Dictation'], ['Dictation', 'F5', 'F6'], platform), {
      shortcuts: ['F5'], dictationShortcuts: ['F6'],
    })
    assert.deepEqual(normalizeShortcutPair(['Control+Option+D'], undefined, platform).dictationShortcuts, [])
  }
  assert.deepEqual(shortcutKeycaps('Control+Option+Space', 'win32'), ['Ctrl', '+', 'Alt', '+', 'Space'])
  assert.deepEqual(shortcutKeycaps('Shift+Command+Return', 'linux'), ['Shift', '+', 'Super', '+', 'Enter'])
  assert.deepEqual(shortcutKeycaps('Command+Delete', 'win32'), ['Win', '+', 'Del'])
})

test('recordShortcutKeyDown handles composing, modifiers, cancel, needModifier, and canonical chords', () => {
  const base = { code: '', key: '', ctrlKey: false, altKey: false, shiftKey: false, metaKey: false, isComposing: false, keyCode: 0 }
  assert.deepEqual(recordShortcutKeyDown({ ...base, code: 'KeyA', metaKey: true, isComposing: true }), { kind: 'ignore' })
  assert.deepEqual(recordShortcutKeyDown({ ...base, code: 'KeyA', metaKey: true, keyCode: 229 }), { kind: 'ignore' })
  assert.deepEqual(recordShortcutKeyDown({ ...base, code: 'MetaLeft', metaKey: true }), { kind: 'ignore' })
  assert.deepEqual(recordShortcutKeyDown({ ...base, code: 'Fn' }), { kind: 'ignore' })
  assert.deepEqual(recordShortcutKeyDown({ ...base, code: 'Escape', key: 'Escape' }), { kind: 'cancel' })
  assert.deepEqual(recordShortcutKeyDown({ ...base, code: 'KeyA', key: 'a' }), { kind: 'needModifier' })
  assert.deepEqual(recordShortcutKeyDown({ ...base, code: 'KeyA', key: 'A', shiftKey: true }), { kind: 'needModifier' })
  const azerty = { ...base, code: 'KeyQ', key: 'a', ctrlKey: true }
  assert.deepEqual(recordShortcutKeyDown(azerty, 'darwin'), { kind: 'recorded', shortcut: 'Control+Q' })
  assert.deepEqual(recordShortcutKeyDown(azerty, 'linux'), { kind: 'recorded', shortcut: 'Control+A' })
  assert.deepEqual(recordShortcutKeyDown({ ...azerty, key: 'й' }, 'win32'), { kind: 'recorded', shortcut: 'Control+Q' })
  assert.deepEqual(recordShortcutKeyDown({ ...base, code: 'F13', key: 'F13' }), { kind: 'recorded', shortcut: 'F13' })
  assert.deepEqual(recordShortcutKeyDown({ ...base, code: 'Space', key: ' ', altKey: true }), { kind: 'recorded', shortcut: 'Option+Space' })
  assert.deepEqual(recordShortcutKeyDown({ ...base, code: 'Enter', key: 'Enter', ctrlKey: true, shiftKey: true, metaKey: true }), {
    kind: 'recorded', shortcut: 'Control+Shift+Command+Return',
  })
  assert.deepEqual(recordShortcutKeyDown({ ...base, code: 'IntlBackslash', ctrlKey: true }), {
    kind: 'recorded', shortcut: 'Control+Backslash',
  })
})
