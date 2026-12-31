import { RecordingError, VoiceRuntime, type RefinementOutcome, type SpeechCatalog, type SpeechRemoteResult,
  type VoicePostProcessOptions, type VoiceRecordingHandle, type VoiceRefinement } from '@miorin/dsh-voice-dictation'
import { voiceMessages } from '@miorin/dsh-voice-dictation/react'
import type { PanelGlossary } from '../host/glossary.js'
import { labelsFor, resolveLanguage, type Labels, type Language } from './labels.js'
import { connectPanel } from './transport.js'

declare global {
  interface Window {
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
  cloudProviderName = provider?.location === 'cloud' ? provider.name?.trim() || provider.id : undefined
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
const { mac, native, reply } = connectPanel(window)
export { mac, native }
export const voiceShortcut = mac ? '⇧⌘D' : 'Ctrl+Shift+D'

export function getGlossary(signal: AbortSignal) {
  return native<PanelGlossary | null>('glossary', {}, signal)
}

export function glossaryVersion(signal: AbortSignal) {
  return native<string | null>('glossaryVersion', {}, signal)
}

// A pending macOS permission sheet may outlive its capture. Tag callbacks by recording.
let recording = 0
let draw: (() => void) | undefined
export function observeMeter(listener: () => void) {
  draw = listener
  return () => { if (draw === listener) draw = undefined }
}
let live: { token: number; level: number; interrupted: () => void } | undefined
let cloudProviderName: string | undefined
let duration = 120
function recordingFailure(error: unknown): never {
  const reason = error instanceof Error ? error.message : String(error)
  switch (reason) {
    case 'empty': case 'permission': case 'deviceMissing': case 'cancelled': case 'interrupted': throw new RecordingError(reason)
    default: throw new RecordingError('unavailable')
  }
}

function capture(): VoiceRecordingHandle {
  const token = ++recording
  return {
    async start(onInterrupt) {
      live = { token, level: 0, interrupted: () => onInterrupt?.(new RecordingError('interrupted')) }
      const messages = currentMessages()
      const cloud = cloudProviderName === undefined ? '' : [messages.cloud, cloudProviderName].filter(Boolean).join(' · ')
      await native('start', { token, cloud, duration, detail: currentLabels().cloud, start: messages.start, cancel: messages.cancel })
        .catch(recordingFailure)
    },
    amplitude: () => live?.token === token ? live.level : 0,
    async stop() {
      const bytes = await native<string>('stop', { token }).catch(recordingFailure)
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

function stepTitle(id: string) {
  const labels = currentLabels()
  if (id === 'spaced-acronyms') return labels.merge
  if (id === 'chinese-numerals') return labels.numerals
  if (id === 'dictation-corrections') return labels.corrections
  return id
}

runtime.setRefinementPlan(async (_, signal) => {
  const plan = await native<Omit<VoiceRefinement, 'refine' | 'stepTitle'> | null>('plan', {}, signal)
  if (!plan || signal.aborted) return
  return {
    ...plan, model: stepTitle(plan.model),
    stepTitle: id => id === 'llm-polish' ? plan.model : stepTitle(id),
    async refine(text, stop, trigger, selection) {
      const result = await native<RefinementOutcome>('polish',
        { text, trigger, revision: plan.revision, ...(selection !== undefined ? { selection } : {}) },
        AbortSignal.any([signal, stop]))
      if ('notice' in result) {
        if (result.notice === 'skippedAcronyms') return { ...result, notice: currentLabels().skipped }
        if (result.notice === 'correctionsTimeout' || result.notice === 'correctionsFailed') {
          return { ...result, notice: currentLabels()[result.notice] }
        }
      }
      return result
    },
  }
})

/** A `posted` draft reached the app without proof that it was inserted. */
export type Outcome = 'inserted' | 'posted'
/** A `compatible` destination confirms only the window and accepts a single line. */
export type Destination = {
  generation: number
  name: string
  compatible: boolean
  singleLine?: boolean
  problem: '' | 'permission' | 'unsupported' | 'hidden' | 'protected' | 'changed' | 'uncertain' | 'manual'
}
export function listen(
  binding: (value: Destination) => void,
  hide: () => void,
  blur: () => void,
  onLocale: (language: Language) => void,
  onOpen: (options: { canDictate: boolean; forceDictate: boolean }) => void,
  onShortcut: (role: 'toggle' | 'dictation') => void,
) {
  window.desktopInput = { reply, signal(type, value) {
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
