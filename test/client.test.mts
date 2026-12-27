import assert from 'node:assert/strict'
import { after, beforeEach, test } from 'node:test'
import manifest from '../package.json' with { type: 'json' }
import type { NativeStatus } from '../src/status.ts'
import {
  assertEightLocaleParity,
  createTestConfigForm,
  createTestContext,
  installDomEnvironment,
  loadClientBundle,
} from '@miorin/dsh-plugin-test-kit'

const dom = installDomEnvironment({ fromUrl: import.meta.url })
beforeEach(t => { t.mock.method(globalThis, 'fetch', async () => Response.json(ready)) })
after(() => { dom.restore() })

const ID = 'dsh-desktop-input'
const PACKAGE = `@miorin/${ID}`
const SETTINGS = 'plugins.bundle.config'
const DEFAULT_TOGGLE = ['Control+Option+Space']
const DEFAULT_DICTATION = ['Dictation']
const component = { package: '@miorin/dsh-desktop-input-darwin-arm64', version: '1.2.3', platform: 'darwin' } as const
const windows = { package: '@miorin/dsh-desktop-input-win32-x64', version: '1.2.3', platform: 'win32' } as const
const linux = { package: '@miorin/dsh-desktop-input-linux', version: '1.2.3', platform: 'linux' } as const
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
    form,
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

test('the package disclosure links exact pins and marks only the confirmed desktop component', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const desktop = { ...windows, version: manifest.optionalDependencies[windows.package] }
  // A web response with stale desktop metadata must not claim a local component.
  let value: NativeStatus = { ...desktop, state: 'web' }
  const send = t.mock.method(globalThis, 'fetch', async () => Response.json(value))
  const { render, act, setLocale, writes } = activate(t)
  assert.ok(!(await render('summary')).querySelector('details'))
  const page = await render('page', 'zh')
  const list = page.querySelector('details')
  const summary = list?.querySelector('summary')
  assert.ok(list && summary)
  assert.equal(list.open, false)
  assert.match(summary.textContent!, /npm 包与平台/)
  await act(async () => summary.click())
  assert.ok(list.open)
  assert.match(list.textContent!, /只需在 DSH 中安装主包/)
  assert.doesNotMatch(list.textContent!, /本机需要|正在使用/)
  const pins = { [PACKAGE]: manifest.version, ...manifest.optionalDependencies }
  const links = [...list.querySelectorAll('a')]
  assert.deepEqual(links.map(a => a.textContent), Object.entries(pins).map(([pkg, pin]) => `${pkg}@${pin}`))
  assert.deepEqual(links.map(a => a.href), Object.entries(pins).map(([pkg, pin]) => `https://www.npmjs.com/package/${pkg}/v/${pin}`))
  assert.ok(links.every(a => a.target === '_blank' && a.relList.contains('noreferrer')))
  assert.match(list.textContent!, /macOS · arm64.*Windows · x64.*Linux · x64 \/ arm64/)
  assert.equal(send.mock.callCount(), 1)
  const refresh = (next: NativeStatus) => act(async () => { value = next; t.mock.timers.tick(3000) })
  await refresh({ ...desktop, state: 'failed', reason: 'missing' })
  assert.match(list.textContent!, /Windows · x64 · 本机需要/)
  assert.doesNotMatch(list.textContent!, /正在使用/)
  await refresh({ ...ready, ...desktop })
  assert.equal(list.textContent!.match(/正在使用/g)?.length, 1)
  assert.match(list.textContent!, /Windows · x64 · 正在使用/)
  await setLocale('en')
  assert.ok(list.open)
  assert.match(list.textContent!, /Windows · x64 · In use/)
  await refresh({ ...ready, ...windows, version: '0.0.0' })
  assert.doesNotMatch(list.textContent!, /In use|Required on this desktop/)
  assert.deepEqual(writes, [])
})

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
  assert.ok(!page.querySelector('button'))
  value = { state: 'unsupported', platform: 'linux', arch: 'ia32' }
  await act(async () => t.mock.timers.tick(3000))
  assert.match(statusRow(page).textContent!, /Unsupported platform \(linux, ia32\)/)
  assert.ok(!page.querySelector('button'))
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

