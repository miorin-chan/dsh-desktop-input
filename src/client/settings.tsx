import type {} from '@deepseek-ai/dsh-client-ui-plugin-manager/client'
import {
  Button, IconCloseOutlineRegular, IconMicrophoneOutlineRegular, IconPlusOutlineRegular,
  IconRefreshOutlineRegular, ShortcutKeys, Switch,
} from '@deepseek-ai/dsh-client-ui-primitives'
import type { ConfigForm, ConfigFormSnapshot } from '@deepseek-ai/dsh-client-ui-settings/client'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import {
  KnobRow, KnobsPanel, KNOBS_PREVIEW_CLASS, KNOBS_RESET_BUTTON_CLASS,
  knobsFeedbackKey, knobsFeedbackTone, knobsScopeSelector, useKnobSave,
} from '@miorin/dsh-plugin-knobs-ui'
import { useEffect, useId, useRef, useState } from 'react'
import type { Preferences } from '../host'
import {
  areDefaultShortcuts, DEFAULT_DICTATION_SHORTCUTS, DEFAULT_SHORTCUTS, DICTATION_SHORTCUT,
  MAX_SHORTCUTS, normalizeShortcutPair, recordShortcutKeyDown, shortcutKeycaps,
} from '../shortcut'
import type { NS } from './labels'
import { NativeStatusRow } from './native-status'

export const SETTINGS = 'plugins.bundle.config'
export const PACKAGE = '@miorin/dsh-desktop-input'

const S = knobsScopeSelector(PACKAGE)
const SHORTCUT_CSS = `
${S} .dsh-di-chips { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; margin-top: 8px; }
${S} .dsh-di-chip {
  box-sizing: border-box; display: inline-flex; align-items: center; gap: 4px; height: 28px;
  padding: 0 4px 0 8px; border-radius: var(--dsw-radius-sm, 8px);
  box-shadow: inset 0 0 0 var(--dsh-hairline-width, 0.5px) var(--dsw-alias-border-l3);
  color: var(--dsw-alias-label-primary); font-size: 12px; line-height: 18px; white-space: nowrap;
}
${S} .dsh-di-chip-remove {
  box-sizing: border-box; display: inline-flex; align-items: center; justify-content: center;
  width: 20px; height: 20px; padding: 0; border: 0; border-radius: 4px;
  background: transparent; color: var(--dsw-alias-label-secondary); cursor: pointer;
}
${S} .dsh-di-chip-remove:disabled { opacity: 0.45; cursor: default; }
@media (hover: hover) {
  ${S} .dsh-di-chip-remove:hover:not(:disabled) { background: var(--dsw-alias-interactive-bg-hover); color: var(--dsw-alias-label-primary); }
}
${S} .dsh-di-chip-remove:focus-visible { outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary)); outline-offset: 1px; }
${S} .dsh-di-recording {
  color: var(--dsw-alias-state-business-primary);
  --dsh-button-outline-color: var(--dsw-alias-state-business-primary);
  border-color: var(--dsw-alias-state-business-primary);
}
[data-dsh-aggregate-member] ${S} .dsh-di-chip { height: 24px; font-size: 11.5px; }
`

export interface SettingsInjected {
  readonly writeShortcuts: (shortcuts: string[]) => Promise<boolean>
  readonly writeDictationShortcuts: (shortcuts: string[]) => Promise<boolean>
  readonly writeAutoDictate: (autoDictate: boolean) => Promise<boolean>
  readonly writeCompatInsert: (compatInsert: boolean) => Promise<boolean>
  readonly setRecording?: (active: boolean) => void
  readonly hooks: { readonly preferences: ConfigForm<Preferences> }
}

type SettingsProps = PropsRuntime<typeof SETTINGS> & PropsLocale<typeof NS> & InjectFace<SettingsInjected>
type ShortcutTarget = 'shortcuts' | 'dictationShortcuts'

type Feedback = (active: boolean, saving?: boolean, failed?: boolean) => { text: string; tone: ReturnType<typeof knobsFeedbackTone> } | undefined

function SwitchRow({ title, hint, value, write, disabled, feedbackOf }: {
  readonly title: string
  readonly hint: string
  readonly value: boolean
  readonly write: (value: boolean) => Promise<boolean>
  readonly disabled: boolean
  readonly feedbackOf: Feedback
}) {
  const save = useKnobSave(write)
  const description = useId()
  const saving = save.pending !== undefined
  const checked = save.pending ?? value
  const blocked = disabled || saving
  const toggle = () => { if (!blocked) void save.commit(!checked) }
  return (
    <KnobRow
      title={title}
      onTitleClick={blocked ? undefined : toggle}
      description={hint}
      descriptionId={description}
      feedback={feedbackOf(!disabled, saving, save.failed)}
      control={<Switch label={title} checked={checked} onChange={toggle} disabled={blocked} describedBy={description} />}
    />
  )
}

