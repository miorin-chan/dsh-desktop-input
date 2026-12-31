import assert from 'node:assert/strict'
import { test } from 'node:test'
import { targets } from '../platforms/targets.mts'
import { startHelper } from '../src/host/helper.ts'

const capabilities = { accessibility: false, microphone: 'prompt', shortcuts: 'off' }
const handshake = { type: 'ready', protocol: 1, backend: 'appkit', capabilities }
const emitReady = `console.log(${JSON.stringify(JSON.stringify(handshake))});`

function observe(t, executable, args, startupMs = 3000, services?, onReady?, target = targets[0]) {
  const warnings = []
  const ready = []
  const states = []
  const stop = startHelper(executable, args, {
    info: (_, pid) => ready.push(pid),
    warn: (_, reason) => warnings.push(reason),
  }, { target, startupMs, shutdownMs: 150, services, onReady,
    onCapabilities: value => states.push(value), onFailure: reason => states.push(reason) })
  t.after(stop)
  return { ready, warnings, stop, states }
}

test('missing binary reports one failure and releases the effect', async t => {
  const { ready, warnings, stop, states } = observe(t, `${process.execPath}.missing-helper`, [])
  await t.waitFor(() => assert.equal(warnings.length, 1))
  await stop()
  assert.deepEqual(warnings, ['ENOENT'])
  assert.deepEqual(states, ['launch'])
  assert.deepEqual(ready, [])
})

test('synchronous launch failures also leave diagnostics available', async t => {
  const { ready, warnings, stop, states } = observe(t, process.execPath, ['\0'])
  await stop()
  assert.deepEqual(states, ['launch'])
  assert.deepEqual(warnings, ['spawn error'])
  assert.deepEqual(ready, [])
})

test('unexpected output is rejected without logging the payload', async t => {
  const { ready, warnings, stop } = observe(t, process.execPath, ['-e', `console.log('READY plus draft'); process.stdin.resume()`])
  await t.waitFor(() => assert.equal(warnings.length, 1))
  await stop()
  assert.deepEqual(warnings, ['invalid handshake'])
  assert.deepEqual(ready, [])
})

test('reject legacy, incompatible and malformed greetings before any request', async t => {
  for (const value of ['READY', ' '.repeat(1024) + JSON.stringify(handshake), { ...handshake, protocol: 2 }, { ...handshake, backend: 'other' },
    { ...handshake, capabilities: { ...capabilities, text: 'private' } }, { ...handshake, extra: true }]) {
    const script = `console.log(${JSON.stringify(typeof value === 'string' ? value : JSON.stringify(value))});
      console.log('{"id":1,"method":"catalog","params":{}}'); process.stdin.resume()`
    const requests = []
    const { ready, states, stop } = observe(t, process.execPath, ['-e', script], 3000, method => requests.push(method))
    await t.waitFor(() => assert.deepEqual(states, ['protocol']))
    await stop()
    assert.deepEqual(requests, [])
    assert.deepEqual(ready, [])
  }
})

test('capability changes update a ready process, invalid changes revoke readiness', async t => {
  const updated = { ...capabilities, accessibility: true, shortcuts: 'available' }
  const script = `${emitReady}
    console.log(JSON.stringify({type:'capabilities', capabilities:${JSON.stringify(updated)}}));
    console.log(JSON.stringify({type:'capabilities', capabilities:{microphone:'private'}}));process.stdin.resume()`
  const { states, ready, stop } = observe(t, process.execPath, ['-e', script])
  await t.waitFor(() => assert.deepEqual(states, [capabilities, updated, 'protocol']))
  await stop()
  assert.equal(ready.length, 1)
})

test('a missing WebView2 runtime is distinct from an unsupported or private diagnostic', async t => {
  const windows = targets.find(t => t.os === 'win32')
  for (const [packet, expected] of [
    [{ type: 'unavailable', reason: 'webview2' }, 'webview2'],
    [{ type: 'unavailable', reason: 'display' }, 'display'],
    [{ type: 'unavailable', reason: 'gtk' }, 'protocol'],
    [{ type: 'unavailable', reason: 'webview2', details: 'private' }, 'protocol'],
    [{ ...handshake, backend: 'webview2' }, capabilities],
  ]) {
    const script = `console.log(${JSON.stringify(JSON.stringify(packet))}); process.stdin.resume()`
    const { states, stop, warnings } = observe(t, process.execPath, ['-e', script], 3000, undefined, undefined, windows)
    await t.waitFor(() => assert.deepEqual(states, [expected]))
    await stop()
    assert.ok(!JSON.stringify(warnings).includes('private'))
  }
})

test('a stalled helper that ignores EOF is reaped after the deadline', async t => {
  const { ready, warnings, stop, states } = observe(t, process.execPath, ['-e', 'setInterval(() => {}, 1000)'], 100)
  await t.waitFor(() => assert.equal(warnings.length, 1))
  await stop()
  assert.deepEqual(warnings, ['startup timeout'])
  assert.deepEqual(states, ['timeout'])
  assert.deepEqual(ready, [])
})

