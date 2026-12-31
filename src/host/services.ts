import type { Context } from '@deepseek-ai/cordis'
import type { HostConnectionHandle as Connection } from '@deepseek-ai/dsh-client-connection'
import { CHINESE_NUMERALS_ID, SPACED_ACRONYMS_ID, validatePipelineSpec } from '@miorin/text-morphisms/core'
import {
  encodeWave,
  type RefinementOutcome, type SpeechCatalog, type SpeechProviderView, type SpeechRemoteResult, type SpeechTranscript,
} from '@miorin/dsh-voice-dictation'
import { glossaryBridge, type PanelGlossary } from './glossary.ts'

type Params = Record<string, unknown>
type PostProcess = { smartOmitPeriod: boolean; sentenceSeparator: 'inline' | 'newline' }
type Plan = { revision: number; model: string; automatic: boolean; termsEnabled: boolean }
type Passage = { revision: number; trigger: 'manual' | 'auto'; text: string; selection?: boolean }
type Result = SpeechRemoteResult<SpeechCatalog | SpeechTranscript> | PostProcess | Plan | null | RefinementOutcome | PanelGlossary | string
const methods = ['catalog', 'transcribe', 'postProcess', 'plan', 'polish', 'glossary', 'glossaryVersion'] as const
type ServiceMethod = typeof methods[number]
export type Services = (method: ServiceMethod, params: Params, signal: AbortSignal) => Promise<Result>

export function isServiceMethod(value: unknown): value is ServiceMethod {
  return methods.some(method => method === value)
}

// These optional services can be withdrawn and replaced while a recording is in progress.
type SpeechSpec = { provider: { info: Pick<SpeechProviderView, 'id' | 'location'> }; language: string; audio: Uint8Array }
interface SpeechService {
  snapshot(): Pick<SpeechCatalog, 'providers' | 'selection'>
  resolve(input: { providerId: string; language: string; audio: Uint8Array }): SpeechSpec
  transcribe(spec: SpeechSpec, signal: AbortSignal): Promise<SpeechTranscript>
  prepare?(providerId: string): void
}

function exact(params: Params, ...keys: string[]) {
  if (Object.keys(params).length !== keys.length || !keys.every(key => Object.hasOwn(params, key))) {
    throw new TypeError('Invalid parameters')
  }
}

function catalog(ctx: Pick<Context, 'get'>, service: SpeechService): SpeechCatalog {
  const controller: { catalog(): SpeechCatalog } | undefined = ctx.get('speechController')
  const limits = controller?.catalog()
  const maxAudioBytes = Math.min(limits?.maxAudioBytes ?? Infinity, 4 * 1024 * 1024)
  const maxDurationSeconds = Math.min(limits?.maxDurationSeconds ?? Infinity, 120)
  if (!Number.isSafeInteger(maxAudioBytes) || maxAudioBytes < 46 || !(maxDurationSeconds >= 1)) throw new RangeError()
  const { providers, selection: { providerId, language } } = service.snapshot()
  return {
    providers: providers.map(({ id, name, location, languages, preparation }) => ({
      id, name, location, languages, preparation: { phase: preparation.phase },
    })),
    selection: { providerId, language }, maxAudioBytes, maxDurationSeconds,
  }
}

// Compare the canonical PCM format against the shared encoder, allowing only lengths to vary.
const wave = Buffer.from(encodeWave(new Float32Array()))
function decode(encoded: string, limits: SpeechCatalog) {
  if (encoded.length > 4 * Math.ceil(limits.maxAudioBytes / 3)) return
  const bytes = Buffer.from(encoded, 'base64')
  const pcmBytes = bytes.length - wave.length
  if (pcmBytes < 2 || pcmBytes % 2 || pcmBytes > limits.maxDurationSeconds * 32000
    || bytes.length > limits.maxAudioBytes || bytes.toString('base64') !== encoded
    || !bytes.subarray(0, 4).equals(wave.subarray(0, 4)) || !bytes.subarray(8, 40).equals(wave.subarray(8, 40))
    || bytes.readUInt32LE(4) !== bytes.length - 8 || bytes.readUInt32LE(40) !== pcmBytes) return
  return bytes
}

const speechFailures = new Set(['sign-in-required', 'api-key-invalid', 'rate-limited', 'quota-exceeded',
  'service-unavailable', 'invalid-audio', 'timeout', 'service-error'])
function failure(code: string): SpeechRemoteResult<never> {
  return { ok: false, error: { code, message: code } }
}

