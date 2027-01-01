import { useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { applyPatches } from '@miorin/text-morphisms/core'
import { InlineTermReview } from '@miorin/text-morphisms/react'
import { getGlossary, glossaryVersion } from './bridge.js'
import type { Labels } from './labels.js'
import { compileGlossary, moveIgnored, moveOffset, type Suggestion } from './terms.js'

interface Options {
  editor: RefObject<HTMLTextAreaElement | null>
  draft: string
  revision: RefObject<number>
  session: number | undefined
  paused: boolean
  replaceDraft(text: string): boolean
  t: Labels
}

type Glossary = { version: string; scan: ReturnType<typeof compileGlossary> }
type Request = 'refresh' | 'open' | 'apply'

export function useGlossary({ editor, draft, revision, session, paused, replaceDraft, t }: Options) {
  const cache = useRef<Glossary>(undefined)
  const request = useRef<AbortController>(undefined)
  const timer = useRef<number>(undefined)
  const previous = useRef<number>(undefined)
  const ignored = useRef<{ text: string; items: readonly Suggestion[] }>({ text: '', items: [] })
  const [items, show] = useState<Suggestion[]>([])
  const [preview, setPreview] = useState<{ text: string; selected: Set<number> }>()
  // A synchronous edit can render before the layout effect clears the previous ranges.
  const selected = preview?.text === draft ? preview.selected : undefined
  const [checking, setChecking] = useState(false)
  const [notice, notify] = useState<'termsChanged' | 'termsUnavailable'>()
  const keyboardOpen = useRef(false)
  const expanded = !!selected || checking

  function close() {
    request.current?.abort()
    setChecking(false)
    setPreview(undefined)
    editor.current?.focus({ preventScroll: true })
  }

  function scan(scope: Glossary) {
    const skipped = new Map(ignored.current.items.map(item => [item.start, item]))
    show(scope.scan(draft).filter(item => {
      const prior = skipped.get(item.start)
      return !prior || prior.end !== item.end || prior.to !== item.to
    }))
  }

  function apply(area: HTMLTextAreaElement) {
    const changes = items.filter(item => selected?.has(item.start)).map(item => ({ ...item, preselect: true }))
    const next = applyPatches(draft, changes)
    const { selectionStart, selectionEnd, selectionDirection, scrollTop } = area
    // One editor operation keeps the batch together in WebKit / WebView2 undo history.
    if (!replaceDraft(next)) { notify('termsUnavailable'); return }
    area.setSelectionRange(moveOffset(selectionStart, changes), moveOffset(selectionEnd, changes), selectionDirection)
    area.scrollTop = scrollTop
    ignored.current = { text: next, items: moveIgnored(ignored.current.items, draft, next, changes) }
  }

  // A late version check must not commit after any edit (including edit + undo),
  // a focus change to another target, a new recording, or dismissal of the preview.
  async function check(intent: Request) {
    window.clearTimeout(timer.current)
    request.current?.abort()
    const controller = request.current = new AbortController()
    const { signal } = controller
    const epoch = revision.current
    const stale = () => signal.aborted || epoch !== revision.current || editor.current?.value !== draft
    if (intent !== 'refresh') setChecking(true)
    notify(undefined)
    try {
      const known = cache.current
      const version = known && await glossaryVersion(signal)
      if (stale()) return
      if (known && version === known.version) {
        if (intent === 'refresh') scan(known)
        if (intent === 'open') {
          editor.current?.blur()
          setPreview({ text: draft, selected: new Set(items.filter(item => item.preselect !== false).map(item => item.start)) })
        }
        if (intent === 'apply') { apply(editor.current!); close() }
        return
      }
      if (intent !== 'refresh') {
        setPreview(undefined)
        setChecking(false)
        notify('termsChanged')
        editor.current?.focus({ preventScroll: true })
      }
      show([])
      cache.current = undefined
      ignored.current = { text: draft, items: [] }
      const data = version === null ? null : await getGlossary(signal)
      if (stale() || !data) return
      cache.current = { version: data.version, scan: compileGlossary(data.rules, data.baseEnabled) }
      scan(cache.current)
    } catch {
      if (stale()) return
      cache.current = undefined
      show([])
      notify('termsUnavailable')
      if (intent !== 'refresh') close()
    } finally {
      if (!signal.aborted && intent !== 'refresh') setChecking(false)
    }
  }

  useLayoutEffect(() => {
    const opening = previous.current !== session
    previous.current = session
    const last = ignored.current
    ignored.current = { text: draft, items: moveIgnored(last.items, last.text, draft) }
    setPreview(undefined)
    setChecking(false)
    notify(undefined)
    const active = session !== undefined && !paused
    // Keep the toolbar width stable while typing around an existing match. Large
    // pastes and the IPC version check both wait for a pause in editing.
    if (active && !opening && items.length && cache.current && draft.length <= 4096) scan(cache.current)
    else if (items.length) show([])
    if (active && opening) void check('refresh')
    else if (active && draft.trim()) timer.current = window.setTimeout(() => void check('refresh'), 180)
    return () => { window.clearTimeout(timer.current); request.current?.abort() }
  }, [draft, session, paused])

  function toggle(item: Suggestion, checked: boolean) {
    const next = new Set(selected)
    if (checked) next.add(item.start)
    else next.delete(item.start)
    setPreview({ text: draft, selected: next })
  }

  function ignore(item: Suggestion) {
    ignored.current.items = [...ignored.current.items, item]
    toggle(item, false)
    show(items.filter(m => m !== item))
    if (items.length === 1) close()
  }

  const title = `${t.terms} · ${items.length}`
  const trigger = items.length > 0 && <button type="button" className="terms" data-action="glossary"
    title={title} aria-label={title} aria-expanded={!!selected} aria-busy={checking} aria-controls={selected ? 'term-review' : undefined}
    onMouseDown={e => e.preventDefault()} onClick={event => {
      if (expanded) return close()
      keyboardOpen.current = event.detail === 0
      void check('open')
    }}>
    {checking ? <i className="dot" aria-hidden="true" /> : <svg viewBox="0 0 20 20" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="1.6"
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M2 14 6.5 3 11 14M4 10h5M11 9l2.2 2.2L18 5.5M2 17h9" />
    </svg>}{items.length}
  </button>
  const review = selected && <section id="term-review" data-glossary="" aria-label={title} aria-busy={checking}>
    <InlineTermReview text={draft} items={items} disabled={checking} autoFocus={keyboardOpen.current}
      previousLabel={t.previousTerm} nextLabel={t.nextTerm}
      isSelected={item => selected.has(item.start)} onToggle={toggle}>
      {item => <>
        <button type="button" data-action="glossary-ignore" disabled={checking} onClick={() => ignore(item)}>{t.ignoreTerm}</button>
        <div className="term-actions">
          <button type="button" data-action="glossary-close" onClick={close}>{t.close}</button>
          <button type="button" data-action="glossary-apply" disabled={!selected.size || checking}
            onClick={() => void check('apply')}>{t.applyTerms} · {selected.size}</button>
        </div>
      </>}
    </InlineTermReview>
  </section>
  return { trigger, review, expanded, close, notice }
}
