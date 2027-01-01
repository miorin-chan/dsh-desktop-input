import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { createPassageRefinement, insertTranscript, type DraftRange, type DictationAction } from '@miorin/dsh-voice-dictation'
import { currentAutoDictate, currentLabels, currentLanguage, listen, mac, native, runtime, startAutoDictation,
  voiceShortcut, type Destination, type Outcome } from './bridge.js'
import { CaptureRow, Plus, Up, VoiceActivity, VoiceTrigger, useVoiceDictation } from './controls.js'
import { useGlossary } from './glossary.js'
import { INLINE_TERM_REVIEW_CSS } from '@miorin/text-morphisms/react'
import { labelsFor, type Language } from './labels.js'
import { localPlan } from './local.js'
import css from './panel.css'

// Mirrors the native single-line check, which has the final say.
const lineBreak = /[\u0000-\u001f\u0085\u2028\u2029]/u

document.head.appendChild(document.createElement('style')).textContent = css + INLINE_TERM_REVIEW_CSS

function Composer() {
  const editor = useRef<HTMLTextAreaElement>(null)
  const card = useRef<HTMLElement>(null)
  const marking = useRef(false)
  const replacing = useRef(false)
  const mounted = useRef(false)
  const [language, setLanguage] = useState<Language>(currentLanguage)
  const t = labelsFor(language)
  const [draft, setDraft] = useState('')
  const [binding, setDestination] = useState<Destination>({ generation: 0, name: '', compatible: false, problem: '' })
  const { generation, name, compatible, problem } = binding
  const singleLine = compatible || binding.singleLine === true
  const [note, hint] = useState<'' | 'unchanged' | 'copied' | 'copyFailed'>('')
  const [manual, setManual] = useState<DictationAction>()
  const [composing, setComposing] = useState(false)
  const [sending, setSending] = useState(false)
  const [wrapped, setWrapped] = useState(false)
  const [editorShown, setEditorShown] = useState(false)
  const [pendingClose, setPendingClose] = useState(false)
  const submitting = useRef(false)
  const openEpoch = useRef(0)
  const [session, setSession] = useState<number>()
  const returnKey = useRef<{ generation: number; draft: string } | null>(null)
  const field = () => editor.current!
  const read = () => editor.current?.value ?? ''
  const range = () => ({ start: field().selectionStart, end: field().selectionEnd })
  async function copy(text: string) {
    const epoch = openEpoch.current
    const result = await native<unknown>('copy', { text }).catch(() => 'failed')
    if (!mac && epoch === openEpoch.current) hint(result === 'failed' ? 'copyFailed' : 'copied')
  }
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
  function clearDraft() {
    if (marking.current || !editor.current) return
    const area = field()
    if (!area.value) return
    area.focus({ preventScroll: true })
    area.setSelectionRange(0, area.value.length)
    // Keep one WebKit undo transaction so Command+Z restores the deleted draft.
    if (!document.execCommand('delete', false) && area.value) {
      area.setRangeText('', 0, area.value.length, 'end')
    }
    setPendingClose(false)
    setDraft(area.value)
    hint('')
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
    singleLine,
    getDraft: read, getRange: range, insertText: replace, onCancel: () => {
      setPendingClose(false)
      field().focus()
    },
    copyText: text => { void copy(text) },
  })
  const current = useRef(voice)
  current.current = voice
  const state = voice.state
  const action = state.phase === 'idle' ? state.action : undefined
  const localActive = !!manual && !action && !voice.expanded
  const busy = voice.busy || state.phase === 'review' || action?.kind === 'busy' || manual?.kind === 'busy'
  const glossary = useGlossary({
    editor, draft, revision: openEpoch, session, t,
    paused: composing || sending || pendingClose || busy || voice.expanded || !!manual?.review || !!action?.review,
    replaceDraft(text) {
      if (marking.current || submitting.current || read() !== draft) return false
      hint('')
      return replace(text, { start: 0, end: draft.length }).kind === 'inserted'
    },
  })
  const present = !!draft.trim()
  const destination = compatible ? `${name} · ${t.unconfirmed}` : name
  const ready = singleLine ? t.compatibleReady : t.ready
  const multiline = singleLine && lineBreak.test(draft)
  const copyResult = note === 'copied' || note === 'copyFailed'
  const notice = multiline ? (compatible ? 'multiline' : 'singleLine') : note
  const canInsert = generation > 0 && !busy && !composing && !sending && present && !multiline
  const compactVoice = voice.expanded && !draft && !editorShown && state.phase !== 'review'
  const reviewing = !!manual?.review || !!action?.review || glossary.expanded
  const compact = !problem && !notice && !glossary.notice && !reviewing && (voice.expanded ? compactVoice : !wrapped)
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
    if (voice.expanded || problem || notice || glossary.notice || reviewing) return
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
      const multiline = area.scrollHeight > 32 || (root.clientWidth > 0 && area.clientWidth < 100)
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
  }, [draft, voice.expanded, problem, notice, glossary.notice, reviewing, action?.kind, name, compatible, language])
  useLayoutEffect(() => {
    if (voice.expanded || (action && action.kind !== 'selection')) local.clear()
  }, [local, action, voice.expanded])
  const onShortcutRef = useRef<(role: 'toggle' | 'dictation') => void>(() => {})
  onShortcutRef.current = role => {
    if (glossary.expanded) glossary.close()
    if (role === 'dictation') {
      setPendingClose(false)
      if (state.phase === 'recording') {
        void voice.stop()
      } else if (state.phase === 'idle') {
        if (action?.kind === 'busy' || manual?.kind === 'busy') void native('beep')
        else if (!marking.current && !submitting.current && voice.available) void voice.start()
        else void native('beep')
      } else if (state.phase === 'notice') {
        voice.cancel()
        if (!marking.current && !submitting.current && voice.available) void voice.start()
      } else if (state.phase === 'review') {
        void native('beep')
      }
      return
    }
    if (state.phase === 'recording') {
      setPendingClose(true)
      void voice.stop()
    } else if (state.phase === 'requesting') {
      if (!read().trim()) {
        setPendingClose(false)
        voice.cancel()
        void native('close')
      } else {
        setPendingClose(true)
        voice.cancel()
      }
    } else if (state.phase === 'transcribing' || state.phase === 'refining'
      || action?.kind === 'busy' || manual?.kind === 'busy') {
      setPendingClose(true)
    } else if (state.phase === 'review') {
      void native('beep')
    } else if (state.phase === 'notice') {
      if (!read().trim() && state.reason !== 'failed') {
        setPendingClose(false)
        voice.cancel()
        void native('close')
      } else {
        void native('beep')
      }
    } else if (!read().trim()) {
      setPendingClose(false)
      void native('close')
    } else {
      void submitOrBeep()
    }
  }
  useLayoutEffect(() => {
    if (!pendingClose) return
    if (state.phase === 'recording' || state.phase === 'requesting'
      || state.phase === 'transcribing' || state.phase === 'refining'
      || action?.kind === 'busy' || manual?.kind === 'busy' || read() !== draft) return
    setPendingClose(false)
    if (state.phase === 'notice' || state.phase === 'review') void native('beep')
    else if (!read().trim()) void native('close')
    else void submitOrBeep()
  }, [pendingClose, state, action?.kind, manual?.kind, generation, draft, composing, sending])
  useLayoutEffect(() => {
    const root = card.current!
    const resize = () => {
      // The viewport starts at one row. Use the screen's work area to avoid a height feedback loop.
      const area = field()
      const available = Math.min(640, window.screen.availHeight ? window.screen.availHeight - 32 : 640)
      const other = root.offsetHeight - area.offsetHeight
      area.style.maxHeight = `${Math.max(36, Math.min(336, available - other))}px`
      void native('size', { height: root.offsetHeight })
    }
    const observer = new ResizeObserver(resize)
    observer.observe(root)
    window.addEventListener('resize', resize)
    listen(next => { setDestination(next); hint('') }, () => {
      openEpoch.current += 1
      setSession(undefined)
      setPendingClose(false)
      returnKey.current = null
      const active = current.current
      active.cancel()
      active.clearAction()
      local.review(false)
      setSending(false)
    }, () => {
      if (current.current.state.phase === 'recording') current.current.cancel()
    }, setLanguage, ({ canDictate, forceDictate }) => {
      const epoch = ++openEpoch.current
      setSession(epoch)
      returnKey.current = null
      setPendingClose(false)
      const area = field()
      const end = area.value.length
      area.setSelectionRange(end, end)
      if (forceDictate) {
        if (!marking.current && !submitting.current && current.current.available
          && !current.current.busy && !current.current.expanded) {
          if (current.current.state.phase === 'notice') current.current.cancel()
          void current.current.start()
        }
        return
      }
      const eligible = () => openEpoch.current === epoch && !marking.current && !submitting.current && !read().trim()
        && current.current.available && !current.current.busy && !current.current.expanded
      if (canDictate && currentAutoDictate() && eligible()) {
        void startAutoDictation(eligible, () => current.current.start())
      }
    }, role => onShortcutRef.current(role))
    void native('ready', { title: currentLabels().title })
    return () => { observer.disconnect(); window.removeEventListener('resize', resize) }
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
    if (glossary.expanded) glossary.close()
    const command = await native<string>('menu', { paste: t.paste, close: t.close, merge: t.merge,
      ready: `${generation ? ready + ' · ' : ''}${voiceShortcut} ${voice.messages.start}`,
      sample: t.sample, copy: t.copy, empty: !read().trim() })
    if (command === 'copy') void copy(read())
    if (command === 'merge') merge()
    if (command === 'sample' && !read()) replace(t.sample, { start: 0, end: 0 })
  }
  async function submit(): Promise<boolean> {
    if (!canInsert || submitting.current || marking.current || read() !== draft) return false
    submitting.current = true
    setSending(true)
    try {
      const outcome = await native<Outcome | null>('insert', { text: draft, generation }).catch(() => null)
      if (!outcome || marking.current || read() !== draft) return false
      current.current.clearAction()
      local.clear()
      hint('')
      const area = field()
      if (outcome === 'posted') {
        // Nothing proves that the text arrived, so Command+Z must still bring the draft back.
        // WebKit records that undo step only while the field is editable.
        area.readOnly = false
        clearDraft()
        return true
      }
      area.value = ''
      setDraft('')
      area.focus({ preventScroll: true })
      return true
    } finally {
      submitting.current = false
      setSending(false)
    }
  }
  async function submitOrBeep() {
    if (submitting.current) return
    if (!read().trim()) { void native('close'); return }
    if (!canInsert || marking.current || read() !== draft) {
      void native('beep')
      return
    }
    const ok = await submit()
    if (!ok) void native('beep')
  }
  const onKeyDownCaptureRef = useRef<(event: KeyboardEvent) => void>(() => {})
  onKeyDownCaptureRef.current = event => {
    if (event.isComposing || event.keyCode === 229 || marking.current) return
    if (event.key === 'Escape' && !event.repeat && !event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey) {
      setPendingClose(false)
    }
    if (event.key === 'Enter' && (event.repeat || (glossary.expanded && event.target === editor.current && !event.shiftKey))) {
      if (glossary.expanded) returnKey.current = null
      event.preventDefault()
      event.stopPropagation()
    }
  }
  const onKeyDownRef = useRef<(event: KeyboardEvent) => void>(() => {})
  onKeyDownRef.current = event => {
    if (event.isComposing || event.keyCode === 229 || marking.current) return
    if (event.metaKey === mac && event.ctrlKey !== mac && event.shiftKey && !event.altKey && event.code === 'KeyD') {
      event.preventDefault()
      if (event.repeat || sending) return
      setPendingClose(false)
      if (state.phase === 'recording') void voice.stop()
      else if (state.phase === 'idle' && !busy && voice.available) void voice.start()
      return
    }
    if (event.key === 'Escape' && !event.defaultPrevented && !event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey) {
      event.preventDefault()
      if (event.repeat || sending) return
      setPendingClose(false)
      if (glossary.expanded) { glossary.close(); return }
      if (manual?.review) { local.review(false); field().focus({ preventScroll: true }); return }
      if (action?.review) { voice.review(false); field().focus({ preventScroll: true }); return }
      if (voice.expanded) {
        if (state.phase === 'refining') voice.keepOriginal()
        else voice.cancel()
        return
      }
      if (localActive && manual?.kind === 'busy') { void local.apply(); return }
      if (action?.kind === 'busy') { voice.apply(); return }
      if (read()) { clearDraft(); return }
      void native('close')
    }
  }
  useLayoutEffect(() => {
    const capture = (event: KeyboardEvent) => onKeyDownCaptureRef.current(event)
    const bubble = (event: KeyboardEvent) => onKeyDownRef.current(event)
    window.addEventListener('keydown', capture, true)
    window.addEventListener('keydown', bubble)
    return () => {
      window.removeEventListener('keydown', capture, true)
      window.removeEventListener('keydown', bubble)
    }
  }, [])
  return <main ref={card} className={compact ? (hideEditor ? 'compact active' : 'compact') : state.phase} onMouseDown={event => {
    if (event.button === 0 && event.target instanceof Element && event.target.matches('main, .tools, .space, .capture, .wave, .wave line')) void native('drag')
  }}>
    <div className={glossary.review ? 'editor reviewing' : 'editor'} aria-hidden={glossary.review ? true : undefined}>
      <textarea aria-label={t.draft} placeholder={t.placeholder} ref={editor} spellCheck={false} rows={1} readOnly={sending}
        tabIndex={hideEditor || glossary.review ? -1 : undefined}
        autoCorrect="off" autoCapitalize="off" autoComplete="off" onInput={() => {
          openEpoch.current += 1
          if (!replacing.current) { setPendingClose(false); setDraft(read()); hint('') }
        }}
        onBlur={() => { returnKey.current = null }}
        onCompositionStart={() => { openEpoch.current += 1; setPendingClose(false); returnKey.current = null; marking.current = true; setComposing(true) }}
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
          if (!glossary.expanded && !event.nativeEvent.isComposing && pending?.generation === generation && pending.draft === draft) void submit()
        }} />
    </div>
    {problem ? <div className="note issue" role="status" data-problem={problem}>
      <span>{t[problem]}</span>
      {mac && problem === 'permission' && <button onClick={() => void native('permission')}>{t.settings}</button>}
      {present && <button onClick={() => void copy(read())}>{t.copy}</button>}
    </div> : notice && <div className="note" role="status" data-notice={notice}>{t[notice]}</div>}
    {(problem || multiline) && copyResult && <div className="note" role="status" data-notice={note}>{t[note]}</div>}
    {glossary.notice && <div className="note" role="status" data-notice={glossary.notice}>{t[glossary.notice]}</div>}
    {glossary.review}
    <div className="tools">
      {voice.expanded ? state.phase === 'recording' ? <CaptureRow voice={voice} /> : <VoiceActivity voice={voice} /> : <>
        <button className="round" aria-label={t.more} title={t.more} data-action="more" onMouseDown={e => e.preventDefault()} onClick={more}><Plus size={18} /></button>
        <div className="space" />
        {name && <div className="destination" title={destination}><bdi>{name}</bdi>{compatible && <span>{` · ${t.unconfirmed}`}</span>}</div>}
        <div className="activity">
          {glossary.trigger}
          <VoiceTrigger voice={localActive ? { ...voice, state: { phase: 'idle', action: manual },
            toggleEdit: local.toggle, review: local.review, apply: local.apply } : voice} />
        </div>
      </>}
      <button className="round send" aria-label={t.insert} title={problem ? t[problem] : `${destination || t.insert} · ${ready}`} data-action="insert"
        onMouseDown={e => e.preventDefault()} disabled={!canInsert || glossary.expanded} onClick={submit}><Up size={16} /></button>
    </div>
  </main>
}
createRoot(document.body.appendChild(document.createElement('div'))).render(<Composer />)
