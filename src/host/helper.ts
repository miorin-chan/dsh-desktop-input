import { spawn } from 'node:child_process'
import type { Logger } from '@deepseek-ai/cordis'

/** Keep the Host responsive while AppKit starts. The stdin pipe is also the parent's lifetime signal. */
export function startHelper(executable: string, args: string[], log: Pick<Logger, 'info' | 'warn'>,
  startupMs = 15_000, shutdownMs = 1_500) {
  const child = spawn(executable, args, { stdio: ['pipe', 'pipe', 'ignore'] })
  let state: 'starting' | 'ready' | 'closing' | 'closed' = 'starting'
  let reply = ''
  let force: NodeJS.Timeout | undefined
  const deadline = setTimeout(() => fail('startup timeout'), startupMs)
  const closed = new Promise<void>(resolve => {
    child.once('close', (code, signal) => {
      clearTimeout(deadline)
      clearTimeout(force)
      if (state !== 'closing') log.warn('Native input stopped unexpectedly (%s). Re-enable to retry.', signal ?? code)
      state = 'closed'
      resolve()
    })
  })

  function stop() {
    if (state === 'starting' || state === 'ready') {
      state = 'closing'
      clearTimeout(deadline)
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
  child.on('error', error => fail((error as NodeJS.ErrnoException).code ?? 'spawn error'))
  child.stdin.on('error', () => fail('input pipe'))
  child.stdout.on('error', () => fail('output pipe'))
  child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
    if (state === 'closing' || state === 'closed') return
    reply += chunk
    if (!'READY\n'.startsWith(reply)) return fail('invalid handshake')
    if (reply === 'READY\n') {
      clearTimeout(deadline)
      state = 'ready'
      log.info('Native input ready (pid %d)', child.pid)
    }
  })
  return stop
}
