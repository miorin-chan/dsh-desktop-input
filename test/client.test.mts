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

assert.equal(registration.id, PACKAGE)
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

function activate(t, { form: initial = { status: 'ready', writable: true, value: { autoDictate: true } }, set } = {}) {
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
        form.publish({ ...form.getSnapshot(), value: { [field]: value } })
        return true
      }
  plugin.apply({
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
        if (ok) form.publish({ ...form.getSnapshot(), value: { autoDictate: value } })
        resolve(ok)
      }
    }),
  })
  const summary = await render('summary')
  assert.equal(summary.innerHTML, '')

  const page = await render('page', 'zh')
  const toggle = page.querySelector('[role="switch"]')
  assert.ok(toggle)
  assert.equal(toggle.getAttribute('aria-checked'), 'true')
  assert.equal(toggle.disabled, false)

  await React.act(async () => { toggle.click() })
  assert.deepEqual(writes, [['autoDictate', false]])
  assert.equal(toggle.getAttribute('aria-checked'), 'false')
  assert.equal(toggle.disabled, true)
  await React.act(async () => { resolveSave(true) })
  assert.equal(toggle.getAttribute('aria-checked'), 'false')
  assert.equal(toggle.disabled, false)

  // Clicking the title text toggles the switch back on.
  const title = [...page.querySelectorAll('*')].find(el => el.children.length === 0 && el.textContent === '打开时默认语音输入')
  assert.ok(title)
  await React.act(async () => { title.click() })
  assert.deepEqual(writes, [['autoDictate', false], ['autoDictate', true]])
  assert.equal(toggle.getAttribute('aria-checked'), 'true')
  await React.act(async () => { resolveSave(true) })
  assert.equal(toggle.disabled, false)
})

test('failed save restores prior state with error feedback and read-only disables the switch', async t => {
  const { writes, render } = activate(t, { set: async () => false })
  const page = await render('page', 'en')
  const toggle = page.querySelector('[role="switch"]')
  assert.equal(toggle.getAttribute('aria-checked'), 'true')
  await React.act(async () => { toggle.click() })
  assert.deepEqual(writes, [['autoDictate', false]])
  assert.equal(toggle.getAttribute('aria-checked'), 'true')
  assert.ok(page.textContent.trim().length > 0)
  assert.ok(page.querySelector('[role="alert"], [aria-live="assertive"], [data-tone="error"]')
    || page.textContent.includes('Could not save') || page.textContent.includes('save'))

  const readOnly = activate(t, { form: { status: 'ready', writable: false, value: { autoDictate: false } } })
  const roPage = await readOnly.render('page', 'en')
  const roToggle = roPage.querySelector('[role="switch"]')
  assert.equal(roToggle.getAttribute('aria-checked'), 'false')
  assert.equal(roToggle.disabled, true)
  await React.act(async () => { roToggle.click() })
  assert.deepEqual(readOnly.writes, [])
})
