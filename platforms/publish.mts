import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { targets } from './targets.mts'

const main = JSON.parse(readFileSync('package.json', 'utf8'))
const [native] = targets
const registry = 'https://registry.npmjs.org/'
const dry = process.argv.includes('--dry-run')
assert.equal(main.name, '@miorin/dsh-desktop-input')
assert.equal(main.optionalDependencies[native.package], native.version)
if (!dry) {
  assert.equal(process.env.GITHUB_REPOSITORY, 'miorin-chan/dsh-desktop-input')
  assert.equal(process.env.GITHUB_REF, `refs/tags/v${main.version}`)
}
const files = readdirSync('dist', { recursive: true, encoding: 'utf8' }).filter(f => f.endsWith('.tgz'))
assert.equal(files.length, 2)
const offline = resolve('desktop-input')
mkdirSync('release', { recursive: true })

async function deliver(name: string, version: string, tag: string, directory: string) {
  const file = `${name.slice(1).replace('/', '-')}-${version}.tgz`
  const candidate = files.find(f => f.split('/').at(-1) === file)
  assert.ok(candidate, `Missing ${file}`)
  const source = resolve('dist', candidate)
  const spec = `${name}@${version}`
  const manifest = JSON.parse(execFileSync('tar', ['-xOzf', source, 'package/package.json'], { encoding: 'utf8' }))
  assert.equal(manifest.name, name)
  assert.equal(manifest.version, version)
  assert.ok(!manifest.private && !manifest.scripts && !manifest.devDependencies)
  assert.equal(manifest.repository.url, main.repository.url)
  if (name === main.name) assert.deepEqual(manifest.optionalDependencies, main.optionalDependencies)
  else {
    assert.deepEqual(manifest.os, [native.os])
    assert.deepEqual(manifest.cpu, [native.cpu])
  }
  const publish = () => execFileSync('npx', ['--yes', 'npm@12.2.3', 'publish', source,
    dry ? '--dry-run' : '--provenance', '--access', 'public', '--tag', tag, '--ignore-scripts',
    '--registry', registry], { stdio: 'inherit' })
  let bytes = readFileSync(source)
  if (dry) publish()
  else {
    const url = registry + name.replace('/', '%2f') + '/' + version
    const lookup = () => fetch(url, { headers: { 'cache-control': 'no-cache' }, signal: AbortSignal.timeout(15000) })
    let res = await lookup()
    if (res.status === 404) {
      publish()
      for (let i = 0; i < 30 && res.status === 404; i++) {
        await delay(4000)
        res = await lookup()
      }
    }
    assert.ok(res.ok, `${spec} lookup failed (${res.status})`)
    const info = await res.json()
    assert.equal(info.name, name)
    assert.equal(info.version, version)
    assert.equal(info.repository.url, main.repository.url)
    assert.equal(new URL(info.dist.tarball).origin, new URL(registry).origin)
    const response = await fetch(info.dist.tarball, { signal: AbortSignal.timeout(30000) })
    assert.ok(response.ok)
    bytes = Buffer.from(await response.arrayBuffer())
    assert.equal('sha512-' + createHash('sha512').update(bytes).digest('base64'), info.dist.integrity)
  }
  const archive = join('release', file)
  writeFileSync(archive, bytes)
  mkdirSync(directory, { recursive: true })
  execFileSync('tar', ['-xzf', archive, '--strip-components=1', '-C', directory])
  const installed = JSON.parse(readFileSync(join(directory, 'package.json'), 'utf8'))
  assert.equal(installed.name, name)
  assert.equal(installed.version, version)
  console.log(`${dry ? 'Built' : 'Fetched'} ${spec}`)
  return installed
}

const dependency = join(offline, 'node_modules', native.package)
const component = await deliver(native.package, native.version, 'latest', dependency)
const executable = join(dependency, native.executable)
assert.equal(component.desktopInput.protocol, native.protocol)
assert.equal(component.desktopInput.backend, native.backend)
assert.equal(component.desktopInput.sha256, createHash('sha256').update(readFileSync(executable)).digest('hex'))
execFileSync('codesign', ['--verify', executable])
execFileSync('lipo', ['-verify_arch', native.cpu, executable])
const consumer = await deliver(main.name, main.version, 'dsh-0.4.0', offline)
assert.deepEqual(consumer.optionalDependencies, main.optionalDependencies)
execFileSync('tar', ['-czf', `release/desktop-input-${main.version}-darwin-arm64-offline.tar.gz`, 'desktop-input'], {
  env: { ...process.env, COPYFILE_DISABLE: '1' },
})
