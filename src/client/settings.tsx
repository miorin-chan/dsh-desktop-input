import type {} from '@deepseek-ai/dsh-client-ui-plugin-manager/client'
import { Switch } from '@deepseek-ai/dsh-client-ui-primitives'
import type { ConfigForm, ConfigFormSnapshot } from '@deepseek-ai/dsh-client-ui-settings/client'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import { KnobRow, KnobsPanel, knobsFeedbackKey, knobsFeedbackTone, useKnobSave } from '@miorin/dsh-plugin-knobs-ui'
import { useId } from 'react'
import type { Preferences } from '../host'
import type { NS } from './labels'

export const SETTINGS = 'plugins.bundle.config'
export const PACKAGE = '@miorin/dsh-desktop-input'

export interface SettingsInjected {
  readonly write: (autoDictate: boolean) => Promise<boolean>
  readonly hooks: { readonly preferences: ConfigForm<Preferences> }
}

type SettingsProps = PropsRuntime<typeof SETTINGS> & PropsLocale<typeof NS> & InjectFace<SettingsInjected>

/** Plugin page switch controlling whether opening an empty floating editor starts dictation automatically. */
export function Settings({ view, t, write, usePreferences }: SettingsProps) {
  const { status, writable, value } = usePreferences((form: ConfigFormSnapshot<Preferences>) => form)
  const save = useKnobSave(write)
  const description = useId()
  if (view !== 'page') return null

  const saving = save.pending !== undefined
  const disabled = status !== 'ready' || !writable || saving
  const checked = save.pending ?? (value?.autoDictate ?? true)
  const toggle = () => { if (!disabled) void save.commit(!checked) }
  const feedback = knobsFeedbackKey({ status, writable, saving, failed: save.failed })
  return (
    <KnobsPanel scope={PACKAGE} heading={t('heading')}>
      <KnobRow
        title={t('autoDictate')}
        onTitleClick={disabled ? undefined : toggle}
        description={t('autoDictateHint')}
        descriptionId={description}
        feedback={feedback && { text: t(feedback), tone: knobsFeedbackTone(feedback) }}
        control={<Switch label={t('autoDictate')} checked={checked} onChange={toggle} disabled={disabled} describedBy={description} />}
      />
    </KnobsPanel>
  )
}
