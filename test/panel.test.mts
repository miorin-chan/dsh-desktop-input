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
      const reply = answer(request) ?? { value: true }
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
  return { q, bind, edit, signal, requests }
}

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
  const { bind, q, edit, signal } = await panel(t, ({ method, params }) => {
    if (method === 'stop') return { value: Buffer.from(encodeWave(new Float32Array(16000))).toString('base64') }
    if (['catalog', 'transcribe', 'plan', 'postProcess', 'polish'].includes(method)) {
      return call(method, params).then(value => ({ value }))
    }
  })
  bind({})
  signal('open', { forceDictate: true })
  await t.waitFor(() => assert.ok(q('[data-voice-action=stop]')))
  assert.deepEqual(woken, [config.model])
  q('[data-voice-action=stop]').click()
  const area = q('textarea')
  await t.waitFor(() => assert.ok(q('[data-voice-action=compare]')))
  assert.equal(area.value, '明天开会')
  saved.preferences.mode = 'manual'
  saved.revision++
  edit('之前嗯，明天开会之后')
  await t.waitFor(() => assert.ok(!q('[data-voice-action=compare]')))
  area.focus()
  area.setSelectionRange(2, 8)
  area.ownerDocument.dispatchEvent(new area.ownerDocument.defaultView.Event('selectionchange'))
  await t.waitFor(() => assert.ok(q('[data-voice-action=selection]')))
  assert.deepEqual(calls, [{ revision: 7, trigger: 'auto', text: '嗯，明天开会' }])
  q('[data-voice-action=selection]').click()
  await t.waitFor(() => assert.equal(area.value, '之前明天开会之后'))
  assert.deepEqual(calls.slice(1), [{ revision: 8, trigger: 'manual', text: '嗯，明天开会', selection: true }])
})
