import assert from 'node:assert/strict'
import { test } from 'node:test'
import { startHelper } from '../src/host/helper.ts'

function observe(t, executable, args, startupMs = 3000) {
  const warnings = []
  const ready = []
  const stop = startHelper(executable, args, {
    info: (_, pid) => ready.push(pid),
    warn: (_, reason) => warnings.push(reason),
  }, startupMs, 150)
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
