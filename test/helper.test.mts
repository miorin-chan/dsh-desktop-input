import assert from 'node:assert/strict'
import { test } from 'node:test'
import { startHelper } from '../src/host/helper.ts'

function observe(t, executable, args, startupMs = 3000, services?, onReady?) {
  const warnings = []
  const ready = []
  const stop = startHelper(executable, args, {
    info: (_, pid) => ready.push(pid),
    warn: (_, reason) => warnings.push(reason),
  }, startupMs, 150, services, onReady)
  t.after(stop)
  return { ready, warnings, stop }
}

test('missing binary reports one failure and releases the effect', async t => {
  const { ready, warnings, stop } = observe(t, `${process.execPath}.missing-helper`, [])
  await t.waitFor(() => assert.equal(warnings.length, 1))
  await stop()
  assert.deepEqual(warnings, ['ENOENT'])
  assert.deepEqual(ready, [])
})

test('unexpected output is rejected without logging the payload', async t => {
  const { ready, warnings, stop } = observe(t, process.execPath, ['-e', `console.log('READY plus draft'); process.stdin.resume()`])
  await t.waitFor(() => assert.equal(warnings.length, 1))
  await stop()
  assert.deepEqual(warnings, ['invalid handshake'])
  assert.deepEqual(ready, [])
})

test('a stalled helper that ignores EOF is reaped after the deadline', async t => {
  const { ready, warnings, stop } = observe(t, process.execPath, ['-e', 'setInterval(() => {}, 1000)'], 100)
  await t.waitFor(() => assert.equal(warnings.length, 1))
  await stop()
  assert.deepEqual(warnings, ['startup timeout'])
  assert.deepEqual(ready, [])
})

test('a crash after readiness is reported once without relaunch', async t => {
  const { ready, warnings, stop } = observe(t, process.execPath, ['-e', `console.log('READY'); process.exitCode = 9`])
  await t.waitFor(() => assert.equal(warnings.length, 1))
  await stop()
  assert.equal(ready.length, 1)
  assert.deepEqual(warnings, [9])
})

test('split UTF-8 and bundled lines deliver only the allowed RPCs; cancellation drops late replies', async t => {
  const methods = []
  let aborted = false
  const script = `
    const assert = require('node:assert/strict')
    const out = line => process.stdout.write(JSON.stringify(line) + '\\n')
    const data = Buffer.from('DY\\n' + JSON.stringify({ id: 1, method: 'polish', params: { text: '稿' } }) + '\\n')
    process.stdout.write('REA')
    const split = data.indexOf('稿') + 1
    process.stdout.write(data.subarray(0, split))
    setTimeout(() => {
      process.stdout.write(data.subarray(split))
      out({ id: 1, method: 'cancel' })
      out({ id: 2, method: 'plan', params: {} })
      out({ id: 7, method: 'postProcess', params: {} })
      out({ id: 3, method: 'fetch', params: { url: 'private' } })
      out({ id: 4, method: 'transcribe', params: {} })
      out({ id: 5, method: 'catalog', params: {}, url: 'private' })
    }, 20)
    const replies = []
    require('node:readline').createInterface({input: process.stdin}).on('line', line => {
      replies.push(JSON.parse(line))
      if (replies.length !== 6) return
      assert.deepEqual(replies.sort((a, b) => a.id - b.id), [
        {id: 1, error: true}, {id: 2, value: null}, {id: 3, error: true}, {id: 4, error: true}, {id: 5, error: true}, {id: 7, value: null},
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
  await t.waitFor(() => assert.deepEqual(methods, ['polish', 'plan', 'postProcess', 'transcribe', 'catalog']))
  await stop()
  assert.equal(aborted, true)
  assert.deepEqual(warnings, [])
})

test('shutdown aborts in-flight work even when a service ignores cancellation', async t => {
  let pending
  const script = `console.log('READY'); console.log('{"id":1,"method":"catalog","params":{}}'); process.stdin.resume()`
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
  const script = `console.log('READY'); process.stdout.write('x'.repeat(6 * 1024 * 1024 + 1)); process.stdin.resume()`
  const { warnings, stop } = observe(t, process.execPath, ['-e', script])
  await t.waitFor(() => assert.deepEqual(warnings, ['request too large']))
  await stop()
})

test('onReady delivers push events alongside RPC replies and cleans up on shutdown', async t => {
  const script = `
    const assert = require('node:assert/strict')
    const out = line => process.stdout.write(JSON.stringify(line) + '\\n')
    const messages = []
    console.log('READY')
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
