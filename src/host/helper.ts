import { spawn } from 'node:child_process'
import type { Logger } from '@deepseek-ai/cordis'
import type { Services } from './services.js'

// A 4 MiB WAV expands to 5.34 MiB in base64. Bound both streams, including incomplete lines.
const requestLimit = 6 * 1024 * 1024
const responseLimit = 2 * 1024 * 1024
const maxPending = 8
const ready = Buffer.from('READY')

export type Notify = (event: string, value: unknown) => void

/** Keep the Host responsive while AppKit starts. The stdin pipe is also the parent's lifetime signal. */
export function startHelper(executable: string, args: string[], log: Pick<Logger, 'info' | 'warn'>,
  startupMs = 15_000, shutdownMs = 1_500, services?: Services, onReady?: (notify: Notify) => (() => void) | void) {
  const child = spawn(executable, args, { stdio: ['pipe', 'pipe', 'ignore'] })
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
  const deadline = setTimeout(() => fail('startup timeout'), startupMs)
  const closed = new Promise<void>(resolve => {
    child.once('close', (code, signal) => {
      clearTimeout(deadline)
      clearTimeout(force)
      if (state !== 'closing') log.warn('Native input stopped unexpectedly (%s). Re-enable to retry.', signal ?? code)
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
  function fail(reason: string) {
    if (state === 'closing' || state === 'closed') return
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
    if (state === 'starting') {
      if (!line.equals(ready)) return fail('invalid handshake')
      clearTimeout(deadline)
      state = 'ready'
      log.info('Native input ready (pid %d)', child.pid)
      const release = onReady?.(notify) || undefined
      if (isReady()) cleanupReady = release
      else release?.()
      return
    }
    let request
    try { request = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(line)) }
    catch { return fail('invalid request') }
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
    try { void services(method, params, signal).then(finish, () => finish()) }
    catch { finish() }
  }

  child.on('error', error => fail((error as NodeJS.ErrnoException).code ?? 'spawn error'))
  child.stdin.on('error', () => fail('input pipe'))
  child.stdout.on('error', () => fail('output pipe'))
  child.stdout.on('data', (chunk: Buffer) => {
    let offset = 0
    while (offset < chunk.length && state !== 'closing' && state !== 'closed') {
      const end = chunk.indexOf(10, offset)
      const part = chunk.subarray(offset, end < 0 ? chunk.length : end)
      if (state === 'starting' && !ready.subarray(size, size + part.length).equals(part)) return fail('invalid handshake')
      size += part.length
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
