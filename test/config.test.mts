import assert from 'node:assert/strict'
import { test } from 'node:test'
import z from '@deepseek-ai/schemastery'
import { Config } from '../index.js'
import { DEFAULT_SHORTCUTS, MAX_SHORTCUTS } from '../src/shortcut.ts'

test('autoDictate and shortcuts use expected defaults and accept valid updates', () => {
  for (const input of [undefined, {}, { autoDictate: true }, { autoDictate: false }]) {
    const result = Config['~standard'].validate(input)
    assert.equal(result.issues, undefined)
    assert.equal(result.value.autoDictate.get(), input?.autoDictate ?? true)
    assert.deepEqual(result.value.shortcuts.get(), [...DEFAULT_SHORTCUTS])
  }
  for (const shortcuts of [[], ['Dictation'], ['F13', 'Option+Space'], ['Control+Option+Shift+Command+Slash']]) {
    const result = Config['~standard'].validate({ shortcuts })
    assert.equal(result.issues, undefined)
    assert.deepEqual(result.value.shortcuts.get(), shortcuts)
  }
  // Verify Schemastery JSON serialization round-trips cleanly for settings UI rehydration.
  const rehydrated = new z(Config.toJSON())
  assert.equal(rehydrated.dict.shortcuts.type, 'array')
  assert.equal(rehydrated.dict.shortcuts.meta.max, MAX_SHORTCUTS)
  assert.equal(rehydrated.dict.shortcuts.meta.volatile, true)
  assert.deepEqual(rehydrated.dict.shortcuts.meta.default, [...DEFAULT_SHORTCUTS])
  assert.ok(rehydrated.dict.shortcuts.inner.meta.pattern?.source)
  assert.deepEqual(rehydrated({ shortcuts: ['F13'] }).shortcuts.get(), ['F13'])
  assert.throws(() => rehydrated({ shortcuts: ['Shift+A'] }))
})

test('invalid autoDictate and shortcuts values are rejected at their fields', () => {
  for (const autoDictate of ['false', 0, {}]) {
    const result = Config['~standard'].validate({ autoDictate })
    assert.equal(result.value, undefined)
    assert.ok(result.issues.some(issue => issue.path?.includes('autoDictate')))
  }
  for (const shortcuts of [
    ['Space'],
    ['Shift+A'],
    ['Option+Control+Space'],
    ['F21'],
    Array.from({ length: MAX_SHORTCUTS + 1 }, (_, i) => i < 16 ? `F${i + 1}` : 'Option+Space'),
    'Control+Option+Space',
  ]) {
    const result = Config['~standard'].validate({ shortcuts })
    assert.equal(result.value, undefined)
    assert.ok(result.issues.some(issue => issue.path?.includes('shortcuts')), `expected ${JSON.stringify(shortcuts)} to fail`)
  }
})
