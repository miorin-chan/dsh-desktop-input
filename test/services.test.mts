import assert from 'node:assert/strict'
import { test } from 'node:test'
import { encodeWave } from '@miorin/dsh-voice-dictation'
import { createServices } from '../src/host/services.ts'

function bridge(services) {
  const call = createServices({ get: name => services[name] })
  return (method, params = {}, signal = new AbortController().signal) => call(method, params, signal)
}

function setupSpeech() {
  const local = { id: 'local', name: 'Local', location: 'host-local', languages: ['auto', 'zh'], preparation: { phase: 'ready', message: 'private' } }
  const cloud = { ...local, id: 'remote', location: 'cloud' }
  const selection = { providerId: 'local', language: 'zh' }
  const limits = { maxAudioBytes: 64, maxDurationSeconds: 10 }
  const signal = new AbortController().signal
  const seen = []
  const speechToText = {
    snapshot: () => ({ providers: [local, cloud], selection }),
    resolve: input => ({ ...input, provider: { info: local } }),
    async transcribe(spec, signal) {
      seen.push({ spec, signal })
      return { text: '结果', audioSeconds: 1, inferenceSeconds: 0.1, debug: 'private' }
    },
  }
  const call = bridge({ speechToText, speechController: { catalog: () => limits } })
  const audioBase64 = Buffer.from(encodeWave(new Float32Array(4))).toString('base64')
  return { call, seen, speechToText, local, cloud, limits, selection, input: { ...selection, audioBase64 }, signal }
}

test('transcription pins the advertised provider and language and projects only public fields', async () => {
  const { call, input, seen, signal } = setupSpeech()
  const catalog = await call('catalog')
  assert.equal(catalog.value.maxAudioBytes, 64)
  assert.equal(catalog.value.maxDurationSeconds, 10)
  assert.deepEqual(catalog.value.providers[0].preparation, { phase: 'ready' })
  const result = await call('transcribe', input, signal)
  assert.deepEqual(result, { ok: true, value: { text: '结果', audioSeconds: 1, inferenceSeconds: 0.1 } })
  assert.equal(seen.length, 1)
  assert.equal(seen[0].signal, signal)
  assert.equal(seen[0].spec.providerId, input.providerId)
  assert.equal(seen[0].spec.language, input.language)
  assert.equal(seen[0].spec.audio.toString('base64'), input.audioBase64)
})

test('stale selection, redirected service, changed locality and unready providers cannot receive audio', async () => {
  const { call, input, seen, selection, local, cloud, speechToText } = setupSpeech()
  async function denied(request = input) { assert.equal((await call('transcribe', request)).ok, false) }
  await denied()
  await call('catalog')
  await denied({ ...input, providerId: cloud.id })
  selection.providerId = cloud.id
  await denied()
  await denied({ ...input, providerId: cloud.id })
  selection.providerId = local.id
  selection.language = 'auto'
  await denied()
  selection.language = 'zh'
  local.location = 'cloud'
  await denied()
  local.location = 'host-local'
  local.preparation.phase = 'failed'
  await denied()
  local.preparation.phase = 'ready'
  speechToText.resolve = input => ({ ...input, provider: { info: local }, language: 'en' })
  await denied()
  speechToText.resolve = () => ({ provider: { info: cloud } })
  await denied()
  assert.deepEqual(seen, [])
})

test('invalid WAV, noncanonical encoding, duration and live byte limits fail before provider execution', async () => {
  const { call, input, seen, limits } = setupSpeech()
  await call('catalog')
  const bad = Buffer.from(input.audioBase64, 'base64')
  bad.writeUInt32LE(44100, 24)
  const denied = async audioBase64 => {
    const result = await call('transcribe', { ...input, audioBase64 })
    assert.equal(result.error.code, 'speech/invalid-audio')
  }
  await denied(bad.toString('base64'))
  await denied(input.audioBase64 + '\n')
  limits.maxAudioBytes = 46
  await denied(input.audioBase64)
  limits.maxAudioBytes = 1_000_000
  limits.maxDurationSeconds = 1
  await denied(Buffer.from(encodeWave(new Float32Array(16_001))).toString('base64'))
  assert.deepEqual(seen, [])
})

