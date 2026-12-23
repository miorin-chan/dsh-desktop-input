import { resolveDefaultAcronyms } from '@miorin/cs-ai-acronyms'
import { createVoiceDictation, VoiceRuntime } from '@miorin/dsh-voice-dictation'
import { createMorphismRegistry, createSpacedAcronymsDefinition, runPipeline } from '@miorin/text-morphisms/core'
import { localize } from './labels.js'

// Only static markup is parsed. All draft content and suggested edits are plain text.
document.body.innerHTML = `
<style>
  :root { color-scheme: light dark; font: 13px system-ui; --line: color-mix(in srgb, CanvasText 16%, transparent) }
  body { margin: 12px; background: Canvas; color: CanvasText }
  main { border: 1px solid var(--line); border-radius: 18px; padding: 12px; display: grid; gap: 8px }
  main:focus-within { border-color: color-mix(in srgb, CanvasText 34%, transparent) }
  textarea { font: 16px/24px system-ui; border: 0; outline: none; background: transparent;
    color: inherit; resize: none; padding: 0 4px; margin: 0; height: 72px; min-width: 0 }
  section { display: flex; gap: 6px; align-items: center; min-width: 0; overflow-x: auto; min-height: 32px }
  button { font: inherit; white-space: nowrap; cursor: pointer; background: transparent; border: 1px solid var(--line);
    border-radius: 16px; padding: 5px 11px; color: inherit }
  button:hover { background: color-mix(in srgb, CanvasText 9%, Canvas) }
  button:focus-visible { outline: 2px solid -webkit-focus-ring-color; outline-offset: -2px }
  #insert { background: CanvasText; color: Canvas; margin-left: auto }
  #insert:disabled { opacity: .42; cursor: default }
  #changes { width: 0; flex: auto }
  #changes button { font-size: 12px; border: none; text-decoration: underline dotted; text-underline-offset: 4px }
  output { display: block; margin: 7px 8px 0; font-size: 12px; opacity: .8 }
</style>
<main>
  <textarea spellcheck="false" autocorrect="off" autocapitalize="off"></textarea>
  <section><button id="merge"></button><section id="changes"></section><button id="insert" disabled></button></section>
</main>
<output role="status"></output>`

const draft = document.querySelector('textarea')!
const merge = document.querySelector<HTMLButtonElement>('#merge')!
const changes = document.querySelector<HTMLElement>('#changes')!
const insert = document.querySelector<HTMLButtonElement>('#insert')!
const status = document.querySelector('output')!
const definition = createSpacedAcronymsDefinition()
const registry = createMorphismRegistry([definition])
const view = resolveDefaultAcronyms({ extraLayers: [{ source: 'workspace', entries: ['DSH'] }] })
const runtime = new VoiceRuntime(() => { throw Error('Audio is not available') })
const voice = createVoiceDictation(runtime, () => ({
  workspaceId: 'sample',
  getDraft: () => draft.value,
  getRange: () => ({ start: draft.selectionStart, end: draft.selectionEnd }),
  insertText(text, range) {
    // These are edits to an existing selection. Never add dictation spacing on either side.
    draft.setRangeText(text, range.start, range.end, 'select')
    return { kind: 'inserted', text: draft.value, inserted: text, start: range.start, end: range.start + text.length }
  },
  refinement: {
    model: 'rules',
    async refine(text, signal) {
      const trace = await runPipeline(text, {
        version: 1, nodes: [{ id: 'merge', morphismId: definition.id, enabled: true, config: {} }],
      }, registry, { signal, scopeId: 'sample', resolveRef: (kind, id) =>
        kind === 'acronyms' && id === 'active' ? view : undefined })
      return { status: 'polished', text: trace.output, trace }
    },
  },
}))

type Destination = { id: string, commit(text: string): void }
let labels: ReturnType<typeof localize>
let destination: Destination | undefined
let composing = false
let processing = false

