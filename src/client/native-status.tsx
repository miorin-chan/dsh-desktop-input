import { StateDot, type StateDotState } from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import { KnobRow } from '@miorin/dsh-plugin-knobs-ui'
import { useEffect, useState, type ReactNode } from 'react'
import { isNativeStatus, STATUS_PATH, type NativeStatus } from '../status'
import type { NS } from './labels'

type Status = NativeStatus | { state: 'checking' | 'unreachable' }
type Transport = { fetch?(input: string, init: RequestInit): Promise<Response> }

async function readStatus(signal: AbortSignal): Promise<Status> {
  // As in DSH Connection, the carrier resolves document-relative routes against its own mount.
  const transport = (globalThis as { __DSH_TRANSPORT__?: Transport }).__DSH_TRANSPORT__
  const path = STATUS_PATH.slice(1)
  const init: RequestInit = { method: 'GET', credentials: 'same-origin', cache: 'no-store', signal }
  try {
    const response = await (transport?.fetch ? transport.fetch(path, init) : globalThis.fetch(path, init))
    if (response.ok) {
      const value: unknown = await response.json()
      if (isNativeStatus(value)) return value
    }
  } catch {
    // The Host may be offline or restarting. Never expose transport diagnostics in settings.
  }
  return { state: 'unreachable' }
}

function useNativeStatus(): Status {
  const [status, setStatus] = useState<Status>({ state: 'checking' })
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined
    let request: AbortController | undefined
    const cancel = () => {
      clearTimeout(timer)
      request?.abort()
    }
    const refresh = () => {
      const controller = new AbortController()
      request = controller
      // A carrier may complete after abort. Only the active request can schedule its successor.
      const finish = (next: Status) => {
        if (controller.signal.aborted) return
        clearTimeout(timer)
        request = undefined
        setStatus(next)
        timer = setTimeout(refresh, next.state === 'starting' ? 1000 : 3000)
      }
      timer = setTimeout(() => {
        finish({ state: 'unreachable' })
        controller.abort()
      }, 5000)
      void readStatus(controller.signal).then(finish)
    }
    const updateVisibility = () => {
      cancel()
      if (!document.hidden) refresh()
      else setStatus({ state: 'checking' })
    }
    updateVisibility()
    document.addEventListener('visibilitychange', updateVisibility)
    return () => {
      document.removeEventListener('visibilitychange', updateVisibility)
      cancel()
    }
  }, [])
  return status
}

export function NativeStatusRow({ t }: PropsLocale<typeof NS>) {
  const status = useNativeStatus()
  const row = (state: StateDotState, title: string, description?: ReactNode) => (
    <KnobRow role="status" aria-atomic="true" title={title} indicator={<StateDot state={state} />} description={description} />
  )
  switch (status.state) {
    case 'checking': return row('ongoing', t('checking'))
    case 'unreachable': return row('warning', t('unreachable'), t('retrying'))
    case 'web': return row('idle', t('web'), t('desktopRequired'))
    case 'unsupported': return row('idle', t('unsupported', { platform: status.platform, arch: status.arch }), t('desktopRequired'))
    case 'starting': return row('ongoing', t('starting'))
    case 'ready': {
      const { accessibility, microphone, shortcuts } = status.capabilities
      const limited = !accessibility || microphone === 'denied' || microphone === 'unavailable' || shortcuts === 'limited'
      return row(limited ? 'warning' : 'done', t('ready'), <>
        {t(accessibility ? 'accessGranted' : 'accessRequired')}<br />
        {t(`microphone_${microphone}`)}<br />
        {t(`shortcuts_${shortcuts}`)}
      </>)
    }
    case 'failed': {
      const retry = status.reason === 'launch' || status.reason === 'timeout' || status.reason === 'stopped'
      return row('error', t(`failure_${status.reason}`), <>
        {t(retry ? 'restart' : 'reinstall')}<br />
        {t('expected', { component: `${status.package}@${status.version}` })}
      </>)
    }
  }
}
