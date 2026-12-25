import assert from 'node:assert/strict'
import { test } from 'node:test'
import { JSDOM } from 'jsdom'

const dom = new JSDOM('<!doctype html><html><head></head><body></body></html>')
let registration
dom.window.__ModuleLoader__ = { load(entry) { registration = entry } }
Object.assign(globalThis, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true })

const React = await import('react')
const runtime = await import('react/jsx-runtime')
const { createRoot } = await import('react-dom/client')
await import('../client.js')

const h = React.createElement
const ID = 'dsh-desktop-input'
const PACKAGE = `@miorin/${ID}`
const SETTINGS = 'plugins.bundle.config'
const LOCALES = ['en', 'zh', 'ja', 'de', 'es', 'fr', 'pt', 'ru']
const DEFAULT_TOGGLE = ['Control+Option+Space']
const DEFAULT_DICTATION = ['Dictation']

assert.equal(registration.id, PACKAGE)
const icon = name => () => h('svg', { 'data-icon': name })
const plugin = registration.factory(name => {
  if (name === 'react') return React
  if (name === 'react/jsx-runtime') return runtime
  if (name === '@deepseek-ai/dsh-client-ui-primitives') {
    return {
      Switch: ({ label, checked, onChange, disabled, describedBy }) =>
        h('button', {
          role: 'switch', 'aria-label': label, 'aria-checked': checked,
          'aria-describedby': describedBy, disabled, onClick: () => onChange(!checked),
        }),
      Button: ({ children, icon: glyph, variant: _v, size: _s, ...props }) =>
        h('button', { type: 'button', ...props }, glyph, children),
      ShortcutKeys: ({ keys }) =>
        h('span', { className: 'keys' }, keys.map((key, index) => h('kbd', { key: index }, key))),
      IconPlusOutlineRegular: icon('plus'),
      IconCloseOutlineRegular: icon('close'),
      IconRefreshOutlineRegular: icon('refresh'),
      IconMicrophoneOutlineRegular: icon('mic'),
    }
  }
  throw new Error(`Unexpected module request: ${name}`)
})

function source(initial) {
  const listeners = new Set()
  let value = initial
  return {
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener) },
    getSnapshot: () => value,
    publish(next) { value = next; for (const listener of [...listeners]) listener() },
  }
}

function activate(t, {
  form: initial = {
    status: 'ready', writable: true,
    value: { shortcuts: [...DEFAULT_TOGGLE], dictationShortcuts: [...DEFAULT_DICTATION], autoDictate: false, compatInsert: true },
  },
  set,
  recordingCalls,
} = {}) {
  const effects = []
  const entries = new Map()
  const roots = []
  const writes = []
  let labels
  const form = source(initial)
  form.set = set
    ? (field, value) => { writes.push([field, value]); return set(field, value, form) }
    : async (field, value) => {
        writes.push([field, value])
        form.publish({ ...form.getSnapshot(), value: { ...form.getSnapshot().value, [field]: value } })
        return true
      }
  plugin.apply({
    get(name) {
      if (name === 'shortcuts' && recordingCalls) {
        return { recording: async active => { recordingCalls.push(active) } }
      }
      return undefined
    },
    effect(install) { effects.push(install()) },
    configForms: { get(key) { assert.equal(key, ID); return form } },
    locale: { register(ns, table) { assert.equal(ns, ID); labels = table; return () => { labels = undefined } } },
    slots: {
      inject(_name, mount) { effects.push(mount()) },
      register(options, component) {
        entries.set(options.name, { options, component })
        return () => entries.delete(options.name)
      },
    },
  })
  const render = async (view, language = 'en') => {
    const entry = entries.get(SETTINGS)
    assert.ok(entry)
    assert.equal(entry.options.key, PACKAGE)
    assert.equal(entry.options.locale, ID)
    const { hooks, ...rest } = entry.options.inject()
    const container = document.createElement('div')
    document.body.append(container)
    const root = createRoot(container)
    roots.push({ root, container })
    function Host() {
      const usePreferences = select => select(React.useSyncExternalStore(hooks.preferences.subscribe, hooks.preferences.getSnapshot))
      return h(entry.component, { ...rest, view, t: key => labels[language][key], usePreferences })
    }
    await React.act(async () => { root.render(h(Host)) })
    return container
  }
  const dispose = async () => {
    await React.act(async () => {
      for (const { root, container } of roots.splice(0)) { root.unmount(); container.remove() }
    })
    for (const cleanup of effects.splice(0)) cleanup?.()
  }
  t.after(dispose)
  return { entries, writes, getLabels: () => labels, render, dispose }
}

