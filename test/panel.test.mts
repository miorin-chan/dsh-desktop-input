import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { pathToFileURL } from 'node:url'
import { Context } from '@deepseek-ai/cordis'
import { encodeWave } from '@miorin/dsh-voice-dictation'
import { JSDOM, VirtualConsole } from 'jsdom'
import { createServices } from '../src/host/services.ts'
import { connectPanel } from '../src/panel/transport.ts'

test('WebView2 dispatches events separately from out-of-order replies and ignores consumed IDs', async () => {
  const requests = []
  const signals = []
  let receive
  const view = {
    chrome: { webview: {
      postMessage(message) { requests.push(message) },
      addEventListener(type, listener) { assert.equal(type, 'message'); receive = listener },
    } },
    desktopInput: { signal(...args) { signals.push(args) } },
  }
  const { mac, native } = connectPanel(view)
  assert.equal(mac, false)
  const first = native('insert', { text: '甲🙂', generation: 7 })
  const second = native('title', { title: '编辑' })
  assert.deepEqual(requests, [{ id: 1, method: 'insert', params: { text: '甲🙂', generation: 7 } },
    { id: 2, method: 'title', params: { title: '编辑' } }])
  receive({ data: { id: 2, value: true } })
  receive({ data: { event: 'binding', value: { generation: 0, problem: 'uncertain' } } })
  receive({ data: { id: 1, value: null } })
  receive({ data: { id: 1, value: 'inserted' } })
  assert.deepEqual(await Promise.all([first, second]), [null, true])
  assert.deepEqual(signals, [['binding', { generation: 0, problem: 'uncertain' }]])
  const denied = native('start')
  receive({ data: { id: 3, error: 'permission' } })
  await assert.rejects(denied, { message: 'permission' })
})

test('WebKitGTK receives JSON strings, cancellation never resends the passage or accepts late results', async () => {
  const requests = []
  const { mac, native, reply } = connectPanel({ inputBackend: 'webkitgtk', webkit: { messageHandlers: {
    input: { postMessage(line) { requests.push(JSON.parse(line)) } },
  } } })
  assert.equal(mac, false)
  const controller = new AbortController()
  const passage = native('polish', { text: '选择' }, controller.signal)
  controller.abort()
  reply(1, 'late')
  await assert.rejects(passage, { message: 'cancelled' })
  await assert.rejects(native('plan', {}, controller.signal), { name: 'AbortError' })
  const next = native('plan')
  reply(2, { revision: 1 })
  assert.deepEqual(await next, { revision: 1 })
  assert.deepEqual(requests, [{ id: 1, method: 'polish', params: { text: '选择' } },
    { id: 1, method: 'cancel', params: {} }, { id: 2, method: 'plan', params: {} }])
})

async function panel(t, answer) {
  const errors = []
  const virtualConsole = new VirtualConsole().on('jsdomError', error => {
    // jsdom's CSS parser lacks container queries used by the editor.
    if (error.type !== 'css parsing') errors.push(error.message)
  })
  const { window } = new JSDOM('<!doctype html><body></body>', { runScripts: 'outside-only', pretendToBeVisual: true, virtualConsole })
  t.after(() => { window.close(); assert.deepEqual(errors, []) })
  let receive
  const requests = []
  window.ResizeObserver = class { observe() {} disconnect() {} }
  window.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} })
  window.inputLocale = 'en'
  window.document.execCommand = () => false
  window.chrome = { webview: {
    addEventListener(_, listen) { receive = data => listen({ data }) },
    postMessage(request) {
      requests.push(request)
      const reply = answer(request) ?? { value: ['glossary', 'glossaryVersion'].includes(request.method) ? null : true }
      void Promise.resolve(reply).then(result => receive({ id: request.id, ...result }))
    },
  } }
  window.eval(await readFile(new URL('../bin/panel.js', import.meta.url), 'utf8'))
  await t.waitFor(() => assert.ok(requests.some(r => r.method === 'ready')))
  const q = selector => window.document.querySelector(selector)
  const signal = (event, value) => receive({ event, value })
  const bind = value => signal('binding', { name: 'Test', compatible: false, generation: 1, problem: '', ...value })
  const edit = text => {
    q('textarea').value = text
    q('textarea').dispatchEvent(new window.Event('input', { bubbles: true }))
  }
  const key = (node, key, type = 'keydown', options = {}) => node.dispatchEvent(new window.KeyboardEvent(type, {
    key, bubbles: true, cancelable: true, ...options,
  }))
  return { q, bind, edit, signal, requests, key, window }
}

