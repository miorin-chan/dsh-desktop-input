import { StateDot, type StateDotState } from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import { fetchBridge } from '@miorin/dsh-http-bridge/client'
import { KnobRow } from '@miorin/dsh-plugin-knobs-ui'
import { useEffect, useState, type ReactNode } from 'react'
import { isNativeStatus, STATUS_PATH, type NativeStatus } from '../status'
import type { NS } from './labels'

type Status = NativeStatus | { state: 'checking' | 'unreachable' }

async function readStatus(signal: AbortSignal): Promise<Status> {
  // As in DSH Connection, the carrier resolves document-relative routes against its own mount.
  const path = STATUS_PATH.slice(1)
  try {
    const response = await fetchBridge(path, { method: 'GET', signal })
    if (response.ok) {
      const value: unknown = await response.json()
      if (isNativeStatus(value)) return value
    }
  } catch {
    // The Host may be offline or restarting. Never expose transport diagnostics in settings.
  }
  return { state: 'unreachable' }
}

export function useNativeStatus(): Status {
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

const platformNames = { darwin: 'macOS', win32: 'Windows', linux: 'Linux' } as const

function repair({ reason, platform }: Extract<NativeStatus, { state: 'failed' }>) {
  switch (reason) {
    case 'launch': case 'timeout': case 'stopped': return 'restart'
    case 'python': case 'gtk': case 'webkitgtk': case 'webview2': return 'installRuntime'
    case 'display': return platform === 'win32' ? 'openWindows' : 'openDesktop'
    case 'missing': case 'mismatch': case 'invalid': case 'panel': case 'protocol': return 'reinstall'
  }
}

export function NativeStatusRow({ t, status }: PropsLocale<typeof NS> & { status: Status }) {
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
      const { platform, capabilities: { accessibility, microphone, shortcuts, session } } = status
      const limited = !accessibility || microphone === 'denied' || microphone === 'unavailable'
        || shortcuts === 'limited' || shortcuts === 'unsupported'
      const desktop = session === 'x11' ? 'Linux · X11' : session === 'wayland' ? 'Linux · Wayland' : platformNames[platform]
      return row(limited ? 'warning' : 'done', `${t('ready')} · ${desktop}`, <>
        {t(accessibility ? `access_${platform}` : `noAccess_${platform}`)}<br />
        {t(microphone === 'unavailable' && platform === 'linux' ? 'linuxAudio' : `microphone_${microphone}`)}<br />
        {t(shortcuts === 'unsupported' && session === 'x11' ? 'x11Shortcuts' : `shortcuts_${shortcuts}`)}<br />
        {t(`entry_${platform}`)}
      </>)
    }
    case 'failed': {
      return row('error', t(`failure_${status.reason}`), <>
        {t(repair(status))}<br />
        {t('expected', { component: `${status.package}@${status.version}` })}
      </>)
    }
  }
}
