import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { createPassageRefinement, insertTranscript, type DraftRange, type DictationAction } from '@miorin/dsh-voice-dictation'
import { labels as t, listen, locale, native, runtime, type Binding } from './bridge.js'
import { CaptureRow, Plus, Target, Up, VoiceActivity, VoiceTrigger, useVoiceDictation } from './controls.js'
import { localPlan } from './local.js'
import css from './panel.css'

document.documentElement.lang = locale
document.head.appendChild(document.createElement('style')).textContent = css

function Composer() {
  const editor = useRef<HTMLTextAreaElement>(null)
  const card = useRef<HTMLElement>(null)
  const marking = useRef(false)
  const replacing = useRef(false)
  const [draft, setDraft] = useState('')
  const [binding, bind] = useState<Binding>()
  const [feedback, hint] = useState('')
  const [manual, setManual] = useState<DictationAction>()
  const [composing, setComposing] = useState(false)
  const [sending, setSending] = useState(false)
  const [wrapped, setWrapped] = useState(false)
  const submitting = useRef(false)
  const field = () => editor.current!
  const read = () => editor.current?.value ?? ''
  const range = () => ({ start: field().selectionStart, end: field().selectionEnd })
  function replace(text: string, selection: DraftRange) {
    if (marking.current || !editor.current) return { kind: 'blocked' as const }
    const result = insertTranscript(read(), text, selection)
    if (result.kind === 'inserted') {
      const area = field()
      area.focus({ preventScroll: true })
      const end = area.value.length - (result.text.length - result.end)
      area.setSelectionRange(result.start, end)
      // Keep one WebKit undo transaction for a replacement. The fallback also works offscreen.
      // The synchronous input event fires before the shared review has rebased its anchor.
      replacing.current = true
      try {
        if (!document.execCommand('insertText', false, result.inserted)) {
          area.setRangeText(result.inserted, result.start, end, 'end')
        }
      } finally { replacing.current = false }
      setDraft(area.value)
      if (area.value !== result.text) return { kind: 'blocked' as const }
    }
    return result
  }
  const local = useMemo(() => createPassageRefinement(() => ({
    readDraft: () => ({ text: read() }), isLocked: () => marking.current,
    replace(text, span) {
      const result = replace(text, span)
      return result.kind === 'inserted' ? { kind: 'applied', anchor: {
        draft: result.text, fragment: result.inserted, start: result.start, end: result.end,
      } } : { kind: 'failed' }
    },
  }), setManual), [])
  const voice = useVoiceDictation({
    runtime, locale, scopeKey: 'desktop', editorRef: editor, disabled: composing || sending,
    getDraft: read, getRange: range, insertText: replace, onCancel: () => field().focus(),
    copyText: text => { void native('copy', { text }) },
  })
  const current = useRef(voice)
  current.current = voice
  const state = voice.state
  const action = state.phase === 'idle' ? state.action : undefined
  const localActive = !!manual && !action && !voice.expanded
  const busy = voice.busy || state.phase === 'review' || action?.kind === 'busy'
  const bound = binding?.state === 'bound'
  const canInsert = bound && !busy && !composing && !sending && !!draft.trim()
  const note = binding?.state === 'stale' ? t.stale : feedback
  const compact = !wrapped && !voice.expanded && !note && !manual?.review && !action?.review

  useLayoutEffect(() => {
    const area = field()
    area.style.height = 'auto'
    area.style.height = `${Math.min(336, area.scrollHeight)}px`
    local.sync()
  }, [draft, local, compact, state.phase, action?.kind])
  useLayoutEffect(() => {
    if (voice.expanded || note || manual?.review || action?.review) return
    const root = card.current!
    const area = field()
    // Measure the same field at its single-row width, including any new selection tools.
    const measure = () => {
      if (area.value.includes('\n')) { setWrapped(true); return }
      const initial = root.className
      const height = area.style.height
      const top = area.scrollTop
      root.className = 'compact'
      area.style.height = 'auto'
      const multiline = area.scrollHeight > 32
      area.style.height = height
      root.className = initial
      area.scrollTop = top
      setWrapped(multiline)
    }
    measure()
    const resize = new ResizeObserver(measure)
    resize.observe(root.querySelector('.activity')!)
    window.addEventListener('resize', measure)
    return () => { resize.disconnect(); window.removeEventListener('resize', measure) }
  }, [draft, voice.expanded, note, manual?.review, action?.review, action?.kind])
  useLayoutEffect(() => {
    if (voice.expanded || (action && action.kind !== 'selection')) local.clear()
  }, [local, action, voice.expanded])
  useLayoutEffect(() => {
    const observer = new ResizeObserver(() => void native('size', { height: card.current!.offsetHeight }))
    observer.observe(card.current!)
    listen(next => { bind(next); hint('') }, () => {
      const active = current.current
      active.cancel()
      active.clearAction()
      local.review(false)
      setSending(false)
    }, () => {
      if (current.current.state.phase === 'recording') current.current.cancel()
    })
    void native('ready', { title: t.title, receiver: t.receiver, select: t.select, close: t.close })
    return () => observer.disconnect()
  }, [local])

  function merge() {
    if (marking.current || busy || !read().trim()) return
    voice.clearAction()
    const selection = range()
    local.clear()
    local.select(selection.start === selection.end ? { start: 0, end: read().length } : selection,
      () => ({ plan: localPlan(t.merge) }))
    void local.apply().then(() => { if (local.read()?.kind === 'unchanged') hint(t.unchanged) })
  }
  async function more() {
    const command = await native<string>('menu', { paste: t.paste, close: t.close, merge: t.merge,
      ready: `${t.ready} · ⇧⌘D ${voice.messages.start}`, sample: t.sample, target: t.target, empty: !read().trim() })
    if (command === 'merge') merge()
    if (command === 'sample' && !read()) replace(t.sample, { start: 0, end: 0 })
  }
  async function submit() {
    if (!canInsert || submitting.current || marking.current || !binding || read() !== draft) return
    submitting.current = true
    setSending(true)
    try {
      const applied = await native<boolean>('insert', { text: draft, generation: binding.generation })
      if (!applied || marking.current || read() !== draft) return
      current.current.clearAction()
      local.clear()
      field().value = ''
      setDraft('')
      hint('')
      field().focus({ preventScroll: true })
    } finally {
      submitting.current = false
      setSending(false)
    }
  }
  return <main ref={card} className={compact ? 'compact' : state.phase} onMouseDown={event => {
    if (event.button === 0 && event.target instanceof HTMLElement && event.target.matches('main, .tools, .space')) void native('drag')
  }} onKeyDownCapture={event => {
    if (event.key === 'Enter' && event.repeat && !event.nativeEvent.isComposing && event.keyCode !== 229 && !marking.current) {
      event.preventDefault()
      event.stopPropagation()
    }
  }} onKeyDown={event => {
    if (event.nativeEvent.isComposing || event.keyCode === 229 || marking.current) return
    if (event.metaKey && event.shiftKey && !event.ctrlKey && !event.altKey && event.code === 'KeyD') {
      event.preventDefault()
      if (event.repeat || sending) return
      if (state.phase === 'recording') void voice.stop()
      else if (state.phase === 'idle' && !busy && voice.available) void voice.start()
      return
    }
    if (event.key === 'Escape' && !event.defaultPrevented && !voice.expanded && !manual?.review && !action?.review) {
      event.preventDefault()
      if (action?.kind === 'busy') voice.apply()
      else void native('close')
    }
  }}>
    <div className="editor">
      <textarea aria-label={t.draft} placeholder={t.placeholder} ref={editor} spellCheck={false} rows={1} readOnly={sending}
        autoCorrect="off" autoCapitalize="off" autoComplete="off" onInput={() => {
          if (!replacing.current) { setDraft(read()); hint('') }
        }}
        onCompositionStart={() => { marking.current = true; setComposing(true) }}
        onCompositionEnd={() => { marking.current = false; setComposing(false); setDraft(read()) }}
        onKeyDown={event => {
          if (event.key !== 'Enter' || event.nativeEvent.isComposing || event.keyCode === 229 || marking.current ||
            event.shiftKey || event.metaKey || event.altKey || event.ctrlKey) return
          event.preventDefault()
          if (event.repeat) return
          if (state.phase === 'recording') void voice.stop()
          else void submit()
        }} />
    </div>
    {note && <div className="note" role="status">{note}</div>}
    <div className="tools">
      {voice.expanded ? state.phase === 'recording' ? <CaptureRow voice={voice} /> : <VoiceActivity voice={voice} /> : <>
        <button className="round" aria-label={t.more} title={t.more} data-action="more" onMouseDown={e => e.preventDefault()} onClick={more}><Plus size={18} /></button>
        {!bound && binding &&
        <button className="target" title={t.select} aria-label={t.select} data-action="bind"
          onMouseDown={e => e.preventDefault()} onClick={() => void native('bind')}>
          <Target size={16} /><span>{t.select}</span>
        </button>}
        <div className="space" />
        <div className="activity">
          <VoiceTrigger voice={localActive ? { ...voice, state: { phase: 'idle', action: manual },
            toggleEdit: local.toggle, review: local.review, apply: local.apply } : voice} />
        </div>
      </>}
      <button className="round send" aria-label={t.insert} title={`${t.insert} · ${t.ready}`} data-action="insert"
        onMouseDown={e => e.preventDefault()} disabled={!canInsert} onClick={submit}><Up size={16} /></button>
    </div>
  </main>
}
createRoot(document.body.appendChild(document.createElement('div'))).render(<Composer />)
