export const STATUS_PATH = '/api/desktop-input/status'

export interface Capabilities {
  accessibility: boolean
  microphone: 'prompt' | 'granted' | 'denied' | 'unavailable'
  shortcuts: 'available' | 'limited' | 'off'
}

export type HelperFailure = 'launch' | 'timeout' | 'protocol' | 'stopped'
export type PackageFailure = 'missing' | 'mismatch' | 'invalid' | 'panel'
type Component = { package: string; version: string }
export type NativeStatus =
  | { state: 'web' }
  | { state: 'unsupported'; platform: string; arch: string }
  | (Component & { state: 'starting' })
  | (Component & { state: 'ready'; capabilities: Capabilities })
  | (Component & { state: 'failed'; reason: PackageFailure | HelperFailure })

// The capability report crosses both IPC and the settings API. Keep it closed to private fields.
export function isCapabilities(value: unknown): value is Capabilities {
  if (!value || typeof value !== 'object' || Object.keys(value).length !== 3) return false
  const { accessibility, microphone, shortcuts } = value as Partial<Capabilities>
  return typeof accessibility === 'boolean'
    && (microphone === 'prompt' || microphone === 'granted' || microphone === 'denied' || microphone === 'unavailable')
    && (shortcuts === 'available' || shortcuts === 'limited' || shortcuts === 'off')
}

export function isNativeStatus(value: unknown): value is NativeStatus {
  if (!value || typeof value !== 'object') return false
  const s = value as Record<string, unknown>
  if (s.state === 'web') return true
  if (s.state === 'unsupported') return typeof s.platform === 'string' && typeof s.arch === 'string'
  if (typeof s.package !== 'string' || typeof s.version !== 'string') return false
  if (s.state === 'ready') return isCapabilities(s.capabilities)
  if (s.state === 'failed') return s.reason === 'missing' || s.reason === 'mismatch' || s.reason === 'invalid'
    || s.reason === 'panel' || s.reason === 'launch' || s.reason === 'timeout' || s.reason === 'protocol' || s.reason === 'stopped'
  return s.state === 'starting'
}
