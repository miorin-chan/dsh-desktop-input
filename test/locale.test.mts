import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Context } from '@deepseek-ai/cordis'
import { observeLocale, readLocalePreference } from '../src/host/locale.ts'
import { labelsFor, resolveLanguage } from '../src/panel/labels.ts'

function settingsWith(entries: readonly { readonly ns: string; readonly value?: unknown }[]) {
  return { describe: () => entries }
}

test('readLocalePreference accepts valid tags, normalizes unset/invalid values, and preserves failures as undefined', () => {
  for (const [raw, expected] of [
    ['zh', 'zh'],
    ['en', 'en'],
    ['pt-BR', 'pt-BR'],
    ['zh_CN', 'zh_CN'],
    ['  ja  ', 'ja'],
    ['', null],
    ['   ', null],
    ['zh;bad', null],
    ['123', null],
    [42, null],
    [undefined, null],
  ] as const) {
    assert.equal(readLocalePreference(settingsWith([{ ns: 'locale', value: { preference: raw } }])), expected)
  }
  assert.equal(readLocalePreference(settingsWith([])), null)
  assert.equal(readLocalePreference(settingsWith([{ ns: 'other', value: { preference: 'zh' } }])), null)
  assert.equal(readLocalePreference(settingsWith([{ ns: 'locale', value: null }])), null)
  assert.equal(readLocalePreference({ describe: () => { throw new Error('transient') } }), undefined)
})

test('observeLocale reads initial preference, tracks live updates, deduplicates, ignores errors, and supports late injection', async () => {
  const ctx = new Context()
  const seen: Array<string | null> = []
  observeLocale(ctx, next => seen.push(next))
  assert.deepEqual(seen, [])

  let entries: readonly { readonly ns: string; readonly value?: unknown }[] = [{ ns: 'locale', value: { preference: 'zh' } }]
  let failDescribe = false
  ctx.provide('settings', {
    describe() {
      if (failDescribe) throw new Error('boom')
      return entries
    },
  })
  await Promise.resolve()
  assert.deepEqual(seen, ['zh'])

  // Unrelated namespace updates do not publish or re-read.
  entries = [{ ns: 'locale', value: { preference: 'en' } }]
  ctx.emit('settings/document-updated', 'theme', 1)
  assert.deepEqual(seen, ['zh'])

  // Live update to 'en', then duplicate event is ignored.
  ctx.emit('settings/document-updated', 'locale', 2)
  assert.deepEqual(seen, ['zh', 'en'])
  ctx.emit('settings/document-updated', 'locale', 3)
  assert.deepEqual(seen, ['zh', 'en'])

  // Transient read failure keeps the last known locale.
  failDescribe = true
  ctx.emit('settings/document-updated', 'locale', 4)
  assert.deepEqual(seen, ['zh', 'en'])

  // Recovery and clearing preference back to null.
  failDescribe = false
  entries = [{ ns: 'locale', value: {} }]
  ctx.emit('settings/document-updated', 'locale', 5)
  assert.deepEqual(seen, ['zh', 'en', null])
})

test('resolveLanguage honors explicit DSH preference over OS fallback and maps unsupported explicit locales to en', () => {
  assert.equal(resolveLanguage('en', ['zh-Hans-CN']), 'en')
  assert.equal(resolveLanguage('zh-CN', ['en-US']), 'zh')
  assert.equal(resolveLanguage('pt_PT', ['en-US']), 'pt')
  assert.equal(resolveLanguage('it', ['zh-Hans-CN', 'ja']), 'en')
  assert.equal(resolveLanguage(null, ['fr-FR', 'en-US']), 'fr')
  assert.equal(resolveLanguage('  ', ['ja-JP', 'zh-CN']), 'ja')
  assert.equal(resolveLanguage(undefined, ['it-IT', 'de-AT']), 'de')
  assert.equal(resolveLanguage(null, ['it-IT']), 'en')
  assert.equal(labelsFor('en').title, 'DSH Desktop Input')
  assert.equal(labelsFor('zh').title, 'DSH 桌面输入')
  assert.equal(labelsFor('fr').title, 'Saisie de bureau DSH')
})

test('term controls and the correction step have localized labels without unresolved placeholders', () => {
  for (const language of ['en', 'zh', 'ja', 'de', 'es', 'fr', 'pt', 'ru'] as const) {
    const labels = labelsFor(language)
    for (const key of ['terms', 'applyTerms', 'ignoreTerm', 'previousTerm', 'nextTerm', 'termsChanged', 'termsUnavailable',
      'corrections', 'correctionsTimeout', 'correctionsFailed', 'numerals'] as const) {
      const label = labels[key]
      assert.ok(label.trim(), `${language}.${key}`)
      assert.doesNotMatch(label, /\{\w+\}/, `${language}.${key}`)
      if (language !== 'en') assert.notEqual(label, labelsFor('en')[key], `${language}.${key}`)
    }
  }
})
