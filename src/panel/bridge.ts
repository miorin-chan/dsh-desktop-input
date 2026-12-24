import { RecordingError, VoiceRuntime, type RefinementOutcome, type SpeechCatalog, type SpeechRemoteResult,
  type VoiceRecordingHandle, type VoiceRefinement } from '@miorin/dsh-voice-dictation'
import { voiceMessages } from '@miorin/dsh-voice-dictation/react'
import { localize } from './labels.js'

declare global {
  interface Window {
    webkit: { messageHandlers: { input: { postMessage(value: unknown): Promise<unknown> } } }
    desktopInput: { signal(type: string, value: unknown): void }
    inputLocale?: string
  }
}

export const locale = window.inputLocale || navigator.language
export const labels = localize([locale])
const messages = voiceMessages(locale)
let serial = 0
export function native<T = void>(method: string, params: object = {}, signal?: AbortSignal): Promise<T> {
  const id = ++serial
  if (signal?.aborted) return Promise.reject(signal.reason)
  const send = (method: string) => window.webkit.messageHandlers.input.postMessage({ id, method, params: method === 'cancel' ? {} : params })
  const cancel = () => { void send('cancel').catch(() => {}) }
  signal?.addEventListener('abort', cancel, { once: true })
  return send(method).finally(() => signal?.removeEventListener('abort', cancel)) as Promise<T>
}

// A pending macOS permission sheet may outlive its capture. Tag callbacks by recording.
let recording = 0
let draw: (() => void) | undefined
export function observeMeter(listener: () => void) {
  draw = listener
  return () => { if (draw === listener) draw = undefined }
}
let live: { token: number; level: number; interrupted: () => void } | undefined
let cloud = ''
let duration = 120
function capture(): VoiceRecordingHandle {
  const token = ++recording
  return {
    async start(onInterrupt) {
      live = { token, level: 0, interrupted: () => onInterrupt?.(new RecordingError('interrupted')) }
      try {
        await native('start', { token, cloud, duration, detail: labels.cloud, start: messages.start, cancel: messages.cancel })
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error)
        switch (reason) {
          case 'permission': case 'deviceMissing': case 'cancelled': case 'interrupted': throw new RecordingError(reason)
          default: throw new RecordingError('unavailable')
        }
      }
    },
    amplitude: () => live?.token === token ? live.level : 0,
    async stop() {
      const bytes = await native<string>('stop', { token }).catch(() => '')
      return Uint8Array.from(atob(bytes), char => char.charCodeAt(0))
    },
    async dispose() {
      if (live?.token !== token) return
      live = undefined
      await native('discard', { token })
    },
  }
}

export const runtime = new VoiceRuntime(capture)
runtime.attach({
  async catalog() {
    const result = await native<SpeechRemoteResult<SpeechCatalog>>('catalog')
    if (result.ok) duration = result.value.maxDurationSeconds
    const provider = result.ok ? result.value.providers.find(p => p.id === result.value.selection.providerId) : undefined
    cloud = provider?.location === 'cloud' ? `${messages.cloud} · ${provider.name}` : ''
    return result
  },
  transcribe: (params, signal) => native('transcribe', params, signal),
})

runtime.setRefinementPlan(async (_, signal) => {
  const plan = await native<Omit<VoiceRefinement, 'refine'> | null>('plan', {}, signal)
  if (!plan || signal.aborted) return
  return {
    ...plan, model: plan.model === 'spaced-acronyms' ? labels.merge : plan.model,
    async refine(text, stop, trigger) {
      const result = await native<RefinementOutcome>('polish', { text, trigger, revision: plan.revision }, AbortSignal.any([signal, stop]))
      if ('notice' in result && result.notice === 'skippedAcronyms') return { ...result, notice: labels.skipped }
      return result
    },
  }
})

export function listen(binding: (value: number) => void, hide: () => void, blur: () => void) {
  window.desktopInput = { signal(type, value) {
    const data = value as { token: number; level: number }
    switch (type) {
      case 'binding': binding(value as number); break
      case 'submit': {
        const button = document.querySelector<HTMLButtonElement>('[data-action=insert]')
        if (button && button.dataset.generation === String(value)) button.click()
        break
      }
      case 'hide': hide(); break
      case 'blur': blur(); break
      case 'focus': document.querySelector('textarea')?.focus(); break
      case 'level':
        if (live?.token === data.token) { live.level = data.level; draw?.() }
        break
      case 'interrupted': if (live?.token === data.token) live.interrupted(); break
    }
  } }
}