function update() {
  const empty = !draft.value.trim()
  merge.disabled = empty || composing || processing
  insert.disabled = merge.disabled || !destination
}

voice.subscribe(() => {
  changes.replaceChildren()
  const state = voice.getSnapshot()
  if (state.phase !== 'idle') return
  state.action?.diff?.forEach((edit, index) => {
    if (edit.kind !== 'edit') return
    const button = document.createElement('button')
    button.textContent = edit.restored ? `${edit.before} → ${edit.after}` : `${edit.after} → ${edit.before}`
    button.title = labels.review
    button.onclick = () => {
      if (composing || processing) return
      voice.toggleEdit(index)
      draft.focus()
    }
    changes.append(button)
  })
})

async function refine() {
  if (merge.disabled) return
  processing = true
  update()
  try {
    if (draft.selectionStart === draft.selectionEnd) draft.select()
    voice.select()
    await voice.apply()
  } finally {
    processing = false
    update()
    draft.focus()
  }
}

draft.addEventListener('compositionstart', () => { composing = true; update() })
draft.addEventListener('compositionend', () => { composing = false; voice.sync(); update() })
draft.oninput = () => { if (!composing) voice.sync(); update() }
document.onmousedown = event => { if (event.target instanceof HTMLButtonElement) event.preventDefault() }
merge.onclick = refine
insert.onclick = () => {
  if (insert.disabled || !destination) return
  const target = destination
  destination = undefined
  update()
  target.commit(draft.value)
}
draft.onkeydown = event => {
  if (event.key !== 'Enter' || event.shiftKey || event.altKey || event.metaKey || event.ctrlKey
    || event.defaultPrevented || composing || event.isComposing || event.keyCode === 229) return
  event.preventDefault()
  if (!event.repeat) insert.click()
}

function bind(target: Destination) {
  destination = target
  status.value = labels.ready
  update()
  draft.focus()
}

function invalidate(id: string) {
  if (destination?.id !== id) return
  destination = undefined
  status.value = `${labels.stale} · ${labels.select}`
  update()
}

// Invoked only by the native helper's hidden self-test, in the same WebView as the actual panel.
async function exercise() {
  draft.value = '🌿打开 D S H 的 A P I。\n后'
  draft.setSelectionRange(2, draft.value.indexOf('\n'))
  await refine()
  if (draft.value !== '🌿打开 DSH 的 API。\n后') throw Error('Selection failed')
  draft.value = draft.value.replace('DSH', '项目')
  draft.dispatchEvent(new Event('input'))
  const edits = changes.querySelectorAll('button')
  if (edits.length !== 1) throw Error('Review missing')
  edits[0].click()
  if (draft.value !== '🌿打开 项目 的 A P I。\n后') throw Error('Review failed')
  draft.dispatchEvent(new CompositionEvent('compositionstart'))
  draft.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }))
  draft.dispatchEvent(new CompositionEvent('compositionend'))
  if (!destination) throw Error('Enter escaped composition')
  const current = destination
  invalidate('old')
  if (insert.disabled) throw Error('Old notification disabled a new selection')
  invalidate(current.id)
  if (!insert.disabled || draft.value !== '🌿打开 项目 的 A P I。\n后') throw Error('Invalidation failed')
  bind(current)
  draft.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', metaKey: true }))
  if (!destination) throw Error('Modified Enter committed')
  draft.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }))
}

Object.assign(window, { desktopInput: {
  start(languages: string[]) {
    labels = localize(languages)
    draft.setAttribute('aria-label', labels.draft)
    draft.value = labels.sample
    merge.textContent = labels.merge
    insert.textContent = labels.insert + ' ↑'
    return { title: labels.title, receiver: labels.receiver, select: labels.select }
  },
  bind, invalidate,
  result(accepted: boolean) {
    if (destination) return // An older reply cannot replace a new binding.
    status.value = `${accepted ? labels.inserted : labels.stale} · ${labels.select}`
  },
  exercise,
} })