test('declares required Client services and registers all eight complete locales', async t => {
  assert.deepEqual(plugin.inject, ['slots', 'locale', 'configForms'])
  const { entries, getLabels, dispose } = activate(t)
  const labels = getLabels()
  assert.ok(labels)
  assert.deepEqual(Object.keys(labels).sort(), [...LOCALES].sort())
  const keys = Object.keys(labels.en)
  for (const locale of LOCALES) {
    assert.deepEqual(Object.keys(labels[locale]).sort(), [...keys].sort())
    for (const key of keys) assert.ok(typeof labels[locale][key] === 'string' && labels[locale][key].trim().length > 0)
  }
  assert.equal(entries.size, 1)
  await dispose()
  assert.equal(entries.size, 0)
  assert.equal(getLabels(), undefined)
})

test('summary view renders nothing and page view toggles optimistically via switch and title', async t => {
  let resolveSave
  const { writes, render } = activate(t, {
    set: (_field, value, form) => new Promise(resolve => {
      resolveSave = ok => {
        if (ok) form.publish({ ...form.getSnapshot(), value: { ...form.getSnapshot().value, autoDictate: value } })
        resolve(ok)
      }
    }),
  })
  const summary = await render('summary')
  assert.equal(summary.innerHTML, '')

  const page = await render('page', 'zh')
  const toggle = page.querySelector('[role="switch"]')
  assert.ok(toggle)
  assert.equal(toggle.getAttribute('aria-checked'), 'false')
  assert.equal(toggle.disabled, false)

  await React.act(async () => { toggle.click() })
  assert.deepEqual(writes, [['autoDictate', true]])
  assert.equal(toggle.getAttribute('aria-checked'), 'true')
  assert.equal(toggle.disabled, true)
  await React.act(async () => { resolveSave(true) })
  assert.equal(toggle.getAttribute('aria-checked'), 'true')
  assert.equal(toggle.disabled, false)

  const title = [...page.querySelectorAll('*')].find(el => el.children.length === 0 && el.textContent === '打开时默认语音输入')
  assert.ok(title)
  await React.act(async () => { title.click() })
  assert.deepEqual(writes, [['autoDictate', true], ['autoDictate', false]])
  assert.equal(toggle.getAttribute('aria-checked'), 'false')
  await React.act(async () => { resolveSave(true) })
  assert.equal(toggle.disabled, false)
})

test('inserting without a detected text field can be turned off and saves without touching other settings', async t => {
  const { writes, render } = activate(t)
  const page = await render('page', 'zh')
  const [auto, compat] = page.querySelectorAll('[role="switch"]')
  assert.equal(compat.getAttribute('aria-label'), '识别不到输入框时仍然上屏')
  assert.equal(compat.getAttribute('aria-checked'), 'true')
  await React.act(async () => { compat.click() })
  assert.deepEqual(writes, [['compatInsert', false]])
  assert.equal(compat.getAttribute('aria-checked'), 'false')
  assert.equal(auto.getAttribute('aria-checked'), 'false')
})

