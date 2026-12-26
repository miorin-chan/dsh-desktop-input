/** Only accepted targets go here. The Host bundles this table and the packaging tool consumes it directly. */
export const targets = [
  {
    os: 'darwin', cpu: 'arm64', package: '@miorin/dsh-desktop-input-darwin-arm64', version: '0.1.0',
    executable: 'bin/desktop-input', backend: 'appkit', protocol: 1,
  },
] as const

export type Target = typeof targets[number]
