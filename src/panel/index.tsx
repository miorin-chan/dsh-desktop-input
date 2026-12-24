import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { createPassageRefinement, insertTranscript, type DraftRange, type DictationAction } from '@miorin/dsh-voice-dictation'
import { canStartDictation, currentAutoDictate, currentLabels, currentLanguage, listen, native, runtime, type Destination } from './bridge.js'
import { CaptureRow, Plus, Up, VoiceActivity, VoiceTrigger, useVoiceDictation } from './controls.js'
import { labelsFor, type Language } from './labels.js'
import { localPlan } from './local.js'
import css from './panel.css'

document.head.appendChild(document.createElement('style')).textContent = css

function Composer() {
  const editor = useRef<HTMLTextAreaElement>(null)
  const card = useRef<HTMLElement>(null)
  const marking = useRef(false)
  const replacing = useRef(false)
  const mounted = useRef(false)
  const [language, setLanguage] = useState<Language>(currentLanguage)
  const t = labelsFor(language)
  const [draft, setDraft] = useState('')
  const [{ generation, name, problem }, setDestination] = useState<Destination>({ generation: 0, name: '', problem: '' })
  const [note, hint] = useState<'' | 'unchanged'>('')
  const [manual, setManual] = useState<DictationAction>()
  const [composing, setComposing] = useState(false)
  const [sending, setSending] = useState(false)
  const [wrapped, setWrapped] = useState(false)
  const [editorShown, setEditorShown] = useState(false)
  const submitting = useRef(false)
  const openEpoch = useRef(0)
  const returnKey = useRef<{ generation: number; draft: string } | null>(null)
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
    runtime, locale: language, scopeKey: 'desktop', editorRef: editor, disabled: composing || sending,
    getDraft: read, getRange: range, insertText: replace, onCancel: () => field().focus(),
    copyText: text => { void native('copy', { text }) },
  })
  const current = useRef(voice)
  current.current = voice
  const state = voice.state
  const action = state.phase === 'idle' ? state.action : undefined
  const localActive = !!manual && !action && !voice.expanded
  const busy = voice.busy || state.phase === 'review' || action?.kind === 'busy'
  const present = !!draft.trim()
  const canInsert = generation > 0 && !busy && !composing && !sending && present
  const compactVoice = voice.expanded && !draft && !editorShown && state.phase !== 'review'
  const compact = !problem && !note && !manual?.review && !action?.review && (voice.expanded ? compactVoice : !wrapped)
  const hideEditor = compact && compactVoice

  useLayoutEffect(() => {
    document.documentElement.lang = language
    if (mounted.current) void native('title', { title: labelsFor(language).title })
    else mounted.current = true
  }, [language])
  useLayoutEffect(() => {
    if (!voice.expanded) setEditorShown(false)
    else if (draft) setEditorShown(true)
  }, [voice.expanded, draft])
  useLayoutEffect(() => {
    if (hideEditor) return
    const area = field()
    const top = area.scrollTop
    area.style.height = 'auto'
    area.style.height = `${Math.min(336, area.scrollHeight)}px`
    area.scrollTop = top
    local.sync()
  }, [draft, local, compact, hideEditor, state.phase, action?.kind])
  useLayoutEffect(() => {
    if (voice.expanded || problem || note || manual?.review || action?.review) return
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
  }, [draft, voice.expanded, problem, note, manual?.review, action?.review, action?.kind, name, language])
  useLayoutEffect(() => {
    if (voice.expanded || (action && action.kind !== 'selection')) local.clear()
  }, [local, action, voice.expanded])
  useLayoutEffect(() => {
    const observer = new ResizeObserver(() => void native('size', { height: card.current!.offsetHeight }))
    observer.observe(card.current!)
    listen(next => { setDestination(next); hint('') }, () => {
      openEpoch.current += 1
      returnKey.current = null
      const active = current.current
      active.cancel()
      active.clearAction()
      local.review(false)
      setSending(false)
    }, () => {
      if (current.current.state.phase === 'recording') current.current.cancel()
    }, setLanguage, canDictate => {
      const epoch = ++openEpoch.current
      if (!canDictate || !currentAutoDictate() || marking.current || submitting.current) return
      const active = current.current
      if (read().trim() || !active.available || active.busy || active.expanded) return
      void canStartDictation().then(ready => {
        if (!ready || openEpoch.current !== epoch || marking.current || submitting.current) return
        const liveVoice = current.current
        if (read().trim() || !liveVoice.available || liveVoice.busy || liveVoice.expanded) return
        void liveVoice.start()
      })
    })
    void native('ready', { title: currentLabels().title })
    return () => observer.disconnect()
  }, [local])

  function merge() {
    if (marking.current || busy || !read().trim()) return
    voice.clearAction()
    const selection = range()
    local.clear()
    local.select(selection.start === selection.end ? { start: 0, end: read().length } : selection,
      () => ({ plan: localPlan(t.merge) }))
    void local.apply().then(() => { if (local.read()?.kind === 'unchanged') hint('unchanged') })
  }
  async function more() {
    const command = await native<string>('menu', { paste: t.paste, close: t.close, merge: t.merge,
      ready: `${t.ready} · ⇧⌘D ${voice.messages.start}`, sample: t.sample, copy: t.copy, empty: !read().trim() })
    if (command === 'copy') void native('copy', { text: read() })
    if (command === 'merge') merge()
    if (command === 'sample' && !read()) replace(t.sample, { start: 0, end: 0 })
  }
  async function submit() {
    if (!canInsert || submitting.current || marking.current || read() !== draft) return
    submitting.current = true
    setSending(true)
    try {
      const applied = await native<boolean>('insert', { text: draft, generation })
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
  return <main ref={card} className={compact ? (hideEditor ? 'compact active' : 'compact') : state.phase} onMouseDown={event => {
    if (event.button === 0 && event.target instanceof Element && event.target.matches('main, .tools, .space, .capture, .wave, .wave line')) void native('drag')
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
        tabIndex={hideEditor ? -1 : undefined}
        autoCorrect="off" autoCapitalize="off" autoComplete="off" onInput={() => {
          openEpoch.current += 1
          if (!replacing.current) { setDraft(read()); hint('') }
        }}
        onBlur={() => { returnKey.current = null }}
        onCompositionStart={() => { openEpoch.current += 1; returnKey.current = null; marking.current = true; setComposing(true) }}
        onCompositionEnd={() => { marking.current = false; setComposing(false); setDraft(read()) }}
        onKeyDown={event => {
          if (event.key !== 'Enter' || event.nativeEvent.isComposing || event.keyCode === 229 || marking.current ||
            event.shiftKey || event.metaKey || event.altKey || event.ctrlKey) return
          event.preventDefault()
          if (event.repeat) return
          if (state.phase === 'recording') void voice.stop()
          // Keep keyboard focus here through autorepeat. Returning focus on keydown
          // could deliver the next repeated Return to a chat application's Send action.
          else if (canInsert) returnKey.current = { generation, draft }
        }} onKeyUp={event => {
          if (event.key !== 'Enter') return
          const pending = returnKey.current
          returnKey.current = null
          if (!event.nativeEvent.isComposing && pending?.generation === generation && pending.draft === draft) void submit()
        }} />
    </div>
    {problem ? <div className="note issue" role="status" data-problem={problem}>
      <span>{t[problem]}</span>
      {problem === 'permission' && <button onClick={() => void native('permission')}>{t.settings}</button>}
      {present && <button onClick={() => void native('copy', { text: read() })}>{t.copy}</button>}
    </div> : note && <div className="note" role="status">{t[note]}</div>}
    <div className="tools">
      {voice.expanded ? state.phase === 'recording' ? <CaptureRow voice={voice} /> : <VoiceActivity voice={voice} /> : <>
        <button className="round" aria-label={t.more} title={t.more} data-action="more" onMouseDown={e => e.preventDefault()} onClick={more}><Plus size={18} /></button>
        <div className="space" />
        {name && <bdi className="destination" title={name}>{name}</bdi>}
        <div className="activity">
          <VoiceTrigger voice={localActive ? { ...voice, state: { phase: 'idle', action: manual },
            toggleEdit: local.toggle, review: local.review, apply: local.apply } : voice} />
        </div>
      </>}
      <button className="round send" aria-label={t.insert} title={`${name || t.insert} · ${t.ready}`} data-action="insert"
        onMouseDown={e => e.preventDefault()} disabled={!canInsert} onClick={submit}><Up size={16} /></button>
    </div>
  </main>
}
createRoot(document.body.appendChild(document.createElement('div'))).render(<Composer />)
