import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import {
  assertEightLocaleParity,
  createTestConfigForm,
  createTestContext,
  installDomEnvironment,
  loadClientBundle,
} from '@miorin/dsh-plugin-test-kit'

const dom = installDomEnvironment({ fromUrl: import.meta.url })
after(() => { dom.restore() })

const ID = 'dsh-desktop-input'
const PACKAGE = `@miorin/${ID}`
const SETTINGS = 'plugins.bundle.config'
const DEFAULT_TOGGLE = ['Control+Option+Space']
const DEFAULT_DICTATION = ['Dictation']

const bundle = loadClientBundle(new URL('../client.js', import.meta.url), { expectedId: PACKAGE })
const plugin = bundle.plugin

interface DesktopInputConfig {
  readonly shortcuts: string[]
  readonly dictationShortcuts: string[]
  readonly autoDictate: boolean
  readonly compatInsert?: boolean
}

function activate(t: test.TestContext, {
  form: initial = {
    status: 'ready' as const,
    writable: true,
    value: {
      shortcuts: [...DEFAULT_TOGGLE],
      dictationShortcuts: [...DEFAULT_DICTATION],
      autoDictate: false,
      compatInsert: true,
    } as DesktopInputConfig,
  },
  set,
  recordingCalls,
}: {
  form?: { status: 'loading' | 'ready' | 'unavailable'; writable: boolean; value: DesktopInputConfig | undefined }
  set?: (field: string, value: unknown, form: ReturnType<typeof createTestConfigForm<DesktopInputConfig>>) => boolean | Promise<boolean>
  recordingCalls?: boolean[]
} = {}) {
  const form = createTestConfigForm<DesktopInputConfig>(initial.value, {
    status: initial.status,
    writable: initial.writable,
    onSet: set,
  })
  const ctx = createTestContext({ fiberId: ID })
  ctx.configForms.register(ID, form)
  if (recordingCalls) {
    ctx.setService('shortcuts', { recording: async (active: boolean) => { recordingCalls.push(active) } })
  }
  plugin.apply(ctx)

  const roots = bundle.createRootManager()
  const render = async (view: 'summary' | 'page', language = 'en') => {
    const entry = ctx.slots.require(SETTINGS)
    assert.equal(entry.options.key, PACKAGE)
    assert.equal(entry.options.locale, ID)
    await roots.act(async () => { ctx.locale.setLocale(language) })
    const mounted = await roots.mountSlotAsync(entry, {
      locale: ctx.locale,
      ownerProps: { view },
    })
    return mounted.container
  }

  let disposed = false
  const dispose = async () => {
    if (disposed) return
    disposed = true
    await roots.unmountAllAsync()
    ctx.disposeSync()
    ctx.assertClean([form])
  }
  t.after(dispose)

  return {
    slots: ctx.slots,
    writes: form.setCalls,
    getLabels: () => ctx.locale.getNamespace(ID),
    render,
    act: roots.act,
    dispose,
  }
}

test('declares required Client services and registers all eight complete locales', async t => {
  assert.deepEqual(plugin.inject, ['slots', 'locale', 'configForms'])
  const { slots, getLabels, dispose } = activate(t)
  const labels = getLabels()
  assert.ok(labels)
  assertEightLocaleParity(labels)
  assert.equal(slots.size, 1)
  await dispose()
  assert.equal(slots.size, 0)
  assert.equal(getLabels(), undefined)
})

test('summary view renders nothing and page view toggles optimistically via switch and title', async t => {
  let resolveSave!: (ok: boolean) => void
  const { writes, render, act } = activate(t, {
    set: (_field, value, form) => new Promise<boolean>(resolve => {
      resolveSave = ok => {
        if (ok) {
          const prev = form.getSnapshot().value!
          form.replaceValue({ ...prev, autoDictate: value as boolean })
        }
        resolve(ok)
      }
    }),
  })
  const summary = await render('summary')
  assert.equal(summary.innerHTML, '')

  const page = await render('page', 'zh')
  const toggle = page.querySelector<HTMLButtonElement>('[role="switch"]')
  assert.ok(toggle)
  assert.equal(toggle.getAttribute('aria-checked'), 'false')
  assert.equal(toggle.disabled, false)

  await act(async () => { toggle.click() })
  assert.deepEqual(writes, [['autoDictate', true]])
  assert.equal(toggle.getAttribute('aria-checked'), 'true')
  assert.equal(toggle.disabled, true)
  await act(async () => { resolveSave(true) })
  assert.equal(toggle.getAttribute('aria-checked'), 'true')
  assert.equal(toggle.disabled, false)

  const title = [...page.querySelectorAll<HTMLElement>('*')].find(el => el.children.length === 0 && el.textContent === '打开时默认语音输入')
  assert.ok(title)
  await act(async () => { title.click() })
  assert.deepEqual(writes, [['autoDictate', true], ['autoDictate', false]])
  assert.equal(toggle.getAttribute('aria-checked'), 'false')
  await act(async () => { resolveSave(true) })
  assert.equal(toggle.disabled, false)
})

