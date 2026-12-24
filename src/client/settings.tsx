import type {} from '@deepseek-ai/dsh-client-ui-plugin-manager/client'
import {
  Button,
  IconCloseOutlineRegular,
  IconMicrophoneOutlineRegular,
  IconPlusOutlineRegular,
  IconRefreshOutlineRegular,
  ShortcutKeys,
  Switch,
} from '@deepseek-ai/dsh-client-ui-primitives'
import type { ConfigForm, ConfigFormSnapshot } from '@deepseek-ai/dsh-client-ui-settings/client'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import {
  KnobRow,
  KnobsPanel,
  KNOBS_PREVIEW_CLASS,
  KNOBS_RESET_BUTTON_CLASS,
  knobsFeedbackKey,
  knobsFeedbackTone,
  knobsScopeSelector,
  useKnobSave,
} from '@miorin/dsh-plugin-knobs-ui'
import { useEffect, useId, useRef, useState } from 'react'
import type { Preferences } from '../host'
import {
  areDefaultShortcuts,
  DEFAULT_SHORTCUTS,
  DICTATION_SHORTCUT,
  MAX_SHORTCUTS,
  normalizeShortcuts,
  recordShortcutKeyDown,
  shortcutKeycaps,
} from '../shortcut'
import type { NS } from './labels'

export const SETTINGS = 'plugins.bundle.config'
export const PACKAGE = '@miorin/dsh-desktop-input'

const S = knobsScopeSelector(PACKAGE)
const SHORTCUT_CSS = `
${S} .dsh-di-chips {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  margin-top: 8px;
}
${S} .dsh-di-chip {
  box-sizing: border-box;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 28px;
  padding: 0 4px 0 8px;
  border-radius: var(--dsw-radius-sm, 8px);
  box-shadow: inset 0 0 0 var(--dsh-hairline-width, 0.5px) var(--dsw-alias-border-l3);
  color: var(--dsw-alias-label-primary);
  font-size: 12px;
  line-height: 18px;
  white-space: nowrap;
}
${S} .dsh-di-chip-label {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}
${S} .dsh-di-chip-remove {
  box-sizing: border-box;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 20px;
  height: 20px;
  padding: 0;
  border: 0;
  border-radius: 4px;
  background: transparent;
  color: var(--dsw-alias-label-secondary);
  cursor: pointer;
}
${S} .dsh-di-chip-remove:disabled {
  opacity: 0.45;
  cursor: default;
}
@media (hover: hover) {
  ${S} .dsh-di-chip-remove:hover:not(:disabled) {
    background: var(--dsw-alias-interactive-bg-hover);
    color: var(--dsw-alias-label-primary);
  }
}
${S} .dsh-di-chip-remove:focus-visible {
  outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary));
  outline-offset: 1px;
}
${S} .dsh-di-recording {
  color: var(--dsw-alias-state-business-primary);
  --dsh-button-outline-color: var(--dsw-alias-state-business-primary);
  border-color: var(--dsw-alias-state-business-primary);
}
[data-dsh-aggregate-member] ${S} .dsh-di-chip {
  height: 24px;
  font-size: 11.5px;
}
`

export interface SettingsInjected {
  readonly writeShortcuts: (shortcuts: string[]) => Promise<boolean>
  readonly writeAutoDictate: (autoDictate: boolean) => Promise<boolean>
  readonly setRecording?: (active: boolean) => void
  readonly hooks: { readonly preferences: ConfigForm<Preferences> }
}

type SettingsProps = PropsRuntime<typeof SETTINGS> & PropsLocale<typeof NS> & InjectFace<SettingsInjected>

