/** One record per package. The Linux zipapp has no machine code and serves both architectures. */
export const targets = [
  {
    id: 'darwin-arm64', os: 'darwin', cpus: ['arm64'], package: '@miorin/dsh-desktop-input-darwin-arm64', version: '0.1.0',
    executable: 'bin/desktop-input', backend: 'appkit', protocol: 1,
  },
  {
    id: 'win32-x64', os: 'win32', cpus: ['x64'], package: '@miorin/dsh-desktop-input-win32-x64', version: '0.1.1',
    executable: 'bin/desktop-input.exe', backend: 'webview2', protocol: 1,
  },
  {
    id: 'linux', os: 'linux', cpus: ['x64', 'arm64'], package: '@miorin/dsh-desktop-input-linux', version: '0.1.0',
    executable: 'bin/desktop-input.pyz', backend: 'webkitgtk', protocol: 1,
  },
] as const

export type Target = typeof targets[number]

export function targetFor(platform: string, arch: string): Target | undefined {
  return targets.find(t => t.os === platform && t.cpus.some(cpu => cpu === arch))
}