const trigger = '[data-action=glossary]'
const apply = '[data-action=glossary-apply]'
const term = '[data-glossary] .tm-terms-text button[data-term-start]'
const ignore = '[data-action=glossary-ignore]'
const glossary = { version: 'one', baseEnabled: true, rules: [
  { from: '米奥林', to: 'Miorin', source: 'global' },
  { from: '五亿全书', to: '5e全书', source: 'global' },
  { from: 'A P I 设计', to: '接口设计', source: 'global' },
  { from: 'github', to: 'GitHub', source: 'base' },
  { from: 'jujutsu', to: 'Jujutsu', source: 'base' },
] }

function terms(method, snapshot = glossary) {
  if (method === 'glossary') return { value: snapshot }
  if (method === 'glossaryVersion') return { value: snapshot?.version ?? null }
}

test('opening by mouse shows each spelling once without focusing the suggestion or the hidden editor', async t => {
  const { bind, signal, edit, q, window } = await panel(t, ({ method }) => terms(method))
  bind({})
  signal('open')
  const area = q('textarea')
  edit('jujutsu')
  await t.waitFor(() => assert.equal(q(trigger)?.textContent, '1'))
  area.focus()
  q(trigger).dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 }))
  await t.waitFor(() => assert.ok(q(term)))
  assert.ok(window.document.activeElement !== area && window.document.activeElement !== q(term))
  assert.ok(!q('[data-glossary] input[type=checkbox]') && !q('[data-term-nav]'))
  assert.deepEqual(q('[data-glossary]').textContent.match(/jujutsu/gi), ['jujutsu', 'Jujutsu'])
  assert.equal(q(term).getAttribute('aria-label'), 'jujutsu → Jujutsu')
  assert.equal(q(term).getAttribute('aria-pressed'), 'true')
  assert.equal(q(apply).disabled, false)
  q(term).click()
  await t.waitFor(() => assert.equal(q(term).getAttribute('aria-pressed'), 'false'))
  assert.equal(q(apply).disabled, true)
  q('[data-action=glossary-close]').click()
  await t.waitFor(() => assert.ok(!q('[data-glossary]')))
  assert.equal(area.value, 'jujutsu')
  assert.ok(window.document.activeElement === area)
})

