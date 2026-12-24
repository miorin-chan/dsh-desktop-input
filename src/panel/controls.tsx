import * as React from 'react'
import { createPortal } from 'react-dom'
import { createVoiceControls, type VoicePrimitives, type VoiceView } from '@miorin/dsh-voice-dictation/react'
import { observeMeter } from './bridge.js'

// The standalone WebKit view has no DSH module loader. Supply only the small set of
// button primitives consumed by the shared DSH dictation and review components.
function icon(path: string, filled = false) {
  return function Symbol({ size }: { size: number }) {
    return <svg width={size} height={size} viewBox="0 0 20 20" aria-hidden="true" fill={filled ? 'currentColor' : 'none'}
      stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round"><path d={path} /></svg>
  }
}
export const Plus = icon('M3.5 10h13M10 3.5v13')
export const Up = icon('M9.45 2.15a.8.8 0 0 1 1.1 0l7 7-.9.9-6-6V18h-1.3V4.05l-6 6-.9-.9z', true)
export const Target = icon('M2 4h16v12H2zM5 8h.1m3.2 0h.1m3.2 0h.1m3.2 0h.1M7 12h6')

const ui: VoicePrimitives = {
  Button: ({ size, style, ...props }) => <button {...props} style={style} />,
  Tooltip: ({ label, children }) => {
    const child = children as React.ReactElement<{ title?: string; 'data-voice-action'?: string }>
    return React.cloneElement(child, { title: child.props['data-voice-action'] === 'start' ? `${label} · ⇧⌘D` : label })
  },
  StateDot: () => <i className="dot" aria-hidden="true" />,
  IconCheckOutlineRegular: icon('M3 11l4.5 4.5L17 5'),
  IconRefreshOutlineRegular: icon('M17 4v5h-5M17 9a7 7 0 1 0-1 5'),
  IconSparkleRegular: icon('M8 3Q8 10 1 11q7 1 7 8 1-7 7-8-6-1-7-8ZM15 1v6m-3-3h6'),
  IconCloseOutlineRegular: icon('M4 4l12 12M16 4 4 16'),
  IconMicrophoneOutlineRegular: icon('M6.3 5a3.7 3.7 0 0 1 7.4 0v5a3.7 3.7 0 0 1-7.4 0zM2.8 10a7.2 7.2 0 0 0 14.4 0M10 17.2V19'),
  IconStopFillRegular: icon('M4 2h12q2 0 2 2v12q0 2-2 2H4q-2 0-2-2V4q0-2 2-2Z', true),
}
export const { useVoiceDictation, VoiceTrigger, VoiceActivity } = createVoiceControls(React, ui, createPortal)

// Match the 80 samples and 50 ms cadence of the DSH voice input waveform. Keep the
// normal shared hook for event handling, focus restoration and recording lifetime.
export function CaptureRow({ voice }: { voice: VoiceView }) {
  const svg = React.useRef<SVGSVGElement>(null)
  const stop = React.useRef<HTMLButtonElement>(null)
  const { messages: m, state } = voice
  const [elapsed, setElapsed] = React.useState(0)
  React.useLayoutEffect(() => {
    if (document.activeElement === document.body || voice.rowRef.current?.contains(document.activeElement)) stop.current?.focus()
  }, [])
  React.useLayoutEffect(() => {
    if (state.phase !== 'recording' || !svg.current) return
    const bars = Array.from(svg.current.children)
    const history = new Float32Array(bars.length)
    const reduced = matchMedia('(prefers-reduced-motion: reduce)')
    const clock = setInterval(() => setElapsed(Math.floor((Date.now() - state.startedAt) / 1000)), 250)
    // Each native callback represents 800 frames. A second WebKit clock would
    // resample the same value or skip frames when the panel is occluded.
    let last = -Infinity
    const unsubscribe = observeMeter(() => {
      if (reduced.matches && performance.now() - last < 250) return
      last = performance.now()
      // Lift soft speech and keep the line flat below the noise floor.
      const rms = Math.max(0, state.recording.amplitude() - .003)
      const peak = 1 + 17 * Math.min(1, Math.sqrt(rms / .135))
      if (reduced.matches) history.fill(peak)
      else {
        history.copyWithin(0, 1)
        history[history.length - 1] = peak
      }
      bars.forEach((line, i) => {
        const half = history[i] || 1
        line.setAttribute('y1', String(20 - half))
        line.setAttribute('y2', String(20 + half))
      })
    })
    return () => { clearInterval(clock); unsubscribe() }
  }, [state])
  if (state.phase !== 'recording') return null
  return <div className="capture" ref={voice.rowRef} data-voice-activity="recording">
    <button className="round" data-voice-action="cancel" title={m.cancel} aria-label={m.cancel} onClick={voice.cancel}>
      <ui.IconCloseOutlineRegular size={14} />
    </button>
    <span className="elapsed">{state.cloud && `${m.cloud} · `}{Math.floor(elapsed / 60)}:{String(elapsed % 60).padStart(2, '0')}</span>
    <svg ref={svg} role="img" aria-label={m.recording} viewBox="0 0 640 40" preserveAspectRatio="none" className="wave">
      {Array.from({ length: 80 }, (_, i) => <line key={i} x1={8 * i + 4} x2={8 * i + 4} y1={19} y2={21}
        stroke="currentColor" strokeWidth="3" strokeLinecap="round" opacity={.28 + i / 120} />)}
    </svg>
    <button className="round" ref={stop} data-voice-action="stop" title={`${m.stop} · ↵`} aria-label={m.stop} onClick={voice.stop}>
      <ui.IconStopFillRegular size={14} />
    </button>
  </div>
}