test('toggle and dictation shortcut groups support editing, recording, reset, and mutual exclusion', async t => {
  const recordingCalls = []
  const { writes, render } = activate(t, { recordingCalls })
  const page = await render('page', 'en')

  const toggleGroup = page.querySelector('[data-shortcut-group="toggle"]')
  const dictationGroup = page.querySelector('[data-shortcut-group="dictation"]')
  assert.ok(toggleGroup && dictationGroup)
  const chips = group => [...group.querySelectorAll('[data-shortcut]')].map(el => el.dataset.shortcut)
  assert.deepEqual(chips(toggleGroup), DEFAULT_TOGGLE)
  assert.deepEqual(chips(dictationGroup), DEFAULT_DICTATION)
  const buttonIn = (group, text) => [...group.querySelectorAll('button')].find(b => b.textContent?.includes(text))

  // Add Dictation button is absent on toggle row and hidden on dictation row while Dictation is present.
  assert.ok(!buttonIn(toggleGroup, 'Add Dictation (F5)'))
  assert.ok(!buttonIn(dictationGroup, 'Add Dictation (F5)'))
  const resetToggle = page.querySelector('button[aria-label="Restore default toggle shortcuts"]')
  const resetDictation = page.querySelector('button[aria-label="Restore default dictation shortcuts"]')
  assert.ok(resetToggle && resetToggle.disabled)
  assert.ok(resetDictation && resetDictation.disabled)

  // Remove Dictation from dictation row -> reveals empty state and one-click Add Dictation button.
  await React.act(async () => {
    dictationGroup.querySelector('[data-shortcut="Dictation"] .dsh-di-chip-remove').click()
  })
  assert.deepEqual(writes.at(-1), ['dictationShortcuts', []])
  assert.deepEqual(chips(dictationGroup), [])
  assert.equal(resetDictation.disabled, false)
  assert.ok(dictationGroup.textContent.includes('No dictation shortcuts set'))
  assert.ok(buttonIn(dictationGroup, 'Add Dictation (F5)'))

  // Remove Toggle shortcut -> shows empty state text.
  await React.act(async () => {
    toggleGroup.querySelector('[data-shortcut="Control+Option+Space"] .dsh-di-chip-remove').click()
  })
  assert.deepEqual(writes.at(-1), ['shortcuts', []])
  assert.deepEqual(chips(toggleGroup), [])
  assert.ok(page.textContent.includes('No toggle shortcuts set'))

  // One-click add Dictation on dictation row.
  await React.act(async () => { buttonIn(dictationGroup, 'Add Dictation (F5)').click() })
  assert.deepEqual(writes.at(-1), ['dictationShortcuts', ['Dictation']])
  assert.deepEqual(chips(dictationGroup), ['Dictation'])

  // Start recording on toggle row -> suspends DSH shortcuts; bare KeyA shows modifier hint and stays recording.
  await React.act(async () => { buttonIn(toggleGroup, 'Record shortcut').click() })
  assert.deepEqual(recordingCalls, [true])
  await React.act(async () => {
    dom.window.dispatchEvent(new dom.window.KeyboardEvent('keydown', { code: 'KeyA', key: 'a', bubbles: true, cancelable: true }))
  })
  assert.ok(page.textContent.includes('Include ⌃, ⌥, or ⌘'))

  // Press Alt+Space -> records Option+Space into toggle group and resumes DSH shortcuts.
  await React.act(async () => {
    dom.window.dispatchEvent(new dom.window.KeyboardEvent('keydown', { code: 'Space', key: ' ', altKey: true, bubbles: true, cancelable: true }))
  })
  assert.deepEqual(writes.at(-1), ['shortcuts', ['Option+Space']])
  assert.deepEqual(recordingCalls, [true, false])
  assert.deepEqual(chips(toggleGroup), ['Option+Space'])

  // Cross-row mutual exclusion: record Option+Space into dictation group -> moves it out of toggle group.
  await React.act(async () => { buttonIn(dictationGroup, 'Record shortcut').click() })
  await React.act(async () => {
    dom.window.dispatchEvent(new dom.window.KeyboardEvent('keydown', { code: 'Space', key: ' ', altKey: true, bubbles: true, cancelable: true }))
  })
  assert.deepEqual(writes.slice(-2), [['shortcuts', []], ['dictationShortcuts', ['Dictation', 'Option+Space']]])
  assert.deepEqual(chips(toggleGroup), [])
  assert.deepEqual(chips(dictationGroup), ['Dictation', 'Option+Space'])

  // Start recording on dictation row and press Escape -> cancels cleanly without writing.
  const writeCount = writes.length
  await React.act(async () => { buttonIn(dictationGroup, 'Record shortcut').click() })
  await React.act(async () => {
    dom.window.dispatchEvent(new dom.window.KeyboardEvent('keydown', { code: 'Escape', key: 'Escape', bubbles: true, cancelable: true }))
  })
  assert.equal(writes.length, writeCount)
  assert.deepEqual(recordingCalls, [true, false, true, false, true, false])

  // Reset both rows individually.
  await React.act(async () => { resetToggle.click() })
  await React.act(async () => { resetDictation.click() })
  assert.deepEqual(chips(toggleGroup), DEFAULT_TOGGLE)
  assert.deepEqual(chips(dictationGroup), DEFAULT_DICTATION)

  // Cross-row mutual exclusion from toggle row: add Dictation to toggle via reset after putting it in toggle.
  await React.act(async () => {
    dictationGroup.querySelector('[data-shortcut="Dictation"] .dsh-di-chip-remove').click()
  })
  assert.deepEqual(chips(dictationGroup), [])
  await React.act(async () => { buttonIn(toggleGroup, 'Record shortcut').click() })
  await React.act(async () => {
    dom.window.dispatchEvent(new dom.window.KeyboardEvent('keydown', { code: 'F6', key: 'F6', bubbles: true, cancelable: true }))
  })
  assert.deepEqual(chips(toggleGroup), ['Control+Option+Space', 'F6'])
  await React.act(async () => { resetDictation.click() })
  assert.deepEqual(chips(dictationGroup), ['Dictation'])
  // Put F6 in dictation -> removes F6 from toggle first.
  await React.act(async () => { buttonIn(dictationGroup, 'Record shortcut').click() })
  await React.act(async () => {
    dom.window.dispatchEvent(new dom.window.KeyboardEvent('keydown', { code: 'F6', key: 'F6', bubbles: true, cancelable: true }))
  })
  assert.deepEqual(chips(toggleGroup), ['Control+Option+Space'])
  assert.deepEqual(chips(dictationGroup), ['Dictation', 'F6'])
})

