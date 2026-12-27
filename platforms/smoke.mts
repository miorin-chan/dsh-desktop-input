/** Run the packaged helper on an isolated desktop, with no profile or global shortcuts. */
import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { resolveHelper } from '../src/host/platform.ts'
import { startHelper } from '../src/host/helper.ts'
import { targetFor } from './targets.mts'

const target = targetFor(process.platform, process.arch)
assert.ok(target && process.argv[2], 'Pass an unpacked desktop-input directory on a supported desktop')
const component = resolveHelper(pathToFileURL(resolve(process.argv[2], 'index.js')).href, target)
assert.ok(component.ok, JSON.stringify(component))
const ready = Promise.withResolvers<void>()
const stop = startHelper(component.executable, [component.panel], console, {
  target,
  onReady(notify) {
    notify('shortcuts', { toggle: [], dictation: [] })
    notify('autoDictate', false)
    ready.resolve()
  },
  onFailure(reason) { ready.reject(Error(reason)) },
})
try { await ready.promise } finally { await stop() }