test('a crash after readiness is reported once without relaunch', async t => {
  const { ready, warnings, stop, states } = observe(t, process.execPath, ['-e', `${emitReady} process.exitCode = 9`])
  await t.waitFor(() => assert.equal(warnings.length, 1))
  await stop()
  assert.equal(ready.length, 1)
  assert.deepEqual(warnings, [9])
  assert.deepEqual(states, [capabilities, 'stopped'])
})

test('split UTF-8 and bundled lines deliver only the allowed RPCs; cancellation drops late replies', async t => {
  const methods = []
  let aborted = false
  const script = `
    const assert = require('node:assert/strict')
    const out = line => process.stdout.write(JSON.stringify(line) + '\\n')
    const greeting = JSON.stringify(${JSON.stringify(handshake)})
    const data = Buffer.from(greeting.slice(3) + '\\n' + JSON.stringify({ id: 1, method: 'polish', params: { text: '稿' } }) + '\\n')
    process.stdout.write(greeting.slice(0, 3))
    const split = data.indexOf('稿') + 1
    process.stdout.write(data.subarray(0, split))
    setTimeout(() => {
      process.stdout.write(data.subarray(split))
      out({ id: 1, method: 'cancel' })
      out({ id: 2, method: 'plan', params: {} })
      out({ id: 7, method: 'postProcess', params: {} })
      out({ id: 8, method: 'glossary', params: {} })
      out({ id: 9, method: 'glossaryVersion', params: {} })
      out({ id: 3, method: 'fetch', params: { url: 'private' } })
      out({ id: 4, method: 'transcribe', params: {} })
      out({ id: 5, method: 'catalog', params: {}, url: 'private' })
    }, 20)
    const replies = []
    require('node:readline').createInterface({input: process.stdin}).on('line', line => {
      replies.push(JSON.parse(line))
      if (replies.length !== 8) return
      assert.deepEqual(replies.sort((a, b) => a.id - b.id), [
        {id: 1, error: true}, {id: 2, value: null}, {id: 3, error: true}, {id: 4, error: true}, {id: 5, error: true}, {id: 7, value: null},
        {id: 8, value: null}, {id: 9, value: null},
      ])
      out({ id: 6, method: 'catalog', params: {} })
    })
  `
  const { warnings, stop } = observe(t, process.execPath, ['-e', script], 3000, async (method, params, signal) => {
    methods.push(method)
    if (method === 'polish') {
      assert.equal(params.text, '稿')
      await new Promise(resolve => signal.addEventListener('abort', resolve, { once: true }))
      aborted = true
      return 'private result'
    }
    if (method === 'transcribe') throw new Error('private error')
    return null
  })
  await t.waitFor(() => assert.deepEqual(methods, ['polish', 'plan', 'postProcess', 'glossary', 'glossaryVersion', 'transcribe', 'catalog']))
  await stop()
  assert.equal(aborted, true)
  assert.deepEqual(warnings, [])
})

test('shutdown aborts in-flight work even when a service ignores cancellation', async t => {
  let pending
  const script = `${emitReady} console.log('{"id":1,"method":"catalog","params":{}}'); process.stdin.resume()`
  const { stop, warnings } = observe(t, process.execPath, ['-e', script], 3000, async (_, __, signal) => {
    pending = signal
    return new Promise(() => {})
  })
  await t.waitFor(() => assert.ok(pending))
  await stop()
  assert.equal(pending.aborted, true)
  assert.deepEqual(warnings, [])
})

test('unterminated oversized input stops the helper without logging bytes', async t => {
  const script = `${emitReady} process.stdout.write('x'.repeat(6 * 1024 * 1024 + 1)); process.stdin.resume()`
  const { warnings, stop } = observe(t, process.execPath, ['-e', script])
  await t.waitFor(() => assert.deepEqual(warnings, ['request too large']))
  await stop()
})

test('onReady delivers push events alongside RPC replies and cleans up on shutdown', async t => {
  const script = `
    const assert = require('node:assert/strict')
    const out = line => process.stdout.write(JSON.stringify(line) + '\\n')
    const messages = []
    ${emitReady}
    out({ id: 1, method: 'plan', params: {} })
    require('node:readline').createInterface({ input: process.stdin }).on('line', line => {
      messages.push(JSON.parse(line))
      if (messages.length === 4) {
        assert.deepEqual(messages[0], { event: 'locale', value: 'zh' })
        assert.ok(messages.some(m => m.id === 1 && m.value === null))
        assert.deepEqual(messages.filter(m => m.event === 'locale').map(m => m.value), ['zh', 'en', null])
        out({ id: 2, method: 'catalog', params: {} })
      }
    })
  `
  const methods = []
  let push
  let cleaned = 0
  const { warnings, stop } = observe(t, process.execPath, ['-e', script], 3000, async method => {
    methods.push(method)
    return null
  }, notify => {
    push = notify
    notify('locale', 'zh')
    return () => { cleaned++ }
  })
  await t.waitFor(() => assert.deepEqual(methods, ['plan']))
  push('locale', 'en')
  push('locale', null)
  await t.waitFor(() => assert.deepEqual(methods, ['plan', 'catalog']))
  await stop()
  assert.equal(cleaned, 1)
  assert.doesNotThrow(() => push('locale', 'ja'))
  assert.deepEqual(warnings, [])
})
