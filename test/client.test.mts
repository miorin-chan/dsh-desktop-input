import assert from 'node:assert/strict'
import { after, beforeEach, test } from 'node:test'
import type { NativeStatus } from '../src/status.ts'
import {
  assertEightLocaleParity,
  createTestConfigForm,
  createTestContext,
  installDomEnvironment,
  loadClientBundle,
} from '@miorin/dsh-plugin-test-kit'

const dom = installDomEnvironment({ fromUrl: import.meta.url })
beforeEach(t => { t.mock.method(globalThis, 'fetch', async () => Response.json({ state: 'web' })) })
after(() => { dom.restore() })

const ID = 'dsh-desktop-input'
const PACKAGE = `@miorin/${ID}`
const SETTINGS = 'plugins.bundle.config'
const DEFAULT_TOGGLE = ['Control+Option+Space']
const DEFAULT_DICTATION = ['Dictation']
const component = { package: '@miorin/dsh-desktop-input-darwin-arm64', version: '1.2.3' }
const ready = {
  ...component, state: 'ready', capabilities: { accessibility: true, microphone: 'granted', shortcuts: 'available' },
} as const satisfies NativeStatus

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
    setLocale: (language: string) => roots.act(async () => { ctx.locale.setLocale(language) }),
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

function statusRow(page: HTMLElement) {
  const row = page.querySelector<HTMLElement>('[role="status"][aria-atomic="true"]')
  assert.ok(row)
  return row
}

test('the settings page alone uses the DSH carrier and distinguishes web, unsupported and starting', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  let value: NativeStatus = { state: 'web' }
  const send = t.mock.fn(async (_path: string, _init: RequestInit) => Response.json(value))
  Object.defineProperty(globalThis, '__DSH_TRANSPORT__', { configurable: true, value: { fetch: send } })
  t.after(() => { Reflect.deleteProperty(globalThis, '__DSH_TRANSPORT__') })
  const { render, act, dispose } = activate(t)
  await render('summary')
  assert.equal(send.mock.callCount(), 0)
  const page = await render('page')
  assert.equal(send.mock.callCount(), 1)
  const [path, init] = send.mock.calls[0].arguments
  assert.equal(path, 'api/desktop-input/status')
  assert.equal(init.method, 'GET')
  assert.equal(init.credentials, 'same-origin')
  assert.equal(init.cache, 'no-store')
  assert.match(statusRow(page).textContent!, /web version.*Apple silicon/)
  value = { state: 'unsupported', platform: 'linux', arch: 'x64' }
  await act(async () => t.mock.timers.tick(3000))
  assert.match(statusRow(page).textContent!, /Unsupported platform \(linux, x64\)/)
  value = { state: 'starting', ...component }
  await act(async () => t.mock.timers.tick(3000))
  assert.match(statusRow(page).textContent!, /Starting the editor/)
  assert.ok(statusRow(page).querySelector('[data-state-dot="ongoing"]'))
  value = ready
  await act(async () => t.mock.timers.tick(1000))
  assert.match(statusRow(page).textContent!, /Ready for typing/)
  await dispose()
  t.mock.timers.tick(30000)
  assert.equal(send.mock.callCount(), 4)
})

test('live capabilities and language change independently of configuration and installation errors', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  let value: NativeStatus = { ...ready, capabilities: { accessibility: false, microphone: 'denied', shortcuts: 'limited' } }
  const send = t.mock.method(globalThis, 'fetch', async () => Response.json(value))
  const { render, act, setLocale, writes } = activate(t)
  const page = await render('page', 'zh')
  assert.match(statusRow(page).textContent!, /已就绪.*辅助功能.*手动复制.*麦克风.*菜单栏/)
  assert.doesNotMatch(statusRow(page).textContent!, /重新安装|组件/)
  assert.ok(statusRow(page).querySelector('[data-state-dot="warning"]'))
  await setLocale('en')
  assert.match(statusRow(page).textContent!, /Ready for typing.*Accessibility.*Microphone.*menu bar/)
  assert.equal(send.mock.callCount(), 1)
  value = { ...ready, capabilities: { accessibility: true, microphone: 'prompt', shortcuts: 'off' } }
  await act(async () => t.mock.timers.tick(3000))
  assert.match(statusRow(page).textContent!, /first record.*No shortcuts set/)
  value = { ...ready, capabilities: { ...ready.capabilities, microphone: 'unavailable' } }
  await act(async () => t.mock.timers.tick(3000))
  assert.match(statusRow(page).textContent!, /microphone is unavailable.*still type/)
  value = ready
  await act(async () => t.mock.timers.tick(3000))
  assert.match(statusRow(page).textContent!, /Accessibility access granted.*Microphone access granted.*All shortcuts/)
  assert.ok(statusRow(page).querySelector('[data-state-dot="done"]'))
  assert.deepEqual(writes, [])
})

