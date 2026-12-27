import type {} from '@deepseek-ai/dsh-client-ui-plugin-manager/client'
import {
  Button, IconChevronDownOutlineRegular, IconChevronUpOutlineRegular,
  IconCloseOutlineRegular, IconMicrophoneOutlineRegular, IconPlusOutlineRegular,
  IconRefreshOutlineRegular, ShortcutKeys, Switch,
} from '@deepseek-ai/dsh-client-ui-primitives'
import type { ConfigForm, ConfigFormSnapshot } from '@deepseek-ai/dsh-client-ui-settings/client'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import {
  KnobRow, KnobsPanel, KNOBS_PREVIEW_CLASS, KNOBS_RESET_BUTTON_CLASS,
  knobsFeedbackKey, knobsFeedbackTone, knobsScopeSelector, useKnobSave,
} from '@miorin/dsh-plugin-knobs-ui'
import { useEffect, useId, useRef, useState } from 'react'
import { name as PACKAGE } from '../../package.json'
import type { Preferences } from '../host'
import {
  areDefaultShortcuts, DICTATION_SHORTCUT, MAX_SHORTCUTS, modifierLabels, normalizeShortcutPair,
  recordShortcutKeyDown, shortcutDefaults, shortcutKeycaps,
} from '../shortcut'
import type { NS } from './labels'
import { NativeStatusRow, PackageList, useNativeStatus } from './native-status'

export const SETTINGS = 'plugins.bundle.config'
export { PACKAGE }

const S = knobsScopeSelector(PACKAGE)
const SETTINGS_CSS = `
${S} .dsh-di-chips { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; margin-top: 8px; }
${S} .dsh-di-chip {
  box-sizing: border-box; display: inline-flex; align-items: center; gap: 4px; height: 28px;
  padding: 0 4px 0 8px; border-radius: var(--dsw-radius-sm, 8px);
  box-shadow: inset 0 0 0 var(--dsh-hairline-width, 0.5px) var(--dsw-alias-border-l3);
  color: var(--dsw-alias-label-primary); font-size: 12px; line-height: 18px; white-space: nowrap;
}
${S} .dsh-di-chip > button {
  box-sizing: border-box; display: inline-flex; align-items: center; justify-content: center;
  width: 20px; height: 20px; padding: 0; border: 0; border-radius: 4px;
  background: transparent; color: var(--dsw-alias-label-secondary); cursor: pointer;
}
${S} .dsh-di-chip > button:disabled { opacity: 0.45; cursor: default; }
@media (hover: hover) {
  ${S} .dsh-di-chip > button:hover:not(:disabled) { background: var(--dsw-alias-interactive-bg-hover); color: var(--dsw-alias-label-primary); }
}
${S} .dsh-di-chip > button:focus-visible { outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary)); outline-offset: 1px; }
${S} .dsh-di-recording {
  color: var(--dsw-alias-state-business-primary);
  --dsh-button-outline-color: var(--dsw-alias-state-business-primary);
  border-color: var(--dsw-alias-state-business-primary);
}
[data-dsh-aggregate-member] ${S} .dsh-di-chip { height: 24px; font-size: 11.5px; }
${S} .dsh-di-packages { min-width: 0; padding: 12px 0 4px; overflow-wrap: anywhere; }
${S} .dsh-di-packages summary { display: flex; align-items: center; gap: 8px; cursor: pointer; }
${S} .dsh-di-packages summary::-webkit-details-marker { display: none; }
${S} .dsh-di-packages summary > svg { flex: none; color: var(--dsw-alias-label-secondary); }
${S} .dsh-di-packages[open] summary > svg { transform: rotate(180deg); }
${S} .dsh-di-packages summary > span:last-of-type { margin-inline-start: auto; }
${S} .dsh-di-packages ul { list-style: none; padding: 0; margin: 10px 0 0; display: grid; gap: 10px; }
${S} .dsh-di-packages li { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 4px 12px; min-width: 0; }
${S} .dsh-di-packages a { max-width: 100%; min-height: 28px; height: auto; white-space: normal; }
${S} .dsh-di-packages a > span { min-width: 0; overflow-wrap: anywhere; }
${S} .dsh-di-packages a > svg { flex: none; }
${S} .dsh-di-packages summary:focus-visible { outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary)); outline-offset: 2px; }
@container (max-width: 440px) { ${S} .dsh-di-packages li { flex-direction: column; align-items: flex-start; } }
`