test('the panel reviews aliases and protected acronyms inline and applies selected changes as one editor edit', async t => {
  const { bind, signal, edit, q, key, requests, window } = await panel(t, ({ method }) => terms(method))
  bind({})
  signal('open')
  const area = q('textarea')
  const draft = '打开米奥林，米奥林和五亿全书。Miorin miorin，A P I 设计与 A P I，github。'
  const commands = []
  window.document.execCommand = (...args) => { commands.push(args); return false }
  edit(draft)
  area.setSelectionRange(draft.indexOf('五亿全书'), draft.indexOf('五亿全书') + 4)
  await t.waitFor(() => assert.equal(q(trigger)?.textContent, '6'))
  q(trigger).click()
  await t.waitFor(() => assert.ok(q(term)))
  const buttons = () => [...window.document.querySelectorAll(term)]
  const choices = () => buttons().map(button => button.getAttribute('aria-pressed'))
  const focused = index => t.waitFor(() => assert.ok(window.document.activeElement === buttons()[index]))
  assert.deepEqual(choices(), ['false', 'false', 'false', 'false', 'true', 'true'])
  assert.deepEqual(buttons().map(button => [...button.querySelectorAll('bdi')].map(el => el.textContent)), [
    ['米奥林', 'Miorin'], ['米奥林', 'Miorin'], ['五亿全书', '5e全书'], ['A P I 设计', '接口设计'], ['A P I', 'API'], ['github', 'GitHub'],
  ])
  const preview = q('.tm-terms-text').cloneNode(true)
  for (const button of preview.querySelectorAll('[data-term-start]')) button.replaceWith(button.querySelector('bdi').textContent)
  assert.equal(preview.textContent, draft)
  assert.equal(window.document.querySelectorAll(ignore).length, 1)
  await focused(0)
  for (const [arrow, index] of [['ArrowDown', 1], ['ArrowRight', 2], ['ArrowLeft', 1], ['ArrowUp', 0]]) {
    assert.equal(key(window.document.activeElement, arrow), false)
    await focused(index)
  }
  assert.equal(key(q(term), 'Enter'), false)
  await t.waitFor(() => assert.equal(q(term).getAttribute('aria-pressed'), 'true'))
  key(q(term), 'Enter', 'keydown', { isComposing: true })
  q('[data-term-nav=next]').click()
  await focused(1)
  q('[data-term-nav=next]').click()
  await focused(2)
  assert.deepEqual(choices(), ['true', 'false', 'false', 'false', 'true', 'true'])
  assert.equal(key(buttons()[2], ' '), false)
  await t.waitFor(() => assert.equal(buttons()[2].getAttribute('aria-pressed'), 'true'))
  key(buttons()[2], ' ', 'keydown', { repeat: true })
  q('[data-term-nav=prev]').click()
  await focused(1)
  assert.deepEqual(choices(), ['true', 'false', 'true', 'false', 'true', 'true'])
  assert.equal(key(area, 'Enter'), false)
  key(area, 'Enter', 'keyup')
  q(ignore).click()
  await t.waitFor(() => assert.equal(q(trigger).textContent, '5'))
  await focused(1)
  assert.equal(buttons()[1].getAttribute('aria-label'), '五亿全书 → 5e全书')
  assert.deepEqual(choices(), ['true', 'true', 'false', 'true', 'true'])
  assert.equal(area.value, draft)
  q(apply).click()
  const expected = '打开Miorin，米奥林和5e全书。Miorin miorin，A P I 设计与 API，GitHub。'
  await t.waitFor(() => assert.equal(area.value, expected))
  assert.ok(window.document.activeElement === area)
  assert.deepEqual(commands, [['insertText', false, expected]])
  assert.equal(area.value.slice(area.selectionStart, area.selectionEnd), '5e全书')
  await t.waitFor(() => assert.equal(q(trigger)?.textContent, '1'))
  assert.ok(!requests.some(r => ['insert', 'polish', 'transcribe'].includes(r.method)))
  for (const request of requests.filter(r => r.method.startsWith('glossary'))) assert.deepEqual(Object.keys(request.params), [])
  assert.ok(!JSON.stringify(requests).includes('五亿全书'))
})

test('ignoring one match follows that occurrence, but does not hide a longer replacement at the same offset', async t => {
  const snapshot = { ...glossary, rules: [...glossary.rules, { from: '米奥林插件', to: 'Miorin Plugin', source: 'global' }] }
  const { bind, signal, edit, q } = await panel(t, ({ method }) => terms(method, snapshot))
  bind({})
  signal('open')
  edit('米奥林')
  await t.waitFor(() => assert.ok(q(trigger)))
  q(trigger).click()
  await t.waitFor(() => assert.ok(q(term)))
  q(ignore).click()
  await t.waitFor(() => assert.ok(!q(trigger)))
  edit('github 和米奥林')
  await t.waitFor(() => assert.equal(q(trigger)?.textContent, '1'))
  edit('github 和米奥林插件')
  await t.waitFor(() => assert.equal(q(trigger)?.textContent, '2'))
  q(trigger).click()
  const longer = `${term}[aria-label="米奥林插件 → Miorin Plugin"]`
  await t.waitFor(() => assert.equal(q(longer)?.dataset.termStart, String('github 和'.length)))
})

test('a native menu command closes term review and leaves Escape to passage review', async t => {
  const { bind, signal, edit, q, key } = await panel(t, ({ method }) => method === 'menu' ? { value: 'merge' } : terms(method))
  bind({})
  signal('open')
  edit('米奥林和 A P I。')
  await t.waitFor(() => assert.ok(q(trigger)))
  q(trigger).click()
  await t.waitFor(() => assert.ok(q(term)))
  q('[data-action=more]').click()
  await t.waitFor(() => assert.ok(q('[data-voice-review]')))
  assert.ok(!q(trigger) && !q(term))
  assert.equal(key(q('textarea'), 'Escape'), false)
  await t.waitFor(() => assert.equal(q(trigger)?.textContent, '1'))
  assert.ok(!q('[data-voice-review]'))
  assert.equal(q('textarea').value, '米奥林和 API。')
})

