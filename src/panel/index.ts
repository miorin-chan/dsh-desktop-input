import { resolveDefaultAcronyms } from '@miorin/cs-ai-acronyms'
import { createPassageRefinement, type RefinementSurface, type VoiceRefinement } from '@miorin/dsh-voice-dictation/refinement'
import { applyPatches, spacedAcronymsMorphism, SPACED_ACRONYMS_ID } from '@miorin/text-morphisms/core'
import { localize } from './labels.js'

// The native editor owns selection, undo and delivery. Its NSRange and JS offsets both count UTF-16 units.
const catalogue = resolveDefaultAcronyms({ extraLayers: [{ source: 'workspace', entries: ['DSH'] }] })
function refine(original: string) {
  const started = Date.now()
  const { patches } = spacedAcronymsMorphism(original, { preselect: true }, { resolveRef: () => catalogue })
  const output = applyPatches(original, patches)
  const step = { nodeId: 'merge', morphismId: SPACED_ACRONYMS_ID, before: original, after: output,
    status: output === original ? 'unchanged' : 'applied', patches, meta: [], durationMs: Date.now() - started }
  return { status: 'polished' as const, text: output, trace: { original, output, steps: [step], aborted: false } }
}
const plan: VoiceRefinement = { model: 'rules', refine: async text => refine(text) }

type Replacement = { start: number, length: number, text: string }
let draft = ''
let replacement: Replacement | undefined
const surface: RefinementSurface = {
  readDraft: () => ({ text: draft }),
  replace(text, { start, end }) {
    replacement = { start, length: end - start, text }
    draft = draft.slice(0, start) + text + draft.slice(end)
    return { kind: 'applied', anchor: { draft, fragment: text, start, end: start + text.length } }
  },
}
const history = createPassageRefinement(() => surface, () => {})

function result() {
  const edits = history.read()?.diff?.flatMap((edit, index) => edit.kind !== 'edit' ? [] : [{
    index, title: edit.restored ? `${edit.before} → ${edit.after}` : `${edit.after} → ${edit.before}`,
  }]) ?? []
  return { edits, replacement }
}

function sync(text: string) {
  replacement = undefined
  draft = text
  history.sync()
  return result()
}

function merge(text: string, start: number, length: number) {
  sync(text)
  const original = text.slice(start, start + length)
  const outcome = refine(original)
  if (outcome.text !== original) {
    const target = surface.replace(outcome.text, { start, end: start + length })
    if (target.kind === 'applied') history.attach({ plan, original, outcome, showing: 'refined' }, target)
  }
  return result()
}

function toggle(text: string, index: number) {
  if (text !== draft) return sync(text) // Never apply an old menu index to a new draft.
  replacement = undefined
  history.toggle(index)
  return result()
}

Object.assign(globalThis, { desktopInput: { localize, sync, merge, toggle } })
