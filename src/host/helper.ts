import { spawn } from 'node:child_process'
import type { Logger } from '@deepseek-ai/cordis'
import type { Target } from '../../platforms/targets.mjs'
import { isCapabilities, isRequirement, type Capabilities, type HelperFailure } from '../status.ts'
import type { Services } from './services.js'

// A 4 MiB WAV expands to 5.34 MiB in base64. Bound both streams, including incomplete lines.
const requestLimit = 6 * 1024 * 1024
const responseLimit = 2 * 1024 * 1024
const maxPending = 8
const handshakeLimit = 1024

export type Notify = (event: string, value: unknown) => void

interface HelperOptions {
  target: Target
  startupMs?: number
  shutdownMs?: number
  services?: Services
  onReady?: (notify: Notify) => (() => void) | void
  onCapabilities?: (capabilities: Capabilities) => void
  onFailure?: (reason: HelperFailure) => void
}

/** The stdin pipe is also the parent's lifetime signal. Never resolve a runtime through the user's PATH. */
export function startHelper(executable: string, args: string[], log: Pick<Logger, 'info' | 'warn'>,
  { target, startupMs = 15_000, shutdownMs = 1_500, services, onReady, onCapabilities, onFailure }: HelperOptions) {
  const python = target.backend === 'webkitgtk'
  const launch = () => spawn(python ? '/usr/bin/python3' : executable, python ? ['-I', executable, ...args] : args,
    { stdio: ['pipe', 'pipe', 'ignore'] })
  let child: ReturnType<typeof launch>
  try {
    child = launch()
  } catch {
    onFailure?.('launch')
    log.warn('Native input unavailable (%s). Check the build and re-enable to retry.', 'spawn error')
    return async () => {}
  }
  let state: 'starting' | 'ready' | 'closing' | 'closed' = 'starting'
  const isReady = () => state === 'ready'
  let cleanupReady: (() => void) | undefined
  const pending = new Map<number, AbortController>()
  const chunks: Buffer[] = []
  let size = 0
  function dispose() {
    const release = cleanupReady
    cleanupReady = undefined
    release?.()
    chunks.length = 0
    for (const controller of pending.values()) controller.abort()
    pending.clear()
  }
  let force: NodeJS.Timeout | undefined
  const deadline = setTimeout(() => fail('startup timeout', 'timeout'), startupMs)
  const closed = new Promise<void>(resolve => {
    child.once('close', (code, signal) => {
      clearTimeout(deadline)
      clearTimeout(force)
      if (state !== 'closing') {
        log.warn('Native input stopped unexpectedly (%s). Re-enable to retry.', signal ?? code)
        onFailure?.(state === 'starting' ? 'launch' : 'stopped')
      }
      state = 'closed'
      dispose()
      resolve()
    })
  })

  function stop() {
    if (state === 'starting' || state === 'ready') {
      state = 'closing'
      clearTimeout(deadline)
      dispose()
      child.stdin.end()
      force = setTimeout(() => child.kill('SIGKILL'), shutdownMs)
    }
    return closed
  }
  function fail(reason: string, problem: HelperFailure = 'protocol') {
    if (state === 'closing' || state === 'closed') return
    onFailure?.(problem)
    log.warn('Native input unavailable (%s). Check the build and re-enable to retry.', reason)
    void stop()
  }

  function writeLine(line: string) {
    if (state !== 'ready') return
    if (child.stdin.writableLength > responseLimit) return fail('input backlog')
    child.stdin.write(line + '\n')
  }

  function reply(id: number, value?: unknown) {
    if (state !== 'ready') return
    let line = ''
    try { if (value !== undefined) line = JSON.stringify({ id, value }) } catch { /* Opaque failure below. */ }
    if (!line || Buffer.byteLength(line) > responseLimit) line = JSON.stringify({ id, error: true })
    writeLine(line)
  }

  function notify(event: string, value: unknown) {
    if (state !== 'ready') return
    let line = ''
    try { line = JSON.stringify({ event, value }) } catch { return }
    if (!line || Buffer.byteLength(line) > responseLimit) return
    writeLine(line)
  }

  function dispatch(line: Buffer) {
    let request
    try { request = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(line)) }
    catch { return fail(state === 'starting' ? 'invalid handshake' : 'invalid request') }
    if (state === 'starting') {
      if (request?.type === 'unavailable' && Object.keys(request).length === 2 && isRequirement(request.reason, target.os)) {
        return fail('missing system requirement', request.reason)
      }
      if (request?.type !== 'ready' || request.protocol !== target.protocol || request.backend !== target.backend
        || Object.keys(request).length !== 4 || !isCapabilities(request.capabilities, target.os)) return fail('invalid handshake')
      clearTimeout(deadline)
      state = 'ready'
      onCapabilities?.(request.capabilities)
      log.info('Native input ready (pid %d)', child.pid)
      const release = onReady?.(notify) || undefined
      if (isReady()) cleanupReady = release
      else release?.()
      return
    }
    if (request?.type === 'capabilities') {
      if (Object.keys(request).length !== 2 || !isCapabilities(request.capabilities, target.os)) return fail('invalid capabilities')
      onCapabilities?.(request.capabilities)
      return
    }
    if (!Number.isSafeInteger(request?.id) || request.id < 0) return fail('invalid request')
    const { id, method, params } = request
    if (method === 'cancel' && Object.keys(request).length === 2) {
      pending.get(id)?.abort()
      return
    }
    if (pending.has(id)) return fail('duplicate request')
    if (!services || pending.size >= maxPending || Object.keys(request).length !== 3
      || (method !== 'catalog' && method !== 'transcribe' && method !== 'postProcess' && method !== 'plan' && method !== 'polish')
      || !params || typeof params !== 'object' || Array.isArray(params)) return reply(id)

    const controller = new AbortController()
    const { signal } = controller
    pending.set(id, controller)
    const timer = setTimeout(() => controller.abort(), method === 'transcribe' ? 180_000 : 20_000)
    const finish = (value?: unknown) => {
      if (pending.get(id) !== controller) return
      clearTimeout(timer)
      pending.delete(id)
      reply(id, value)
    }
    signal.addEventListener('abort', () => finish(), { once: true })
    const reject = () => {
      if (!signal.aborted && (method === 'plan' || method === 'polish')) log.warn('Dictation %s failed. Check /api/dictation-refine/plan.', method)
      finish()
    }
    try { void services(method, params, signal).then(finish, reject) }
    catch { reject() }
  }

  child.on('error', error => {
    const code = (error as NodeJS.ErrnoException).code
    fail(code ?? 'spawn error', python && (code === 'ENOENT' || code === 'EACCES') ? 'python' : 'launch')
  })
  child.stdin.on('error', () => fail('input pipe', 'stopped'))
  child.stdout.on('error', () => fail('output pipe', 'stopped'))
  child.stdout.on('data', (chunk: Buffer) => {
    let offset = 0
    while (offset < chunk.length && state !== 'closing' && state !== 'closed') {
      const end = chunk.indexOf(10, offset)
      const part = chunk.subarray(offset, end < 0 ? chunk.length : end)
      size += part.length
      if (state === 'starting' && size > handshakeLimit) return fail('invalid handshake')
      if (size > requestLimit) return fail('request too large')
      chunks.push(part)
      if (end < 0) return
      dispatch(Buffer.concat(chunks, size))
      chunks.length = size = 0
      offset = end + 1
    }
  })
  return stop
}