test('Windows uses host key names, retains recording through a status refresh and restores the PC default', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  let value: NativeStatus = { ...ready, ...windows }
  t.mock.method(globalThis, 'fetch', async () => Response.json(value))
  const recordingCalls: boolean[] = []
  const { render, act, writes } = activate(t, { recordingCalls })
  const page = await render('page')
  assert.match(statusRow(page).textContent!, /Windows.*system tray/)
  assert.equal(page.querySelectorAll('[role="switch"]').length, 1)
  assert.doesNotMatch(page.textContent!, /Apple|F5|menu bar|Accessibility|⌃|⌥|⌘/)
  assert.ok(page.querySelector('button[aria-label="Remove shortcut: Ctrl+Alt+Space"]'))
  const reset = page.querySelector<HTMLButtonElement>('button[aria-label="Restore default dictation shortcuts"]')
  assert.ok(reset && !reset.disabled)
  await act(async () => reset.click())
  assert.deepEqual(writes, [['dictationShortcuts', ['Control+Option+D']]])
  assert.equal(reset.disabled, true)
  const record = page.querySelector<HTMLButtonElement>('[data-shortcut-group="dictation"] button[aria-pressed]')
  assert.ok(record)
  await act(async () => record.click())
  const press = (code: string, key: string, metaKey = false) => act(async () => {
    dom.window.dispatchEvent(new dom.window.KeyboardEvent('keydown', { code, key, metaKey, bubbles: true, cancelable: true }))
  })
  await press('KeyA', 'a')
  assert.match(page.textContent!, /Include Ctrl, Alt, or Win/)
  value = { ...ready, ...windows, capabilities: { accessibility: false, microphone: 'denied', shortcuts: 'limited' } }
  await act(async () => t.mock.timers.tick(3000))
  assert.match(statusRow(page).textContent!, /Copy the draft.*Microphone access denied.*other keys/)
  assert.deepEqual(recordingCalls, [true])
  await press('KeyY', 'z', true)
  assert.deepEqual(writes.at(-1), ['dictationShortcuts', ['Control+Option+D', 'Command+Z']])
  assert.deepEqual(recordingCalls, [true, false])
  assert.ok(page.querySelector('button[aria-label="Remove shortcut: Win+Z"]'))
})

test('Linux exposes only the shortcuts reported by the session and preserves settings across a switch', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const x11 = { ...ready, ...linux, capabilities: { ...ready.capabilities, session: 'x11' } } as const
  let value: NativeStatus = x11
  t.mock.method(globalThis, 'fetch', async () => Response.json(value))
  const recordingCalls: boolean[] = []
  const { render, act, writes } = activate(t, {
    recordingCalls,
    form: { status: 'ready', writable: true, value: { shortcuts: ['Command+Space'], dictationShortcuts: ['F5'], autoDictate: true } },
  })
  const page = await render('page', 'zh')
  const refresh = (next: NativeStatus) => act(async () => { value = next; t.mock.timers.tick(3000) })
  assert.match(statusRow(page).textContent!, /Linux · X11.*AT-SPI.*键盘按钮/)
  assert.ok(page.querySelector('button[aria-label="移除快捷键: Super+Space"]'))
  assert.ok(page.querySelector('[data-shortcut="F5"]'))
  assert.doesNotMatch(page.textContent!, /苹果|听写键|识别不到输入框|菜单栏/)
  const record = page.querySelector<HTMLButtonElement>('[data-shortcut-group="toggle"] button[aria-pressed]')
  assert.ok(record)
  await act(async () => record.click())
  await refresh({ ...x11, capabilities: { ...x11.capabilities, shortcuts: 'unsupported' } })
  assert.match(statusRow(page).textContent!, /X11.*libxcb/)
  assert.ok(!page.querySelector('[data-shortcut-group]'))
  assert.deepEqual(recordingCalls, [true, false])
  await refresh({ ...x11, capabilities: { session: 'wayland', accessibility: false, microphone: 'unavailable', shortcuts: 'unsupported' } })
  assert.match(statusRow(page).textContent!, /Wayland.*AT-SPI 2.*手动复制.*GStreamer.*全局快捷键.*键盘按钮/)
  assert.doesNotMatch(page.textContent!, /libxcb|唤起快捷键|录音快捷键/)
  assert.ok(!page.querySelector('[data-shortcut-group]'))
  assert.equal(page.querySelector('[role="switch"]')?.getAttribute('aria-checked'), 'true')
  await refresh(x11)
  assert.equal(page.querySelectorAll('[data-shortcut-group]').length, 2)
  assert.deepEqual(writes, [])
})