test('component and startup failures identify the expected package and offer an appropriate repair', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const failures = [
    ['missing', /missing/], ['mismatch', /doesn’t match/], ['invalid', /Invalid/], ['panel', /Editor files/],
    ['protocol', /incompatible response/], ['launch', /Couldn’t start/], ['timeout', /too long/], ['stopped', /stopped/],
  ] as const
  let value: NativeStatus = ready
  t.mock.method(globalThis, 'fetch', async () => Response.json(value))
  const { render, act } = activate(t)
  const page = await render('page')
  for (const [reason, summary] of failures) {
    value = { ...component, state: 'failed', reason }
    await act(async () => t.mock.timers.tick(3000))
    const row = statusRow(page)
    assert.ok(row.querySelector('[data-state-dot="error"]'))
    assert.match(row.textContent!, summary)
    assert.ok(row.textContent?.includes(`${component.package}@${component.version}`))
    assert.match(row.textContent!, ['launch', 'timeout', 'stopped'].includes(reason) ? /re-enable/ : /Reinstall/)
    assert.doesNotMatch(row.textContent!, /Ready for typing|Accessibility|Microphone/)
  }
})

test('HTTP, malformed and network errors replace stale readiness without exposing diagnostics', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  let reply = async () => Response.json(ready)
  t.mock.method(globalThis, 'fetch', () => reply())
  const { render, act } = activate(t)
  const page = await render('page')
  for (const error of [
    async () => new Response('private details', { status: 403 }),
    async () => Response.json({ ...ready, capabilities: { ...ready.capabilities, accessibility: 'private details' } }),
    async () => { throw new Error('private details') },
  ]) {
    reply = error
    await act(async () => t.mock.timers.tick(3000))
    assert.match(statusRow(page).textContent!, /status unavailable.*retry/)
    assert.doesNotMatch(statusRow(page).textContent!, /Ready for typing|private details|Reinstall/)
    reply = async () => Response.json(ready)
    await act(async () => t.mock.timers.tick(3000))
    assert.match(statusRow(page).textContent!, /Ready for typing/)
  }
})

test('polling pauses while hidden and ignores timed-out or disposed requests', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const pending = Promise.withResolvers<Response>()
  let reply = () => pending.promise
  const send = t.mock.method(globalThis, 'fetch', () => reply())
  const { render, act, dispose } = activate(t)
  const tick = (ms: number) => act(async () => t.mock.timers.tick(ms))
  const hide = (hidden: boolean) => act(async () => {
    Object.defineProperty(dom.document, 'hidden', { configurable: true, value: hidden })
    dom.document.dispatchEvent(new dom.window.Event('visibilitychange'))
  })
  t.after(() => { Reflect.deleteProperty(dom.document, 'hidden') })
  const page = await render('page')
  assert.match(statusRow(page).textContent!, /Checking editor status/)
  const signal = send.mock.calls.at(-1)!.arguments[1]!.signal!
  await tick(4999)
  assert.equal(send.mock.callCount(), 1)
  assert.equal(signal.aborted, false)
  await tick(1)
  assert.equal(signal.aborted, true)
  assert.match(statusRow(page).textContent!, /status unavailable/)
  reply = async () => Response.json(ready)
  await tick(3000)
  await act(async () => { pending.resolve(Response.json({ state: 'web' })) })
  assert.match(statusRow(page).textContent!, /Ready for typing/)
  reply = () => new Promise(() => {})
  await hide(true)
  await tick(30000)
  assert.equal(send.mock.callCount(), 2)
  await hide(false)
  assert.match(statusRow(page).textContent!, /Checking editor status/)
  await tick(3000)
  assert.equal(send.mock.callCount(), 3)
  const last = send.mock.calls.at(-1)!.arguments[1]!.signal!
  await dispose()
  assert.equal(last.aborted, true)
  dom.document.dispatchEvent(new dom.window.Event('visibilitychange'))
  t.mock.timers.tick(30000)
  assert.equal(send.mock.callCount(), 3)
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