/** Plugin page settings for global invocation shortcuts and automatic dictation on open. */
export function Settings({ view, t, writeShortcuts, writeAutoDictate, setRecording, usePreferences }: SettingsProps) {
  const { status, writable, value } = usePreferences((form: ConfigFormSnapshot<Preferences>) => form)
  const saveShortcuts = useKnobSave(writeShortcuts)
  const saveAuto = useKnobSave(writeAutoDictate)
  const shortcutsDescription = useId()
  const autoDescription = useId()
  const [recording, setRecordingState] = useState(false)
  const [needModifier, setNeedModifier] = useState(false)

  const shortcutsSaving = saveShortcuts.pending !== undefined
  const autoSaving = saveAuto.pending !== undefined
  const baseDisabled = status !== 'ready' || !writable
  const shortcutsDisabled = baseDisabled || shortcutsSaving
  const autoDisabled = baseDisabled || autoSaving
  const shortcuts = saveShortcuts.pending ?? normalizeShortcuts(value?.shortcuts)
  const checked = saveAuto.pending ?? (value?.autoDictate ?? true)

  const latestRef = useRef({ shortcuts, commit: saveShortcuts.commit, setRecording })
  latestRef.current = { shortcuts, commit: saveShortcuts.commit, setRecording }

  const stopRecording = () => {
    setRecordingState(false)
    setNeedModifier(false)
  }

  useEffect(() => {
    if (shortcutsDisabled && recording) stopRecording()
  }, [shortcutsDisabled, recording])

  useEffect(() => {
    if (!recording) return
    latestRef.current.setRecording?.(true)
    const onKeyDown = (event: KeyboardEvent) => {
      event.preventDefault()
      event.stopPropagation()
      const result = recordShortcutKeyDown(event)
      if (result.kind === 'ignore') return
      if (result.kind === 'cancel') {
        stopRecording()
        return
      }
      if (result.kind === 'needModifier') {
        setNeedModifier(true)
        return
      }
      stopRecording()
      const { shortcuts: current, commit } = latestRef.current
      if (!current.includes(result.shortcut) && current.length < MAX_SHORTCUTS) {
        void commit([...current, result.shortcut])
      }
    }
    const onBlur = () => { stopRecording() }
    window.addEventListener('keydown', onKeyDown, true)
    window.addEventListener('blur', onBlur)
    return () => {
      window.removeEventListener('keydown', onKeyDown, true)
      window.removeEventListener('blur', onBlur)
      latestRef.current.setRecording?.(false)
    }
  }, [recording])

  if (view !== 'page') return null

  const toggleAuto = () => { if (!autoDisabled) void saveAuto.commit(!checked) }
  const removeShortcut = (target: string) => {
    if (shortcutsDisabled) return
    stopRecording()
    void saveShortcuts.commit(shortcuts.filter(item => item !== target))
  }
  const addDictation = () => {
    if (shortcutsDisabled || shortcuts.includes(DICTATION_SHORTCUT) || shortcuts.length >= MAX_SHORTCUTS) return
    stopRecording()
    void saveShortcuts.commit([...shortcuts, DICTATION_SHORTCUT])
  }
  const restoreDefaults = () => {
    if (shortcutsDisabled || areDefaultShortcuts(shortcuts)) return
    stopRecording()
    void saveShortcuts.commit([...DEFAULT_SHORTCUTS])
  }

  const panelFeedback = baseDisabled
    ? knobsFeedbackKey({ status, writable, saving: false, failed: false })
    : undefined
  const shortcutsFeedback = baseDisabled
    ? undefined
    : knobsFeedbackKey({ status, writable, saving: shortcutsSaving, failed: saveShortcuts.failed })
  const autoFeedback = baseDisabled
    ? undefined
    : knobsFeedbackKey({ status, writable, saving: autoSaving, failed: saveAuto.failed })
  const hasDictation = shortcuts.includes(DICTATION_SHORTCUT)
  const atLimit = shortcuts.length >= MAX_SHORTCUTS

  return (
    <KnobsPanel
      scope={PACKAGE}
      heading={t('heading')}
      styles={SHORTCUT_CSS}
      feedback={panelFeedback && { text: t(panelFeedback), tone: knobsFeedbackTone(panelFeedback) }}
    >
      <KnobRow
        align="start"
        wrap="wide"
        title={t('shortcuts')}
        description={t('shortcutsHint')}
        descriptionId={shortcutsDescription}
        feedback={shortcutsFeedback && { text: t(shortcutsFeedback), tone: knobsFeedbackTone(shortcutsFeedback) }}
        extraCopy={(
          <>
            <div className="dsh-di-chips" aria-describedby={shortcutsDescription}>
              {shortcuts.length === 0 && <span className={KNOBS_PREVIEW_CLASS}>{t('shortcutsEmpty')}</span>}
              {shortcuts.map(spec => {
                const caps = shortcutKeycaps(spec)
                const textLabel = caps === 'dictation' ? t('dictationKey') : caps.join('')
                return (
                  <span key={spec} className="dsh-di-chip" data-shortcut={spec}>
                    <span className="dsh-di-chip-label">
                      {caps === 'dictation'
                        ? (
                            <>
                              <IconMicrophoneOutlineRegular size={13} />
                              <span>{t('dictationKey')}</span>
                            </>
                          )
                        : <ShortcutKeys keys={caps} variant="tooltip" />}
                    </span>
                    <button
                      type="button"
                      className="dsh-di-chip-remove"
                      aria-label={`${t('removeShortcut')}: ${textLabel}`}
                      disabled={shortcutsDisabled}
                      onClick={() => removeShortcut(spec)}
                    >
                      <IconCloseOutlineRegular size={12} />
                    </button>
                  </span>
                )
              })}
              <Button
                variant="outline"
                size="sm"
                className={recording ? 'dsh-di-recording' : undefined}
                icon={<IconPlusOutlineRegular size={14} />}
                aria-pressed={recording}
                disabled={shortcutsDisabled || (!recording && atLimit)}
                onClick={() => {
                  if (recording) stopRecording()
                  else { setNeedModifier(false); setRecordingState(true) }
                }}
              >
                {recording ? t('recordingShortcut') : t('recordShortcut')}
              </Button>
              {!hasDictation && (
                <Button
                  variant="outline"
                  size="sm"
                  icon={<IconMicrophoneOutlineRegular size={14} />}
                  disabled={shortcutsDisabled || atLimit}
                  onClick={addDictation}
                >
                  {t('addDictation')}
                </Button>
              )}
            </div>
            {needModifier && <p className={KNOBS_PREVIEW_CLASS} role="status">{t('shortcutNeedModifier')}</p>}
          </>
        )}
        control={(
          <Button
            variant="outline"
            size="sm"
            className={KNOBS_RESET_BUTTON_CLASS}
            aria-label={t('resetShortcuts')}
            title={t('resetShortcuts')}
            disabled={shortcutsDisabled || areDefaultShortcuts(shortcuts)}
            onClick={restoreDefaults}
          >
            <IconRefreshOutlineRegular size={14} />
          </Button>
        )}
      />
      <KnobRow
        title={t('autoDictate')}
        onTitleClick={autoDisabled ? undefined : toggleAuto}
        description={t('autoDictateHint')}
        descriptionId={autoDescription}
        feedback={autoFeedback && { text: t(autoFeedback), tone: knobsFeedbackTone(autoFeedback) }}
        control={<Switch label={t('autoDictate')} checked={checked} onChange={toggleAuto} disabled={autoDisabled} describedBy={autoDescription} />}
      />
    </KnobsPanel>
  )
}
