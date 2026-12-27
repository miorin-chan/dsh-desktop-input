import assert from 'node:assert/strict'
import { test } from 'node:test'
import z from '@deepseek-ai/schemastery'
import { Config } from '../index.js'
import { MAX_SHORTCUTS, shortcutDefaults } from '../src/shortcut.ts'

const { shortcuts: DEFAULT_SHORTCUTS, dictationShortcuts: DEFAULT_DICTATION_SHORTCUTS } = shortcutDefaults(process.platform)

test('switches, shortcuts, and dictationShortcuts use expected defaults and accept valid updates', () => {
  for (const input of [undefined, {}, { autoDictate: true }, { compatInsert: false }]) {
    const result = Config['~standard'].validate(input)
    assert.equal(result.issues, undefined)
    assert.equal(result.value.autoDictate.get(), input?.autoDictate ?? false)
    assert.equal(result.value.compatInsert.get(), input?.compatInsert ?? true)
    assert.deepEqual(result.value.shortcuts.get(), [...DEFAULT_SHORTCUTS])
    assert.deepEqual(result.value.dictationShortcuts.get(), [...DEFAULT_DICTATION_SHORTCUTS])
  }
  for (const shortcuts of [[], ['Dictation'], ['F13', 'Option+Space'], ['Control+Option+Shift+Command+Slash']]) {
    const result = Config['~standard'].validate({ shortcuts, dictationShortcuts: shortcuts })
    assert.equal(result.issues, undefined)
    assert.deepEqual(result.value.shortcuts.get(), shortcuts)
    assert.deepEqual(result.value.dictationShortcuts.get(), shortcuts)
  }
  // Verify Schemastery JSON serialization round-trips cleanly for settings UI rehydration.
  const rehydrated = new z(Config.toJSON())
  assert.equal(rehydrated.dict.shortcuts.type, 'array')
  assert.equal(rehydrated.dict.shortcuts.meta.max, MAX_SHORTCUTS)
  assert.equal(rehydrated.dict.shortcuts.meta.volatile, true)
  assert.deepEqual(rehydrated.dict.shortcuts.meta.default, [...DEFAULT_SHORTCUTS])
  assert.ok(rehydrated.dict.shortcuts.inner.meta.pattern?.source)
  assert.equal(rehydrated.dict.dictationShortcuts.type, 'array')
  assert.equal(rehydrated.dict.dictationShortcuts.meta.max, MAX_SHORTCUTS)
  assert.equal(rehydrated.dict.dictationShortcuts.meta.volatile, true)
  assert.deepEqual(rehydrated.dict.dictationShortcuts.meta.default, [...DEFAULT_DICTATION_SHORTCUTS])
  assert.ok(rehydrated.dict.dictationShortcuts.inner.meta.pattern?.source)
  assert.equal(rehydrated.dict.autoDictate.meta.default, false)
  assert.equal(rehydrated.dict.compatInsert.meta.default, true)
  assert.deepEqual(rehydrated({ shortcuts: ['F13'], dictationShortcuts: ['Option+Space'] }).shortcuts.get(), ['F13'])
  assert.deepEqual(rehydrated({ shortcuts: ['F13'], dictationShortcuts: ['Option+Space'] }).dictationShortcuts.get(), ['Option+Space'])
  assert.throws(() => rehydrated({ shortcuts: ['Shift+A'] }))
  assert.throws(() => rehydrated({ dictationShortcuts: ['Shift+A'] }))
})

test('invalid switches, shortcuts, and dictationShortcuts values are rejected at their fields', () => {
  for (const field of ['autoDictate', 'compatInsert']) {
    for (const value of ['false', 0, {}]) {
      const result = Config['~standard'].validate({ [field]: value })
      assert.equal(result.value, undefined)
      assert.ok(result.issues.some(issue => issue.path?.includes(field)))
    }
  }
  const invalidLists = [
    ['Space'],
    ['Shift+A'],
    ['Option+Control+Space'],
    ['F21'],
    Array.from({ length: MAX_SHORTCUTS + 1 }, (_, i) => i < 16 ? `F${i + 1}` : 'Option+Space'),
    'Control+Option+Space',
  ]
  for (const field of ['shortcuts', 'dictationShortcuts']) {
    for (const value of invalidLists) {
      const result = Config['~standard'].validate({ [field]: value })
      assert.equal(result.value, undefined)
      assert.ok(result.issues.some(issue => issue.path?.includes(field)), `expected ${field}=${JSON.stringify(value)} to fail`)
    }
  }
})
