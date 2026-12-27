import type { Target } from '../platforms/targets.mts'

export const STATUS_PATH = '/api/desktop-input/status'

type Platform = Target['os']
type Shortcuts = 'available' | 'limited' | 'off'
export type Capabilities = {
  accessibility: boolean
  microphone: 'prompt' | 'granted' | 'denied' | 'unavailable'
} & (
  | { session?: never; shortcuts: Shortcuts }
  | { session: 'x11'; shortcuts: Shortcuts | 'unsupported' }
  | { session: 'wayland'; shortcuts: 'unsupported' }
)

type Requirement = 'python' | 'gtk' | 'webkitgtk' | 'display' | 'webview2'
export type HelperFailure = 'launch' | 'timeout' | 'protocol' | 'stopped' | Requirement
export type PackageFailure = 'missing' | 'mismatch' | 'invalid' | 'panel'
type Component = { package: string; version: string; platform: Platform }
export type NativeStatus =
  | { state: 'web' }
  | { state: 'unsupported'; platform: string; arch: string }
  | (Component & { state: 'starting' })
  | (Component & { state: 'ready'; capabilities: Capabilities })
  | (Component & { state: 'failed'; reason: PackageFailure | HelperFailure })

export function isRequirement(value: unknown, platform: Platform): value is Requirement {
  if (platform === 'win32') return value === 'webview2' || value === 'display'
  return platform === 'linux' && (value === 'python' || value === 'gtk' || value === 'webkitgtk' || value === 'display')
}

// The capability report crosses both IPC and the settings API. Keep it closed to private fields.
export function isCapabilities(value: unknown, platform: Platform): value is Capabilities {
  if (!value || typeof value !== 'object' || Object.keys(value).length !== (platform === 'linux' ? 4 : 3)) return false
  const { accessibility, microphone, shortcuts, session } = value as Record<string, unknown>
  if (typeof accessibility !== 'boolean'
    || (microphone !== 'prompt' && microphone !== 'granted' && microphone !== 'denied' && microphone !== 'unavailable')) return false
  if (platform === 'linux') {
    if (session === 'wayland') return shortcuts === 'unsupported'
    if (session !== 'x11') return false
    if (shortcuts === 'unsupported') return true
  }
  return shortcuts === 'available' || shortcuts === 'limited' || shortcuts === 'off'
}

export function isNativeStatus(value: unknown): value is NativeStatus {
  if (!value || typeof value !== 'object') return false
  const s = value as Record<string, unknown>
  if (s.state === 'web') return true
  if (s.state === 'unsupported') return typeof s.platform === 'string' && typeof s.arch === 'string'
  if (s.platform !== 'darwin' && s.platform !== 'win32' && s.platform !== 'linux') return false
  if (typeof s.package !== 'string' || typeof s.version !== 'string') return false
  if (s.state === 'ready') return isCapabilities(s.capabilities, s.platform)
  if (s.state === 'failed') return s.reason === 'missing' || s.reason === 'mismatch' || s.reason === 'invalid'
    || s.reason === 'panel' || s.reason === 'launch' || s.reason === 'timeout' || s.reason === 'protocol' || s.reason === 'stopped'
    || isRequirement(s.reason, s.platform)
  return s.state === 'starting'
}