type ShortcutChange =
  | { shortcuts: string[]; dictationShortcuts?: never }
  | { shortcuts?: never; dictationShortcuts: string[] }
  | { shortcuts: string[]; dictationShortcuts: string[]; revision: number | undefined }

export interface SettingsInjected {
  readonly writeShortcuts: (change: ShortcutChange) => Promise<boolean>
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

export function Settings(props: SettingsProps) {
  return props.view === 'page' ? <SettingsPage {...props} /> : null
}

function SettingsPage({
  t, writeShortcuts, writeAutoDictate, writeCompatInsert, setRecording, usePreferences,
}: SettingsProps) {
  // The browser can be on a different computer. Only the Host knows which shortcuts are usable.
  const native = useNativeStatus()
  const platform = native.state === 'starting' || native.state === 'ready' || native.state === 'failed' ? native.platform : undefined
  const showShortcuts = native.state === 'ready' ? native.capabilities.shortcuts !== 'unsupported'
    : platform === 'darwin' || platform === 'win32'
  const { status, writable, value, revision } = usePreferences((form: ConfigFormSnapshot<Preferences>) => form)
  const save = useKnobSave(writeShortcuts)
  const [saveTarget, setSaveTarget] = useState<ShortcutTarget>()
  const shortcutsDescription = useId()
  const dictationDescription = useId()
  const [recordingTarget, setRecordingTarget] = useState<ShortcutTarget | null>(null)
  const [needModifierTarget, setNeedModifierTarget] = useState<ShortcutTarget | null>(null)

  const shortcutsSaving = save.pending !== undefined
  const baseDisabled = status !== 'ready' || !writable
  const shortcutsDisabled = !showShortcuts || baseDisabled || shortcutsSaving
  const { shortcuts, dictationShortcuts } = normalizeShortcutPair(
    save.pending?.shortcuts ?? value?.shortcuts,
    save.pending?.dictationShortcuts ?? value?.dictationShortcuts,
    platform,
  )

  const commitGroup = (target: ShortcutTarget, next: string[]) => {
    setRecordingTarget(null)
    setNeedModifierTarget(null)
    if (shortcutsDisabled) return
    setSaveTarget(target)
    const isToggle = target === 'shortcuts'
    const other = isToggle ? dictationShortcuts : shortcuts
    const remaining = other.filter(item => !next.includes(item))
    if (remaining.length === other.length) return save.commit(isToggle ? { shortcuts: next } : { dictationShortcuts: next })
    return save.commit({
      shortcuts: isToggle ? next : remaining,
      dictationShortcuts: isToggle ? remaining : next,
      revision,
    })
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
    if (recordingTarget === null || !platform) return
    latestRef.current.setRecording?.(true)
    const onKeyDown = (event: KeyboardEvent) => {
      event.preventDefault()
      event.stopPropagation()
      const result = recordShortcutKeyDown(event, platform)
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
  }, [recordingTarget !== null, platform])

  const feedbackOf: Feedback = (active, saving = false, failed = false) => {
    const key = active ? knobsFeedbackKey({ status, writable, saving, failed }) : undefined
    return key && { text: t(key), tone: knobsFeedbackTone(key) }
  }

  const renderShortcutRow = (target: ShortcutTarget) => {
    if (!platform || !showShortcuts) return null
    const isToggle = target === 'shortcuts'
    const list = isToggle ? shortcuts : dictationShortcuts
    const other = isToggle ? dictationShortcuts : shortcuts
    const moveDisabled = shortcutsDisabled || other.length >= MAX_SHORTCUTS
    const MoveIcon = isToggle ? IconChevronDownOutlineRegular : IconChevronUpOutlineRegular
    const defaults = shortcutDefaults(platform)[target]
    const descriptionId = isToggle ? shortcutsDescription : dictationDescription
    const recording = recordingTarget === target
    const needModifier = needModifierTarget === target
    const atLimit = list.length >= MAX_SHORTCUTS
    const isDefault = areDefaultShortcuts(list, defaults)
    const hasDictation = list.includes(DICTATION_SHORTCUT)
    const resetLabel = t(isToggle ? 'resetShortcuts' : 'resetDictationShortcuts')
    return (
      <KnobRow
        align="start"
        wrap="wide"
        title={t(isToggle ? 'shortcuts' : 'dictationShortcuts')}
        description={isToggle ? t('shortcutsHint') : <>
          {t('dictationShortcutsHint')}{platform === 'darwin' && <> {t('dictationPermission')}</>}
        </>}
        descriptionId={descriptionId}
        feedback={feedbackOf(!baseDisabled && saveTarget === target, shortcutsSaving, save.failed)}
        extraCopy={(
          <>
            <div className="dsh-di-chips" data-shortcut-group={isToggle ? 'toggle' : 'dictation'} aria-describedby={descriptionId}>
              {list.length === 0 && <span className={KNOBS_PREVIEW_CLASS}>{t(isToggle ? 'shortcutsEmpty' : 'dictationShortcutsEmpty')}</span>}
              {list.map(spec => {
                const caps = shortcutKeycaps(spec, platform)
                const textLabel = caps === 'dictation' ? t('dictationKey') : caps.join('')
                const moveLabel = t(isToggle ? 'moveToDictation' : 'moveToToggle', { shortcut: textLabel })
                return (
                  <span key={spec} className="dsh-di-chip" data-shortcut={spec}>
                    {caps === 'dictation'
                      ? <><IconMicrophoneOutlineRegular size={13} /><span>{t('dictationKey')}</span></>
                      : <ShortcutKeys keys={caps} variant="tooltip" />}
                    <button
                      type="button"
                      aria-label={moveLabel} title={moveLabel}
                      disabled={moveDisabled}
                      onClick={() => { if (!moveDisabled) void commitGroup(isToggle ? 'dictationShortcuts' : 'shortcuts', [...other, spec]) }}
                    >
                      <MoveIcon size={12} />
                    </button>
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
              {platform === 'darwin' && !isToggle && !hasDictation && (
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
            {recording && other.length > 0 && <p className={KNOBS_PREVIEW_CLASS}>{t('moveHint')}</p>}
            {needModifier && <p className={KNOBS_PREVIEW_CLASS} role="status">{t('shortcutNeedModifier', modifierLabels(platform))}</p>}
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
    <KnobsPanel scope={PACKAGE} heading={t('heading')} styles={SETTINGS_CSS} feedback={feedbackOf(!!platform && baseDisabled)}>
      <NativeStatusRow t={t} status={native} />
      {renderShortcutRow('shortcuts')}
      {renderShortcutRow('dictationShortcuts')}
      {platform && <SwitchRow title={t('autoDictate')} hint={t('autoDictateHint')} value={value?.autoDictate ?? false}
        write={writeAutoDictate} disabled={baseDisabled} feedbackOf={feedbackOf} />}
      {platform === 'darwin' && <SwitchRow title={t('compatInsert')} hint={t('compatInsertHint')} value={value?.compatInsert ?? true}
        write={writeCompatInsert} disabled={baseDisabled} feedbackOf={feedbackOf} />}
      <PackageList t={t} status={native} />
    </KnobsPanel>
  )
}