test('IME owns the draft, rapid edits check one version, Escape dismisses only the review, and reopening revalidates', async t => {
  let snapshot = glossary
  const { bind, signal, edit, q, key, requests, window } = await panel(t, ({ method }) => terms(method, snapshot))
  const area = q('textarea')
  const count = method => requests.filter(r => r.method === method).length
  bind({})
  signal('open')
  await t.waitFor(() => assert.equal(count('glossary'), 1))
  area.dispatchEvent(new window.CompositionEvent('compositionstart', { bubbles: true }))
  edit('米奥林')
  await t.waitFor(() => assert.equal(q('[data-voice-action=start]').disabled, true))
  assert.equal(key(area, 'Enter', 'keydown', { isComposing: true }), true)
  key(area, 'Enter', 'keyup')
  assert.ok(!q(trigger))
  area.dispatchEvent(new window.CompositionEvent('compositionend', { bubbles: true }))
  edit('米奥林和五')
  edit('米奥林和五亿')
  edit('米奥林和五亿全书')
  await t.waitFor(() => assert.equal(q(trigger)?.textContent, '2'))
  assert.equal(count('glossary'), 1)
  assert.equal(count('glossaryVersion'), 1)
  q(trigger).click()
  await t.waitFor(() => assert.ok(q(term)))
  assert.equal(count('glossaryVersion'), 2)
  assert.equal(key(q(term), 'Escape'), false)
  await t.waitFor(() => assert.ok(!q(term)))
  assert.ok(window.document.activeElement === area)
  assert.equal(count('insert') + count('close'), 0)
  signal('hide')
  await t.waitFor(() => assert.ok(!q(trigger)))
  snapshot = { version: 'two', baseEnabled: false, rules: glossary.rules.slice(1, 2) }
  bind({ generation: 2 })
  signal('open')
  await t.waitFor(() => assert.equal(q(trigger)?.textContent, '1'))
  assert.equal(count('glossary'), 2)
  assert.equal(area.value, '米奥林和五亿全书')
})

test('late checks cannot replace a changed draft or apply an outdated rule set', async t => {
  let snapshot = glossary
  let delay = false
  const late = Promise.withResolvers()
  const { bind, signal, edit, q, requests } = await panel(t, ({ method }) => {
    if (delay && method === 'glossaryVersion') return late.promise
    return terms(method, snapshot)
  })
  bind({})
  signal('open')
  edit('github')
  await t.waitFor(() => assert.ok(q(trigger)))
  q(trigger).click()
  await t.waitFor(() => assert.ok(q(term)))
  delay = true
  q(apply).click()
  await t.waitFor(() => assert.equal(q(apply).disabled, true))
  delay = false
  edit('a') // Shorter than the stale match, even before the cleanup effect runs.
  await t.waitFor(() => assert.ok(requests.some(r => r.method === 'cancel')))
  late.resolve({ value: 'one' })
  assert.equal(q('textarea').value, 'a')
  assert.ok(!q(term))
  edit('github 有新内容')
  await t.waitFor(() => assert.ok(q(trigger)))
  assert.ok(!q(term))
  q(trigger).click()
  await t.waitFor(() => assert.ok(q(term)))
  snapshot = { version: 'two', baseEnabled: false, rules: [] }
  q(apply).click()
  await t.waitFor(() => assert.ok(q('[data-notice=termsChanged]')))
  assert.equal(q('textarea').value, 'github 有新内容')
  assert.ok(!q(trigger) && !q(term))
  assert.equal(q('.send').disabled, false)
})