test('inserting without a detected text field can be turned off and saves without touching other settings', async t => {
  const { writes, render, act } = activate(t)
  const page = await render('page', 'zh')
  const [auto, compat] = page.querySelectorAll<HTMLButtonElement>('[role="switch"]')
  assert.equal(compat.getAttribute('aria-label'), '识别不到输入框时仍然上屏')
  assert.equal(compat.getAttribute('aria-checked'), 'true')
  await act(async () => { compat.click() })
  assert.deepEqual(writes, [['compatInsert', false]])
  assert.equal(compat.getAttribute('aria-checked'), 'false')
  assert.equal(auto.getAttribute('aria-checked'), 'false')
})

test('toggle and dictation shortcut groups support editing, recording, reset, and mutual exclusion', async t => {
  const recordingCalls: boolean[] = []
  const { writes, render, act } = activate(t, { recordingCalls })
  const page = await render('page', 'en')

  const toggleGroup = page.querySelector<HTMLElement>('[data-shortcut-group="toggle"]')
  const dictationGroup = page.querySelector<HTMLElement>('[data-shortcut-group="dictation"]')
  assert.ok(toggleGroup && dictationGroup)
  const chips = (group: HTMLElement) => [...group.querySelectorAll<HTMLElement>('[data-shortcut]')].map(el => el.dataset.shortcut)
  assert.deepEqual(chips(toggleGroup), DEFAULT_TOGGLE)
  assert.deepEqual(chips(dictationGroup), DEFAULT_DICTATION)
  const buttonIn = (group: HTMLElement, text: string) => [...group.querySelectorAll('button')].find(b => b.textContent?.includes(text))

  assert.ok(!buttonIn(toggleGroup, 'Add Dictation (F5)'))
  assert.ok(!buttonIn(dictationGroup, 'Add Dictation (F5)'))
  const resetToggle = page.querySelector<HTMLButtonElement>('button[aria-label="Restore default toggle shortcuts"]')
  const resetDictation = page.querySelector<HTMLButtonElement>('button[aria-label="Restore default dictation shortcuts"]')
  assert.ok(resetToggle && resetToggle.disabled)
  assert.ok(resetDictation && resetDictation.disabled)

  await act(async () => {
    dictationGroup.querySelector<HTMLButtonElement>('[data-shortcut="Dictation"] .dsh-di-chip-remove')?.click()
  })
  assert.deepEqual(writes.at(-1), ['dictationShortcuts', []])
  assert.deepEqual(chips(dictationGroup), [])
  assert.equal(resetDictation.disabled, false)
  assert.ok(dictationGroup.textContent?.includes('No dictation shortcuts set'))
  assert.ok(buttonIn(dictationGroup, 'Add Dictation (F5)'))

  await act(async () => {
    toggleGroup.querySelector<HTMLButtonElement>('[data-shortcut="Control+Option+Space"] .dsh-di-chip-remove')?.click()
  })
  assert.deepEqual(writes.at(-1), ['shortcuts', []])
  assert.deepEqual(chips(toggleGroup), [])
  assert.ok(page.textContent?.includes('No toggle shortcuts set'))

  await act(async () => { buttonIn(dictationGroup, 'Add Dictation (F5)')?.click() })
  assert.deepEqual(writes.at(-1), ['dictationShortcuts', ['Dictation']])
  assert.deepEqual(chips(dictationGroup), ['Dictation'])

  await act(async () => { buttonIn(toggleGroup, 'Record shortcut')?.click() })
  assert.deepEqual(recordingCalls, [true])
  await act(async () => {
    dom.window.dispatchEvent(new dom.window.KeyboardEvent('keydown', { code: 'KeyA', key: 'a', bubbles: true, cancelable: true }))
  })
  assert.ok(page.textContent?.includes('Include ⌃, ⌥, or ⌘'))

  await act(async () => {
    dom.window.dispatchEvent(new dom.window.KeyboardEvent('keydown', { code: 'Space', key: ' ', altKey: true, bubbles: true, cancelable: true }))
  })
  assert.deepEqual(writes.at(-1), ['shortcuts', ['Option+Space']])
  assert.deepEqual(recordingCalls, [true, false])
  assert.deepEqual(chips(toggleGroup), ['Option+Space'])

  await act(async () => { buttonIn(dictationGroup, 'Record shortcut')?.click() })
  await act(async () => {
    dom.window.dispatchEvent(new dom.window.KeyboardEvent('keydown', { code: 'Space', key: ' ', altKey: true, bubbles: true, cancelable: true }))
  })
  assert.deepEqual(writes.slice(-2), [['shortcuts', []], ['dictationShortcuts', ['Dictation', 'Option+Space']]])
  assert.deepEqual(chips(toggleGroup), [])
  assert.deepEqual(chips(dictationGroup), ['Dictation', 'Option+Space'])

  const writeCount = writes.length
  await act(async () => { buttonIn(dictationGroup, 'Record shortcut')?.click() })
  await act(async () => {
    dom.window.dispatchEvent(new dom.window.KeyboardEvent('keydown', { code: 'Escape', key: 'Escape', bubbles: true, cancelable: true }))
  })
  assert.equal(writes.length, writeCount)
  assert.deepEqual(recordingCalls, [true, false, true, false, true, false])

  await act(async () => { resetToggle.click() })
  await act(async () => { resetDictation.click() })
  assert.deepEqual(chips(toggleGroup), DEFAULT_TOGGLE)
  assert.deepEqual(chips(dictationGroup), DEFAULT_DICTATION)

  await act(async () => {
    dictationGroup.querySelector<HTMLButtonElement>('[data-shortcut="Dictation"] .dsh-di-chip-remove')?.click()
  })
  assert.deepEqual(chips(dictationGroup), [])
  await act(async () => { buttonIn(toggleGroup, 'Record shortcut')?.click() })
  await act(async () => {
    dom.window.dispatchEvent(new dom.window.KeyboardEvent('keydown', { code: 'F6', key: 'F6', bubbles: true, cancelable: true }))
  })
  assert.deepEqual(chips(toggleGroup), ['Control+Option+Space', 'F6'])
  await act(async () => { resetDictation.click() })
  assert.deepEqual(chips(dictationGroup), ['Dictation'])
  await act(async () => { buttonIn(dictationGroup, 'Record shortcut')?.click() })
  await act(async () => {
    dom.window.dispatchEvent(new dom.window.KeyboardEvent('keydown', { code: 'F6', key: 'F6', bubbles: true, cancelable: true }))
  })
  assert.deepEqual(chips(toggleGroup), ['Control+Option+Space'])
  assert.deepEqual(chips(dictationGroup), ['Dictation', 'F6'])
})