/** Plugin page settings for shortcuts, automatic dictation on open, and insertion without a detected text field. */
export function Settings({
  view, t, writeShortcuts, writeDictationShortcuts, writeAutoDictate, writeCompatInsert, setRecording, usePreferences,
}: SettingsProps) {
  const { status, writable, value } = usePreferences((form: ConfigFormSnapshot<Preferences>) => form)
  const shortcutsOk = useRef(false)
  const dictationOk = useRef(false)
  const saveShortcuts = useKnobSave(async (next: string[]) => {
    shortcutsOk.current = false
    shortcutsOk.current = await writeShortcuts(next)
    return shortcutsOk.current
  })
  const saveDictation = useKnobSave(async (next: string[]) => {
    dictationOk.current = false
    dictationOk.current = await writeDictationShortcuts(next)
    return dictationOk.current
  })
  const shortcutsDescription = useId()
  const dictationDescription = useId()
  const [recordingTarget, setRecordingTarget] = useState<ShortcutTarget | null>(null)
  const [needModifierTarget, setNeedModifierTarget] = useState<ShortcutTarget | null>(null)

  const shortcutsSaving = saveShortcuts.pending !== undefined || saveDictation.pending !== undefined
  const baseDisabled = status !== 'ready' || !writable
  const shortcutsDisabled = baseDisabled || shortcutsSaving
  const { shortcuts, dictationShortcuts } = normalizeShortcutPair(
    saveShortcuts.pending ?? value?.shortcuts,
    saveDictation.pending ?? value?.dictationShortcuts,
  )

  const commitGroup = async (target: ShortcutTarget, next: string[]) => {
    setRecordingTarget(null)
    setNeedModifierTarget(null)
    if (target === 'shortcuts') {
      if (dictationShortcuts.some(item => next.includes(item))) {
        dictationOk.current = false
        await saveDictation.commit(dictationShortcuts.filter(item => !next.includes(item)))
        if (!dictationOk.current) return
      }
      await saveShortcuts.commit(next)
    } else {
      if (shortcuts.some(item => next.includes(item))) {
        shortcutsOk.current = false
        await saveShortcuts.commit(shortcuts.filter(item => !next.includes(item)))
        if (!shortcutsOk.current) return
      }
      await saveDictation.commit(next)
    }
  }

  const latestRef = useRef({
    shortcuts, dictationShortcuts, recordingTarget, commitGroup, setRecording,
  })
  latestRef.current = {
    shortcuts, dictationShortcuts, recordingTarget, commitGroup, setRecording,
  }

  const stopRecording = () => {
    setRecordingTarget(null)
    setNeedModifierTarget(null)
  }

  useEffect(() => {
    if (shortcutsDisabled && recordingTarget !== null) stopRecording()
  }, [shortcutsDisabled, recordingTarget])

  useEffect(() => {
    if (recordingTarget === null) return
    latestRef.current.setRecording?.(true)
    const onKeyDown = (event: KeyboardEvent) => {
      event.preventDefault()
      event.stopPropagation()
      const result = recordShortcutKeyDown(event)
      if (result.kind === 'ignore') return
      if (result.kind === 'cancel') { stopRecording(); return }
      if (result.kind === 'needModifier') { setNeedModifierTarget(latestRef.current.recordingTarget); return }
      const target = latestRef.current.recordingTarget
      stopRecording()
      if (!target) return
      const current = target === 'shortcuts' ? latestRef.current.shortcuts : latestRef.current.dictationShortcuts
      if (!current.includes(result.shortcut) && current.length < MAX_SHORTCUTS) {
        void latestRef.current.commitGroup(target, [...current, result.shortcut])
      }
    }
    window.addEventListener('keydown', onKeyDown, true)
    window.addEventListener('blur', stopRecording)
    return () => {
      window.removeEventListener('keydown', onKeyDown, true)
      window.removeEventListener('blur', stopRecording)
      latestRef.current.setRecording?.(false)
    }
  }, [recordingTarget !== null])

  if (view !== 'page') return null

  const feedbackOf: Feedback = (active, saving = false, failed = false) => {
    const key = active ? knobsFeedbackKey({ status, writable, saving, failed }) : undefined
    return key && { text: t(key), tone: knobsFeedbackTone(key) }
  }

  const renderShortcutRow = (target: ShortcutTarget) => {
    const isToggle = target === 'shortcuts'
    const list = isToggle ? shortcuts : dictationShortcuts
    const defaults = isToggle ? DEFAULT_SHORTCUTS : DEFAULT_DICTATION_SHORTCUTS
    const descriptionId = isToggle ? shortcutsDescription : dictationDescription
    const recording = recordingTarget === target
    const needModifier = needModifierTarget === target
    const atLimit = list.length >= MAX_SHORTCUTS
    const isDefault = areDefaultShortcuts(list, defaults)
    const saveState = isToggle ? saveShortcuts : saveDictation
    const hasDictation = list.includes(DICTATION_SHORTCUT)
    const resetLabel = t(isToggle ? 'resetShortcuts' : 'resetDictationShortcuts')
    return (
      <KnobRow
        align="start"
        wrap="wide"
        title={t(isToggle ? 'shortcuts' : 'dictationShortcuts')}
        description={t(isToggle ? 'shortcutsHint' : 'dictationShortcutsHint')}
        descriptionId={descriptionId}
        feedback={feedbackOf(!baseDisabled, saveState.pending !== undefined, saveState.failed)}
        extraCopy={(
          <>
            <div className="dsh-di-chips" data-shortcut-group={isToggle ? 'toggle' : 'dictation'} aria-describedby={descriptionId}>
              {list.length === 0 && <span className={KNOBS_PREVIEW_CLASS}>{t(isToggle ? 'shortcutsEmpty' : 'dictationShortcutsEmpty')}</span>}
              {list.map(spec => {
                const caps = shortcutKeycaps(spec)
                const textLabel = caps === 'dictation' ? t('dictationKey') : caps.join('')
                return (
                  <span key={spec} className="dsh-di-chip" data-shortcut={spec}>
                    {caps === 'dictation'
                      ? <><IconMicrophoneOutlineRegular size={13} /><span>{t('dictationKey')}</span></>
                      : <ShortcutKeys keys={caps} variant="tooltip" />}
                    <button
                      type="button"
                      className="dsh-di-chip-remove"
                      aria-label={`${t('removeShortcut')}: ${textLabel}`}
                      disabled={shortcutsDisabled}
                      onClick={() => { if (!shortcutsDisabled) void commitGroup(target, list.filter(item => item !== spec)) }}
                    >
                      <IconCloseOutlineRegular size={12} />
                    </button>
                  </span>
                )
              })}
              <Button
                variant="outline" size="sm"
                className={recording ? 'dsh-di-recording' : undefined}
                icon={<IconPlusOutlineRegular size={14} />}
                aria-pressed={recording}
                disabled={shortcutsDisabled || (!recording && atLimit)}
                onClick={() => {
                  if (recording) stopRecording()
                  else { setNeedModifierTarget(null); setRecordingTarget(target) }
                }}
              >
                {recording ? t('recordingShortcut') : t('recordShortcut')}
              </Button>
              {!isToggle && !hasDictation && (
                <Button
                  variant="outline" size="sm"
                  icon={<IconMicrophoneOutlineRegular size={14} />}
                  disabled={shortcutsDisabled || atLimit}
                  onClick={() => { if (!shortcutsDisabled && !atLimit) void commitGroup(target, [...list, DICTATION_SHORTCUT]) }}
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
            variant="outline" size="sm" className={KNOBS_RESET_BUTTON_CLASS}
            aria-label={resetLabel} title={resetLabel}
            disabled={shortcutsDisabled || isDefault}
            onClick={() => { if (!shortcutsDisabled && !isDefault) void commitGroup(target, [...defaults]) }}
          >
            <IconRefreshOutlineRegular size={14} />
          </Button>
        )}
      />
    )
  }

  return (
    <KnobsPanel scope={PACKAGE} heading={t('heading')} styles={SHORTCUT_CSS} feedback={feedbackOf(baseDisabled)}>
      <NativeStatusRow t={t} />
      {renderShortcutRow('shortcuts')}
      {renderShortcutRow('dictationShortcuts')}
      <SwitchRow title={t('autoDictate')} hint={t('autoDictateHint')} value={value?.autoDictate ?? false}
        write={writeAutoDictate} disabled={baseDisabled} feedbackOf={feedbackOf} />
      <SwitchRow title={t('compatInsert')} hint={t('compatInsertHint')} value={value?.compatInsert ?? true}
        write={writeCompatInsert} disabled={baseDisabled} feedbackOf={feedbackOf} />
    </KnobsPanel>
  )
}