test('an absent glossary is quiet and a failed recheck leaves editing and delivery available', async t => {
  let available = false, failed = false
  const { bind, signal, edit, q, requests } = await panel(t, ({ method }) => {
    if (failed && method === 'glossaryVersion') return { error: 'unavailable' }
    return terms(method, available ? glossary : null)
  })
  bind({})
  signal('open')
  await t.waitFor(() => assert.ok(requests.some(r => r.method === 'glossary')))
  assert.ok(!q(trigger) && !q('[data-notice=termsUnavailable]'))
  available = true
  edit('github')
  await t.waitFor(() => assert.ok(q(trigger)))
  failed = true
  q(trigger).click()
  await t.waitFor(() => assert.ok(q('[data-notice=termsUnavailable]')))
  assert.ok(!q(trigger))
  assert.equal(q('[data-voice-action=start]').disabled, false)
  assert.equal(q('textarea').value, 'github')
  edit('github edited')
  await t.waitFor(() => assert.ok(!q('[data-notice=termsUnavailable]')))
  q('.send').click()
  assert.equal(requests.find(r => r.method === 'insert').params.text, 'github edited')
})

test('a single-line limit preserves the draft and the same confirmation until line breaks are removed', async t => {
  const { bind, edit, q, requests } = await panel(t, () => {})
  bind({ singleLine: true })
  edit('first\nsecond')
  await t.waitFor(() => assert.ok(q('[data-notice=singleLine]')))
  assert.equal(q('.send').disabled, true)
  assert.doesNotMatch(q('.send').title, /Shift\+Enter/)
  assert.equal(q('textarea').value, 'first\nsecond')
  assert.equal(requests.some(r => r.method === 'insert'), false)
  edit('first second')
  await t.waitFor(() => assert.equal(q('.send').disabled, false))
  q('.send').click()
  assert.equal(requests.find(r => r.method === 'insert').params.generation, 1)
})

test('manual copy reports a failed clipboard write without hiding an uncertain insertion warning', async t => {
  let failed = true
  const { bind, edit, q } = await panel(t, ({ method }) => method === 'copy' ? { value: failed ? 'failed' : true } : undefined)
  bind({ generation: 0, problem: 'uncertain' })
  edit('中🙂')
  await t.waitFor(() => assert.ok(q('.issue button')))
  q('.issue button').click()
  await t.waitFor(() => assert.ok(q('[data-notice=copyFailed]')))
  failed = false
  q('.issue button').click()
  await t.waitFor(() => assert.ok(q('[data-notice=copied]')))
  assert.match(q('.issue').textContent, /Check the destination/)
  assert.equal(q('textarea').value, '中🙂')
  assert.equal(q('.send').disabled, true)
})

test('unnamed cloud providers still require consent and interrupted audio never reaches transcription', async t => {
  const { bind, q, requests, signal } = await panel(t, ({ method }) => {
    if (method === 'catalog') return { value: { ok: true, value: {
      providers: [{ id: 'remote', name: '', location: 'cloud', preparation: { phase: 'ready' }, languages: ['en'] }],
      selection: { providerId: 'remote', language: 'en' }, maxDurationSeconds: 10, maxAudioBytes: 320000,
    } } }
    if (method === 'stop') return { error: 'interrupted' }
  })
  bind({})
  signal('open', { forceDictate: true })
  await t.waitFor(() => assert.ok(q('[data-voice-action=stop]')))
  assert.match(requests.find(r => r.method === 'start').params.cloud, /remote/)
  q('[data-voice-action=stop]').click()
  await t.waitFor(() => assert.match(q('main').textContent, /Recording interrupted/))
  assert.ok(!requests.some(r => r.method === 'transcribe'))
})

// Exercise both checked-out plugins when available, without a runtime dependency on the producer.
const upstream = process.env.DICTATION_REFINE_DIR
  ? pathToFileURL(resolve(process.env.DICTATION_REFINE_DIR) + '/') : new URL('../../dsh-dictation-refine/', import.meta.url)