function destination(catalog: SpeechCatalog) {
  const { providerId, language } = catalog.selection
  const provider = catalog.providers.find(p => p.id === providerId)
  if (provider && (provider.location === 'cloud' || provider.location === 'host-local')
    && ['ready', 'standby', 'waking'].includes(provider.preparation.phase)) {
    return { providerId, language, location: provider.location, name: provider.name,
      hint: provider.languages.includes(language) ? language : 'auto' }
  }
}

function speechBridge(ctx: Pick<Context, 'get'>) {
  let selected: ReturnType<typeof destination>
  return async (method: 'catalog' | 'transcribe', params: Params, signal: AbortSignal): Promise<SpeechRemoteResult<SpeechCatalog | SpeechTranscript>> => {
    if (method === 'catalog') {
      exact(params)
      selected = undefined
    } else exact(params, 'providerId', 'language', 'audioBase64')
    try {
      const service: SpeechService | undefined = ctx.get('speechToText')
      if (!service) return failure('service-unavailable')
      const current = catalog(ctx, service)
      const target = destination(current)
      if (method === 'catalog') {
        selected = target
        if (target) {
          // Overlap model loading with capture. Only the refinement host knows which models are eligible.
          const connection: Connection | undefined = ctx.get('connection')
          if (connection) void route(connection, AbortSignal.timeout(3000), { action: 'wake' }).catch(() => {})
          const provider = current.providers.find(p => p.id === target.providerId)
          if (provider?.location === 'host-local' && provider.preparation.phase === 'standby') {
            try {
              const pending: unknown = service.prepare?.(target.providerId)
              if (pending && typeof (pending as PromiseLike<unknown>).then === 'function') {
                void Promise.resolve(pending).catch(() => {})
              }
            } catch { /* best-effort prewarm */ }
          }
        }
        return { ok: true, value: current }
      }
      // Require all three to agree: what the UI saw, the pinned request, and the live Host.
      if (!target || !selected || selected.location !== target.location || selected.name !== target.name || selected.hint !== target.hint
        || target.providerId !== selected.providerId || target.language !== selected.language
        || target.providerId !== params.providerId || target.language !== params.language) return failure('service-unavailable')
      const audio = typeof params.audioBase64 === 'string' && decode(params.audioBase64, current)
      if (!audio) return failure('speech/invalid-audio')
      const spec = service.resolve({ audio, providerId: target.providerId, language: target.language })
      if (spec.provider.info.id !== target.providerId || spec.provider.info.location !== target.location || spec.language !== target.hint) {
        return failure('service-unavailable')
      }
      signal.throwIfAborted()
      const { text, audioSeconds, inferenceSeconds } = await service.transcribe(spec, signal)
      signal.throwIfAborted()
      return { ok: true, value: { text, audioSeconds, inferenceSeconds } }
    } catch (error) {
      signal.throwIfAborted()
      const code = error && typeof error === 'object' && 'code' in error ? error.code : undefined
      return failure(typeof code === 'string' && speechFailures.has(code) ? code : 'service-error')
    }
  }
}

function passage(params: Params): Passage {
  const hasSelection = Object.hasOwn(params, 'selection')
  if (hasSelection) exact(params, 'revision', 'trigger', 'text', 'selection')
  else exact(params, 'revision', 'trigger', 'text')
  const { revision, trigger, text, selection } = params
  if (typeof revision !== 'number' || !Number.isSafeInteger(revision) || revision < 0
    || (trigger !== 'manual' && trigger !== 'auto') || typeof text !== 'string' || !text.trim() || text.length > 65_536
    || (hasSelection && typeof selection !== 'boolean')) {
    throw new TypeError('Invalid passage')
  }
  return typeof selection === 'boolean' ? { revision, trigger, text, selection } : { revision, trigger, text }
}

// Only fixed in-process operations. No network fallback, ambient session or workspace.
async function route(connection: Connection, signal: AbortSignal, body?: Passage | { action: 'wake' }) {
  signal.throwIfAborted()
  const page = !body ? 'plan' : 'action' in body ? 'local-models' : 'polish'
  const request = new Request(`http://localhost/api/dictation-refine/${page}`, {
    signal, cache: 'no-store', redirect: 'error',
    ...(body && { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify('action' in body ? body : { ...body, desktop: true }) }),
  })
  return connection.createSharedFetchHandler('/api').fetch(request, connection.browserPeer)
}

