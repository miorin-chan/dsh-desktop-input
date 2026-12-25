import { RecordingError, VoiceRuntime, type RefinementOutcome, type SpeechCatalog, type SpeechRemoteResult,
  type VoicePostProcessOptions, type VoiceRecordingHandle, type VoiceRefinement } from '@miorin/dsh-voice-dictation'
import { voiceMessages } from '@miorin/dsh-voice-dictation/react'
import { labelsFor, resolveLanguage, type Labels, type Language } from './labels.js'

declare global {
  interface Window {
    webkit: { messageHandlers: { input: { postMessage(value: unknown): Promise<unknown> } } }
    desktopInput: { signal(type: string, value: unknown): void }
    inputLocale?: string
    inputAutoDictate?: boolean
    systemLanguages?: string[]
  }
}

function fallbackLanguages() {
  return [
    ...(Array.isArray(window.systemLanguages) ? window.systemLanguages : []),
    ...(Array.isArray(navigator.languages) ? navigator.languages : []),
    ...(navigator.language ? [navigator.language] : []),
  ]
}

let activeLanguage: Language = resolveLanguage(window.inputLocale, fallbackLanguages())
let autoDictate = window.inputAutoDictate ?? false
export const currentLanguage = (): Language => activeLanguage
export const currentLabels = (): Labels => labelsFor(activeLanguage)
export const currentAutoDictate = (): boolean => autoDictate
const currentMessages = () => voiceMessages(activeLanguage)

let prefetched: SpeechRemoteResult<SpeechCatalog> | undefined
async function loadCatalog() {
  const result = await native<SpeechRemoteResult<SpeechCatalog>>('catalog')
  if (result.ok) duration = result.value.maxDurationSeconds
  const provider = result.ok ? result.value.providers.find(p => p.id === result.value.selection.providerId) : undefined
  cloudProviderName = provider?.location === 'cloud' ? provider.name : ''
  return result
}

export async function startAutoDictation(eligible: () => boolean, start: () => Promise<void>): Promise<void> {
  const result = await loadCatalog().catch(() => undefined)
  const provider = result?.ok ? result.value.providers.find(p => p.id === result.value.selection.providerId) : undefined
  if (!provider || (provider.location !== 'cloud' && provider.location !== 'host-local')
    || !['ready', 'standby', 'waking'].includes(provider.preparation.phase) || !eligible()) return
  prefetched = result
  try { await start() } finally { prefetched = undefined }
}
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
let cloudProviderName = ''
let duration = 120
function capture(): VoiceRecordingHandle {
  const token = ++recording
  return {
    async start(onInterrupt) {
      live = { token, level: 0, interrupted: () => onInterrupt?.(new RecordingError('interrupted')) }
      try {
        const messages = currentMessages()
        const cloud = cloudProviderName ? `${messages.cloud} · ${cloudProviderName}` : ''
        await native('start', { token, cloud, duration, detail: currentLabels().cloud, start: messages.start, cancel: messages.cancel })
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
  catalog() {
    const cached = prefetched
    prefetched = undefined
    return cached ? Promise.resolve(cached) : loadCatalog()
  },
  transcribe: (params, signal) => native('transcribe', params, signal),
})

runtime.setPostProcessPlan(async signal => {
  const prefs = await native<VoicePostProcessOptions | null>('postProcess', {}, signal)
  if (!prefs || signal.aborted) return
  return prefs
})

runtime.setRefinementPlan(async (_, signal) => {
  const plan = await native<Omit<VoiceRefinement, 'refine'> | null>('plan', {}, signal)
  if (!plan || signal.aborted) return
  return {
    ...plan, model: plan.model === 'spaced-acronyms' ? currentLabels().merge : plan.model,
    async refine(text, stop, trigger, selection) {
      const result = await native<RefinementOutcome>('polish',
        { text, trigger, revision: plan.revision, ...(selection !== undefined ? { selection } : {}) },
        AbortSignal.any([signal, stop]))
      if ('notice' in result && result.notice === 'skippedAcronyms') return { ...result, notice: currentLabels().skipped }
      return result
    },
  }
})

/** A `posted` draft reached the app without proof that it was inserted. */
export type Outcome = 'inserted' | 'posted'
/** A `compatible` destination confirms only the window and accepts a single line. */
export type Destination = { generation: number; name: string; compatible: boolean; problem: '' | 'permission' | 'unsupported' | 'hidden' | 'protected' | 'changed' | 'uncertain' | 'manual' }
export function listen(
  binding: (value: Destination) => void,
  hide: () => void,
  blur: () => void,
  onLocale: (language: Language) => void,
  onOpen: (options: { canDictate: boolean; forceDictate: boolean }) => void,
  onShortcut: (role: 'toggle' | 'dictation') => void,
) {
  window.desktopInput = { signal(type, value) {
    const data = value as { token: number; level: number }
    switch (type) {
      case 'binding': binding(value as Destination); break
      case 'hide': hide(); break
      case 'blur': blur(); break
      case 'focus': document.querySelector('textarea')?.focus(); break
      case 'open': {
        document.querySelector('textarea')?.focus()
        const opts = value as { canDictate?: boolean; forceDictate?: boolean } | null
        onOpen({ canDictate: opts?.canDictate === true, forceDictate: opts?.forceDictate === true })
        break
      }
      case 'shortcut':
        if (value === 'toggle' || value === 'dictation') onShortcut(value)
        break
      case 'autoDictate':
        if (typeof value === 'boolean') autoDictate = value
        break
      case 'locale': {
        activeLanguage = resolveLanguage(typeof value === 'string' ? value : null, fallbackLanguages())
        onLocale(activeLanguage)
        break
      }
      case 'level':
        if (live?.token === data.token) { live.level = data.level; draw?.() }
        break
      case 'interrupted': if (live?.token === data.token) live.interrupted(); break
    }
  } }
}