test('failed save restores prior state with error feedback and read-only disables controls', async t => {
  const { writes, render } = activate(t, { set: async () => false })
  const page = await render('page', 'en')
  const toggle = page.querySelector('[role="switch"]')
  assert.equal(toggle.getAttribute('aria-checked'), 'false')
  await React.act(async () => { toggle.click() })
  assert.deepEqual(writes, [['autoDictate', true]])
  assert.equal(toggle.getAttribute('aria-checked'), 'false')
  assert.ok(page.querySelector('[role="alert"], [aria-live="assertive"], [data-tone="error"]')
    || page.textContent.includes('Could not save') || page.textContent.includes('save'))

  const readOnly = activate(t, {
    form: {
      status: 'ready', writable: false,
      value: { shortcuts: [...DEFAULT_TOGGLE], dictationShortcuts: [...DEFAULT_DICTATION], autoDictate: true },
    },
  })
  const roPage = await readOnly.render('page', 'en')
  const roToggle = roPage.querySelector('[role="switch"]')
  assert.equal(roToggle.getAttribute('aria-checked'), 'true')
  assert.equal(roToggle.disabled, true)
  assert.equal(roPage.querySelector('[data-shortcut="Control+Option+Space"] .dsh-di-chip-remove').disabled, true)
  assert.equal(roPage.querySelector('[data-shortcut="Dictation"] .dsh-di-chip-remove').disabled, true)
  for (const btn of [...roPage.querySelectorAll('button')].filter(b => b.textContent?.includes('Record shortcut'))) {
    assert.equal(btn.disabled, true)
  }
  await React.act(async () => { roToggle.click() })
  assert.deepEqual(readOnly.writes, [])
})