async function readPlan(connection: Connection, signal: AbortSignal) {
  const response = await route(connection, AbortSignal.any([signal, AbortSignal.timeout(2000)]))
  if (response.status === 404) return null
  if (!response.ok) throw new Error(`Dictation plan unavailable (${response.status})`)
  const { revision, preferences } = await response.json()
  const { mode, timeoutMs, smartOmitPeriod, sentenceSeparator, pipeline, dictationCorrections = true } = preferences ?? {}
  const spec = validatePipelineSpec(pipeline)
  if (!spec.ok || !Number.isSafeInteger(revision) || revision < 0 || !['raw', 'manual', 'auto'].includes(mode)
    || typeof dictationCorrections !== 'boolean'
    || !Number.isInteger(timeoutMs) || timeoutMs < 500 || timeoutMs > 15000
    || typeof smartOmitPeriod !== 'boolean' || !['inline', 'newline'].includes(sentenceSeparator)) {
    throw new TypeError('Invalid dictation plan')
  }
  const postProcess: PostProcess = { smartOmitPeriod, sentenceSeparator }
  const steps = spec.value.nodes.filter(node => node.enabled)
  if (mode === 'raw' || (!steps.length && !dictationCorrections)) return { postProcess }
  const names = steps.flatMap(({ morphismId, config: { target, provider, model, terms } }) => {
    if (morphismId === SPACED_ACRONYMS_ID || morphismId === CHINESE_NUMERALS_ID) return []
    if (morphismId !== 'llm-polish') throw new TypeError('Unknown dictation step')
    if (typeof terms !== 'boolean') throw new TypeError('Invalid dictation terms setting')
    if (target === 'apple') return 'Apple Intelligence'
    if (typeof model !== 'string' || !model.trim()) throw new TypeError('Invalid dictation model')
    if (target === 'local') return model
    if (target === 'provider' && typeof provider === 'string' && provider.trim()) return `${provider} / ${model}`
    throw new TypeError('Invalid dictation provider')
  })
  const model = (names.length ? names : steps.map(node => node.morphismId)).join(' → ') || 'dictation-corrections'
  const plan: Plan = { revision, model, automatic: mode === 'auto', termsEnabled: steps.some(node => node.config.terms === true) }
  return { postProcess, plan, timeoutMs }
}

function count(value: unknown) {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : 0
}

async function polish(connection: Connection, body: Passage, signal: AbortSignal, timeoutMs: number): Promise<RefinementOutcome> {
  const timeout = AbortSignal.timeout(timeoutMs + 500)
  const stop = AbortSignal.any([signal, timeout])
  try {
    const response = await route(connection, stop, body)
    if (response.status === 409) return { status: 'stale' }
    const data = response.ok && await response.json()
    stop.throwIfAborted()
    if (data?.status === 'timeout' || data?.status === 'cancelled') return { status: data.status }
    if (!['polished', 'unchanged'].includes(data?.status) || typeof data.text !== 'string' || !data.text.trim()) return { status: 'failed' }
    const details = { termCount: count(data.termCount), exampleCount: count(data.exampleCount),
      ...(data.modelFallback === 'timeout' ? { notice: 'correctionsTimeout' }
        : data.modelFallback === 'failed' ? { notice: 'correctionsFailed' }
        : data.skippedAcronyms ? { notice: 'skippedAcronyms' } : {}) }
    if (data.text === body.text) return { status: 'unchanged', ...details }
    const items = Array.isArray(data.items) ? data.items.filter((item: Params) =>
      typeof item?.before === 'string' && typeof item.after === 'string').map(({ before, after }: Params) => ({ before, after })) : []
    const trace = data.trace
    return { status: 'polished', text: data.text, items, ...details,
      ...(trace?.original === body.text && trace.output === data.text && Array.isArray(trace.steps) && { trace }) }
  } catch {
    return { status: signal.aborted ? 'cancelled' : timeout.aborted ? 'timeout' : 'failed' }
  }
}

export function createServices(ctx: Pick<Context, 'get'>): Services {
  const speech = speechBridge(ctx)
  const glossary = glossaryBridge()
  return async (method, params, signal) => {
    signal.throwIfAborted()
    if (method === 'catalog' || method === 'transcribe') return speech(method, params, signal)
    if (!isServiceMethod(method)) throw new TypeError('Unknown request')
    const body = method === 'polish' ? passage(params) : exact(params)
    const connection: Connection | undefined = ctx.get('connection')
    if (method === 'glossary' || method === 'glossaryVersion') {
      return connection ? glossary(connection, method === 'glossaryVersion', signal) : null
    }
    const current = connection && await readPlan(connection, signal)
    signal.throwIfAborted()
    if (method === 'postProcess') return current?.postProcess ?? null
    if (!body) return current?.plan ?? null
    if (!connection || !current?.plan || current.plan.revision !== body.revision || (body.trigger === 'auto' && !current.plan.automatic)) {
      return { status: 'stale' }
    }
    return polish(connection, body, signal, current.timeoutMs)
  }
}
