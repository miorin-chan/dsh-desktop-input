import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Config } from '../index.js'

test('autoDictate is on by default and accepts boolean updates', () => {
  for (const input of [undefined, {}, { autoDictate: true }, { autoDictate: false }]) {
    const result = Config['~standard'].validate(input)
    assert.equal(result.issues, undefined)
    assert.equal(result.value.autoDictate.get(), input?.autoDictate ?? true)
  }
})

test('a non-boolean autoDictate value is rejected at its field', () => {
  for (const autoDictate of ['false', 0, {}]) {
    const result = Config['~standard'].validate({ autoDictate })
    assert.equal(result.value, undefined)
    assert.ok(result.issues.some(issue => issue.path?.includes('autoDictate')))
  }
})