test('missing desktop prerequisites offer targeted recovery without a plugin reinstall', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  let value: NativeStatus = ready
  t.mock.method(globalThis, 'fetch', async () => Response.json(value))
  const { render, act } = activate(t)
  const page = await render('page')
  for (const [target, reason, repair] of [
    [windows, 'webview2', /WebView2 Runtime 123.*Install or repair/],
    [windows, 'display', /graphical desktop.*Windows Explorer/],
    [linux, 'python', /Python 3\.9.*\/usr\/bin\/python3.*Install or repair/],
    [linux, 'gtk', /PyGObject.*GTK 3.*Install or repair/],
    [linux, 'webkitgtk', /WebKitGTK 4\.1.*2\.46.*Install or repair/],
    [linux, 'display', /graphical desktop.*X11 or Wayland/],
  ] as const) {
    value = { ...target, state: 'failed', reason }
    await act(async () => t.mock.timers.tick(3000))
    const row = statusRow(page)
    assert.match(row.textContent!, repair)
    assert.doesNotMatch(row.textContent!, /Reinstall|Mac/)
    assert.ok(row.textContent?.includes(`${target.package}@${target.version}`))
  }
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

test('a captured shortcut can move by button in one revision, or stay assigned on refusal', async t => {
  const { form, render, act } = activate(t)
  const page = await render('page', 'zh')
  const toggles = '[data-shortcut-group="toggle"]'
  const dictation = '[data-shortcut-group="dictation"]'
  const move = () => page.querySelector<HTMLButtonElement>(`${dictation} [aria-label="将 听写键 (F5) 改为唤起快捷键"]`)
  const previous = form.getSnapshot()
  const transaction = {
    kind: 'mutate', expectedRevision: previous.revision,
    ops: [
      { op: 'set', path: ['shortcuts'], value: ['Control+Option+Space', 'Dictation'] },
      { op: 'set', path: ['dictationShortcuts'], value: [] },
    ],
  }
  form.setRejectWrites(true)
  await act(async () => move()?.click())
  assert.deepEqual(form.writes, [transaction])
  assert.equal(form.getSnapshot(), previous)
  assert.ok(page.querySelector('[role="alert"]'))
  assert.ok(page.querySelector(`${dictation} [data-shortcut="Dictation"]`))
  assert.ok(!page.querySelector(`${toggles} [data-shortcut="Dictation"]`))

  form.setRejectWrites(false)
  await act(async () => move()?.click())
  assert.deepEqual(form.writes, [transaction, transaction])
  assert.equal(form.getSnapshot().revision, previous.revision! + 1)
  assert.ok(!page.querySelector('[role="alert"]'))
  assert.ok(!page.querySelector(`${dictation} [data-shortcut="Dictation"]`))
  assert.ok(page.querySelector(`${toggles} [data-shortcut="Dictation"]`))
  await act(async () => {
    page.querySelector<HTMLButtonElement>(`${toggles} [aria-label="将 听写键 (F5) 改为录音快捷键"]`)?.click()
  })
  assert.deepEqual(form.getSnapshot().value, previous.value)
  assert.equal(form.getSnapshot().revision, previous.revision! + 2)

  await act(async () => {
    form.replaceValue({ ...previous.value!, shortcuts: Array.from({ length: 16 }, (_, i) => `F${i + 1}`) })
  })
  assert.equal(move()?.disabled, true)
})

test('toggle and dictation shortcut groups support editing, recording, reset, and mutual exclusion', async t => {
  const recordingCalls: boolean[] = []
  const { form, writes, render, act } = activate(t, { recordingCalls })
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
  assert.match(page.textContent!, /move an existing shortcut/)
  const expectedRevision = form.getSnapshot().revision
  await act(async () => {
    dom.window.dispatchEvent(new dom.window.KeyboardEvent('keydown', { code: 'Space', key: ' ', altKey: true, bubbles: true, cancelable: true }))
  })
  assert.deepEqual(form.writes.at(-1), { kind: 'mutate', expectedRevision, ops: [
    { op: 'set', path: ['shortcuts'], value: [] },
    { op: 'set', path: ['dictationShortcuts'], value: ['Dictation', 'Option+Space'] },
  ] })
  assert.deepEqual(chips(toggleGroup), [])
  assert.deepEqual(chips(dictationGroup), ['Dictation', 'Option+Space'])

  const writeCount = form.writes.length
  await act(async () => { buttonIn(dictationGroup, 'Record shortcut')?.click() })
  await act(async () => {
    dom.window.dispatchEvent(new dom.window.KeyboardEvent('keydown', { code: 'Escape', key: 'Escape', bubbles: true, cancelable: true }))
  })
  assert.equal(form.writes.length, writeCount)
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
