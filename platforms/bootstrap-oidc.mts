// Run interactively from this checkout. All packages trust the same repository and workflow.
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { targets } from './targets.mts'

const registry = 'https://registry.npmjs.org/'
const repo = 'miorin-chan/dsh-desktop-input'
const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
const args = process.argv.slice(2)
const dry = args.includes('--dry-run')
const requested = new Set(args.filter(arg => arg !== '--dry-run'))
for (const id of requested) {
  if (!targets.some(t => t.id === id)) throw Error(`Unknown native target: ${id}`)
}
// Onboarding another platform must not replace the other packages' trust settings.
const packages = requested.size ? targets.filter(t => requested.has(t.id)).map(t => t.package)
  : [...targets.map(t => t.package), pkg.name as string]
if (!dry && !process.stdin.isTTY) throw Error('Run in a foreground terminal for npm 2FA')

function pnpm(args: string[], cwd?: string) {
  const command = [...args, '--registry', registry]
  if (dry) console.log('pnpm', ...command)
  else execFileSync('pnpm', command, { cwd, stdio: 'inherit' })
}

function npm(args: string[], cwd?: string) {
  const command = ['--yes', 'npm@12.2.3', ...args, '--registry', registry]
  if (dry) console.log('npx', ...command)
  else execFileSync('npx', command, { cwd, stdio: 'inherit' })
}

for (const name of packages) {
  if (!/^@miorin\/dsh-desktop-input(?:-darwin-arm64|-win32-x64|-linux)?$/.test(name)) throw Error(`Unexpected package ${name}`)
  const response = await fetch(registry + name.replace('/', '%2f'))
  await response.body?.cancel()
  if (response.ok) continue
  if (response.status !== 404) throw Error(`npm lookup ${name} failed: ${response.status}`)
  const base = realpathSync(tmpdir())
  const cwd = mkdtempSync(join(base, 'desktop-input-stage-'))
  try {
    console.log(`Stage ${name}`)
    writeFileSync(join(cwd, 'package.json'), JSON.stringify({ name, version: '0.0.1-bootstrap.0', license: 'MIT' }))
    pnpm(['stage', 'publish', '--access', 'public', '--tag', 'stage'], cwd)
  } finally {
    if (dirname(cwd) === base && realpathSync(cwd) === cwd) rmSync(cwd, { recursive: true })
  }
}
for (const name of packages) {
  npm(['trust', 'github', name, '--file', 'publish.yml', '--repo', repo, '--allow-publish', '--yes'])
  npm(['trust', 'list', name])
}