test('failed save restores prior state with error feedback and read-only disables controls', async t => {
  const { writes, render, act } = activate(t, { set: async () => false })
  const page = await render('page', 'en')
  const toggle = page.querySelector<HTMLButtonElement>('[role="switch"]')
  assert.ok(toggle)
  assert.equal(toggle.getAttribute('aria-checked'), 'false')
  await act(async () => { toggle.click() })
  assert.deepEqual(writes, [['autoDictate', true]])
  assert.equal(toggle.getAttribute('aria-checked'), 'false')
  assert.ok(page.querySelector('[role="alert"], [aria-live="assertive"], [data-tone="error"]')
    || page.textContent?.includes('Could not save') || page.textContent?.includes('save'))

  const readOnly = activate(t, {
    form: {
      status: 'ready',
      writable: false,
      value: { shortcuts: [...DEFAULT_TOGGLE], dictationShortcuts: [...DEFAULT_DICTATION], autoDictate: true },
    },
  })
  const roPage = await readOnly.render('page', 'en')
  const roToggle = roPage.querySelector<HTMLButtonElement>('[role="switch"]')
  assert.ok(roToggle)
  assert.equal(roToggle.getAttribute('aria-checked'), 'true')
  assert.equal(roToggle.disabled, true)
  assert.equal(roPage.querySelector<HTMLButtonElement>('[data-shortcut="Control+Option+Space"] .dsh-di-chip-remove')?.disabled, true)
  assert.equal(roPage.querySelector<HTMLButtonElement>('[data-shortcut="Dictation"] .dsh-di-chip-remove')?.disabled, true)
  for (const btn of [...roPage.querySelectorAll('button')].filter(b => b.textContent?.includes('Record shortcut'))) {
    assert.equal(btn.disabled, true)
  }
  await readOnly.act(async () => { roToggle.click() })
  assert.deepEqual(readOnly.writes, [])
})