test('provider diagnostics cannot leak through the speech result', async () => {
  const { call, input, speechToText } = setupSpeech()
  await call('catalog')
  speechToText.transcribe = async () => { throw Object.assign(new Error('private'), { code: 'quota-exceeded' }) }
  assert.deepEqual((await call('transcribe', input)).error, { code: 'quota-exceeded', message: 'quota-exceeded' })
  speechToText.transcribe = async () => { throw { code: 'private' } }
  assert.equal((await call('transcribe', input)).error.code, 'service-error')
})

test('catalog prewarms only standby host-local providers and ignores prepare failures', async () => {
  const { call, input, seen, speechToText, local, cloud, selection } = setupSpeech()
  const prepared = []
  speechToText.prepare = id => { prepared.push(id) }

  // Standby host-local triggers prepare; ready, waking, failed, and cloud do not.
  local.preparation.phase = 'standby'
  assert.equal((await call('catalog')).ok, true)
  assert.deepEqual(prepared, ['local'])
  for (const phase of ['ready', 'waking', 'failed']) {
    local.preparation.phase = phase
    assert.equal((await call('catalog')).ok, true)
  }
  selection.providerId = cloud.id
  cloud.preparation = { phase: 'standby' }
  assert.equal((await call('catalog')).ok, true)
  assert.deepEqual(prepared, ['local'])

  // Synchronous throw from prepare does not break catalog or subsequent transcribe across standby -> waking / ready.
  selection.providerId = local.id
  local.preparation.phase = 'standby'
  speechToText.prepare = () => { throw new Error('warmup failed') }
  assert.equal((await call('catalog')).ok, true)
  local.preparation.phase = 'waking'
  assert.equal((await call('transcribe', input)).ok, true)
  local.preparation.phase = 'ready'
  assert.equal((await call('transcribe', input)).ok, true)
  assert.equal(seen.length, 2)

  // Asynchronous rejection from prepare is swallowed cleanly.
  local.preparation.phase = 'standby'
  speechToText.prepare = async () => { throw new Error('async warmup failed') }
  assert.equal((await call('catalog')).ok, true)
  await new Promise(resolve => setImmediate(resolve))
})

function setupRefine() {
  const requests = []
  const browserPeer = {}
  const state = { version: 1, postProcess: { smartOmitPeriod: false, sentenceSeparator: 'inline' },
    refinement: { revision: 7, automatic: false, model: 'test / engine', timeoutMs: 3000, termsEnabled: false } }
  const plugin = {
    plan: () => Response.json(state),
    polish: () => Response.json({ status: 'polished', text: 'DSH', items: [{ before: 'D S H', after: 'DSH' }] }),
  }
  const connection = {
    browserPeer,
    createSharedFetchHandler(channel) {
      assert.equal(channel, '/api')
      return {
        async fetch(request, peer) {
          assert.equal(peer, browserPeer)
          const { pathname, search } = new URL(request.url)
          assert.equal(search, '')
          requests.push([request.method, pathname])
          if (pathname === '/api/dictation-refine/editor-plan') return plugin.plan()
          assert.equal(pathname, '/api/dictation-refine/polish')
          return plugin.polish(request)
        },
      }
    },
  }
  const body = { revision: state.refinement.revision, trigger: 'manual', text: 'D S H' }
  return { call: bridge({ connection }), state, plugin, requests, body }
}

test('only the requested passage crosses the fixed in-process route; no ambient session or workspace', async () => {
  const { call, plugin, requests, body } = setupRefine()
  assert.deepEqual(await call('postProcess'), { smartOmitPeriod: false, sentenceSeparator: 'inline' })
  assert.deepEqual(await call('plan'), { revision: 7, automatic: false, termsEnabled: false, model: 'test / engine' })
  const trace = { original: body.text, output: 'DSH', steps: [], aborted: false }
  plugin.polish = async request => {
    assert.equal(request.headers.get('content-type'), 'application/json')
    assert.deepEqual(await request.json(), body)
    return Response.json({ status: 'polished', text: 'DSH', trace, items: [{ before: 'D S H', after: 'DSH', debug: 'private' }] })
  }
  assert.deepEqual(await call('polish', body), { status: 'polished', text: 'DSH', trace,
    items: [{ before: 'D S H', after: 'DSH' }], termCount: 0, exampleCount: 0 })
  assert.deepEqual(requests.at(-1), ['POST', '/api/dictation-refine/polish'])
  plugin.polish = async request => {
    assert.deepEqual(await request.json(), { ...body, selection: true })
    return Response.json({ status: 'polished', text: 'DSH', items: [{ before: 'D S H', after: 'DSH' }] })
  }
  assert.equal((await call('polish', { ...body, selection: true })).status, 'polished')
})