test('desktop dictation and selection use the actual refinement host plan and keep surrounding text private', {
  skip: !process.env.DICTATION_REFINE_DIR && !existsSync(new URL('index.js', upstream)) && 'Build the sibling dictation plugin or set DICTATION_REFINE_DIR',
}, async t => {
  const plugin = await import(new URL('index.js', upstream).href)
  const { defaults } = await import(new URL('lib/preferences.js', upstream).href)
  const { LocalInstructModels } = await import(new URL('lib/local-models.js', upstream).href)
  const ctx = new Context()
  t.after(() => ctx.fiber.dispose())
  const routes = new Map()
  const model = defaults.pipeline.nodes.find(node => node.morphismId === 'llm-polish')
  const config = { ...model.config, target: 'local', model: 'raccoon-0.6b-v1.2' }
  const pipeline = { version: 1, nodes: [{ ...model, config }] }
  const saved = { format: 3, preferences: { ...defaults, mode: 'auto', pipeline }, revision: 7 }
  ctx.provide('storageDomain', { async open() {
    return { table: () => ({ get: key => key === 'automatic' ? saved : undefined }), close() {} }
  } })
  const calls = []
  const connection = {
    fetch: { register(route) { routes.set(route.path, route); return () => routes.delete(route.path) } },
    createSharedFetchHandler: () => ({ async fetch(request) {
      const path = new URL(request.url).pathname
      if (path.endsWith('/polish')) calls.push(await request.clone().json())
      return routes.get(path).fetch(request)
    } }),
  }
  ctx.provide('connection', connection)
  const woken = []
  t.mock.method(LocalInstructModels.prototype, 'wake', async id => { woken.push(id); return true })
  t.mock.method(LocalInstructModels.prototype, 'edit', async (id, text) => ({ text: text.replace('嗯，', ''), prefixCount: 0 }))
  await ctx.plugin(plugin)
  const provider = { id: 'local', name: 'Test', location: 'host-local', preparation: { phase: 'ready' }, languages: ['zh'] }
  const speechToText = {
    snapshot: () => ({ providers: [provider], selection: { providerId: provider.id, language: 'zh' } }),
    resolve: input => ({ ...input, provider: { info: provider } }),
    transcribe: async () => ({ text: '嗯，明天开会', audioSeconds: 1, inferenceSeconds: 0 }),
  }
  const services = createServices({ get: key => ({ connection, speechToText })[key] })
  const call = (method, params = {}) => services(method, params, new AbortController().signal)
  assert.equal((await call('plan'))?.automatic, true)
  const spoken = { ...glossary, rules: [{ from: '开会', to: '参会', source: 'global' }] }
  const { bind, q, edit, signal } = await panel(t, ({ method, params }) => {
    if (method === 'stop') return { value: Buffer.from(encodeWave(new Float32Array(16000))).toString('base64') }
    if (['catalog', 'transcribe', 'plan', 'postProcess', 'polish'].includes(method)) {
      return call(method, params).then(value => ({ value }))
    }
    return terms(method, spoken)
  })
  bind({})
  signal('open', { forceDictate: true })
  await t.waitFor(() => assert.ok(q('[data-voice-action=stop]')))
  assert.deepEqual(woken, [config.model])
  q('[data-voice-action=stop]').click()
  const area = q('textarea')
  await t.waitFor(() => assert.ok(q('[data-voice-action=compare]')))
  assert.equal(area.value, '明天开会')
  await t.waitFor(() => assert.equal(q(trigger)?.textContent, '1'))
  q('[data-voice-action=compare]').click()
  await t.waitFor(() => assert.ok(q('[data-voice-review]')))
  assert.ok(!q(trigger))
  q('[data-voice-action=done]').click()
  saved.preferences.mode = 'manual'
  saved.revision++
  edit('之前嗯，明天开会之后')
  await t.waitFor(() => assert.ok(!q('[data-voice-action=compare]')))
  area.focus()
  area.setSelectionRange(2, 8)
  area.ownerDocument.dispatchEvent(new area.ownerDocument.defaultView.Event('selectionchange'))
  await t.waitFor(() => assert.ok(q('[data-voice-action=selection]')))
  assert.deepEqual(calls, [{ revision: 7, trigger: 'auto', text: '嗯，明天开会', desktop: true }])
  q('[data-voice-action=selection]').click()
  await t.waitFor(() => assert.equal(area.value, '之前明天开会之后'))
  assert.deepEqual(calls.slice(1), [{ revision: 8, trigger: 'manual', text: '嗯，明天开会', selection: true, desktop: true }])
})
