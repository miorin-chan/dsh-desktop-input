import { useLayoutEffect, useRef, useState, type RefObject } from 'react'
import type { VoiceGlossaryService } from '@miorin/dsh-voice-dictation'
import { currentLabels, getGlossary, glossaryVersion, runtime } from './bridge.js'
import { compileGlossary } from './terms.js'

interface Options {
  editor: RefObject<HTMLTextAreaElement | null>
  draft: string
  revision: RefObject<number>
  session: number | undefined
  paused: boolean
}

type Glossary = { version: string | null; scan: ReturnType<typeof compileGlossary> }

const offlineGlossary = (): Glossary => ({ version: null, scan: compileGlossary([], true) })

export function usePanelGlossary({ editor, draft, revision, session, paused }: Options) {
  const cache = useRef<Glossary | undefined>(undefined)
  const request = useRef<AbortController | undefined>(undefined)
  const timer = useRef<number | undefined>(undefined)
  const previous = useRef<number | undefined>(undefined)
  const subscribers = useRef(new Set<() => void>())
  const pausedRef = useRef(paused)
  const sessionRef = useRef(session)
  pausedRef.current = paused
  sessionRef.current = session
  const [notice, notify] = useState<'termsChanged' | 'termsUnavailable'>()

  const emit = () => {
    for (const listener of [...subscribers.current]) listener()
  }

  async function refresh(keepNotice = false) {
    window.clearTimeout(timer.current)
    request.current?.abort()
    const controller = request.current = new AbortController()
    const { signal } = controller
    const epoch = revision.current
    const stale = () => signal.aborted || epoch !== revision.current || editor.current?.value !== draft
    if (!keepNotice) notify(undefined)
    try {
      const known = cache.current
      const version = known && known.version !== null ? await glossaryVersion(signal) : undefined
      if (stale()) return
      if (known && known.version !== null && version === known.version) {
        emit()
        return
      }
      const fetchedVersion = version !== undefined ? version : await glossaryVersion(signal)
      if (stale()) return
      if (known && fetchedVersion === known.version) {
        emit()
        return
      }
      if (fetchedVersion === null) {
        cache.current = offlineGlossary()
        emit()
        return
      }
      const data = await getGlossary(signal)
      if (stale()) return
      cache.current = data
        ? { version: data.version, scan: compileGlossary(data.rules, data.baseEnabled) }
        : offlineGlossary()
      emit()
    } catch {
      if (stale()) return
      cache.current = undefined
      notify('termsUnavailable')
      emit()
    }
  }

  useLayoutEffect(() => {
    const service: VoiceGlossaryService = {
      subscribe(listener) {
        subscribers.current.add(listener)
        return () => { subscribers.current.delete(listener) }
      },
      match({ text }) {
        if (sessionRef.current === undefined || pausedRef.current || !text) return undefined
        const scope = cache.current
        if (!scope) return undefined
        const patches = scope.scan(text)
        if (!patches.length) return undefined
        const labels = currentLabels()
        return {
          version: scope.version ?? 'offline',
          label: labels.terms,
          patches,
          sourceTitle: source => `${labels.terms} · ${source === 'global' ? labels.sharedGlossary : labels.baseGlossary}`,
          async verify(signal) {
            const epoch = revision.current
            const expectedDraft = editor.current?.value ?? ''
            const stale = () => signal.aborted || epoch !== revision.current || editor.current?.value !== expectedDraft
            try {
              const latestVersion = await glossaryVersion(signal)
              if (stale()) return false
              if (latestVersion !== scope.version) {
                notify('termsChanged')
                cache.current = latestVersion === null ? offlineGlossary() : undefined
                emit()
                if (latestVersion !== null) void refresh(true)
                return false
              }
              return true
            } catch {
              if (!stale()) {
                cache.current = undefined
                notify('termsUnavailable')
                emit()
              }
              return false
            }
          },
        }
      },
    }
    return runtime.attachGlossary(service)
  }, [])

  useLayoutEffect(() => {
    const opening = previous.current !== session
    previous.current = session
    notify(undefined)
    const active = session !== undefined && !paused
    if (active && opening) {
      cache.current = undefined
      void refresh()
    } else if (active && draft.trim()) {
      timer.current = window.setTimeout(() => void refresh(), 180)
    }
    emit()
    return () => { window.clearTimeout(timer.current); request.current?.abort() }
  }, [draft, session, paused])

  return { notice, clearNotice: () => notify(undefined) }
}