test('unknown calls, oversized text and unrelated fields never enter the router', async () => {
  const { call, requests, body } = setupRefine()
  for (const [method, params] of [
    ['fetch', {}], ['plan', { url: 'https://example.invalid' }], ['postProcess', { url: 'https://example.invalid' }],
    ['catalog', { sessionId: '1' }],
    ['polish', { ...body, workspaceId: 'workspace' }], ['polish', { ...body, sessionId: 'active' }],
    ['polish', { ...body, selection: 'yes' }],
    ['polish', { ...body, trigger: 'always' }], ['polish', { ...body, revision: 0.5 }],
    ['polish', { ...body, text: ' ' }], ['polish', { ...body, text: 'x'.repeat(65_537) }],
    ['transcribe', { audioBase64: 'unchecked' }],
  ]) await assert.rejects(call(method, params), TypeError)
  assert.deepEqual(requests, [])
})

test('missing services, raw mode, manual-only trigger or changed plan do not submit text', async () => {
  const missing = bridge({})
  assert.equal(await missing('postProcess'), null)
  assert.equal(await missing('plan'), null)
  assert.equal((await missing('catalog')).ok, false)
  const { call, requests, body, state } = setupRefine()
  assert.equal((await call('polish', { ...body, trigger: 'auto' })).status, 'stale')
  state.refinement.revision++
  assert.equal((await call('polish', body)).status, 'stale')
  state.refinement = null
  state.postProcess = { smartOmitPeriod: true, sentenceSeparator: 'newline' }
  assert.deepEqual(await call('postProcess'), { smartOmitPeriod: true, sentenceSeparator: 'newline' })
  assert.equal(await call('plan'), null)
  assert.equal(requests.some(([method]) => method === 'POST'), false)
})

test('an unsupported or incomplete plan never authorizes a passage', async () => {
  const { call, requests, body, state } = setupRefine()
  const valid = state.refinement
  for (const patch of [{ revision: -1 }, { automatic: 'false' }, { model: '' }, { termsEnabled: null }, { timeoutMs: 0 }]) {
    state.refinement = { ...valid, ...patch }
    assert.equal(await call('plan'), null)
    assert.deepEqual(await call('polish', body), { status: 'stale' })
  }
  state.refinement = valid
  state.version++
  assert.equal(await call('postProcess'), null)
  assert.equal(await call('plan'), null)
  assert.deepEqual(await call('polish', body), { status: 'stale' })
  assert.ok(requests.every(([method]) => method === 'GET'))
})

test('preserve the plugin’s conflict, notice and cancellation semantics', async () => {
  const { call, plugin, body, state } = setupRefine()
  state.refinement.automatic = true
  body.trigger = 'auto'
  plugin.polish = () => new Response(null, { status: 409 })
  assert.deepEqual(await call('polish', body), { status: 'stale' })
  plugin.polish = () => Response.json({ status: 'unchanged', text: body.text, skippedAcronyms: true })
  assert.deepEqual(await call('polish', body), { status: 'unchanged', termCount: 0, exampleCount: 0, notice: 'skippedAcronyms' })
  const cancel = new AbortController()
  let downstream
  plugin.polish = request => {
    downstream = request.signal
    cancel.abort()
    request.signal.throwIfAborted()
    throw new Error('Cancellation did not reach route')
  }
  assert.deepEqual(await call('polish', body, cancel.signal), { status: 'cancelled' })
  assert.equal(downstream.aborted, true)
})
