import { resolveDefaultAcronyms } from '@miorin/cs-ai-acronyms'
import type { VoiceRefinement } from '@miorin/dsh-voice-dictation/refinement'
import { applyPatches, spacedAcronymsMorphism, SPACED_ACRONYMS_ID } from '@miorin/text-morphisms/core'

// An explicit local command remains available even with voice and model processing disabled.
const catalogue = resolveDefaultAcronyms({ extraLayers: [{ source: 'workspace', entries: ['DSH'] }] })
export function refine(original: string) {
  const started = Date.now()
  const { patches } = spacedAcronymsMorphism(original, { preselect: true }, { resolveRef: () => catalogue })
  const output = applyPatches(original, patches)
  const step = { nodeId: 'merge', morphismId: SPACED_ACRONYMS_ID, before: original, after: output,
    status: output === original ? 'unchanged' : 'applied', patches, meta: [], durationMs: Date.now() - started }
  return { status: 'polished' as const, text: output, trace: { original, output, steps: [step], aborted: false } }
}
export const localPlan = (model: string): VoiceRefinement => ({ model, refine: async text => refine(text) })
