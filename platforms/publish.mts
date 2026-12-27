import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { pathToFileURL } from 'node:url'
import { resolveHelper } from '../src/host/platform.ts'
import { targets, type Target } from './targets.mts'

const main = JSON.parse(readFileSync('package.json', 'utf8'))
const registry = 'https://registry.npmjs.org/'
const dry = process.argv.includes('--dry-run')
assert.equal(main.name, '@miorin/dsh-desktop-input')
assert.deepEqual(main.optionalDependencies, Object.fromEntries(targets.map(t => [t.package, t.version])))
if (!dry) {
  assert.equal(process.env.GITHUB_REPOSITORY, 'miorin-chan/dsh-desktop-input')
  if (process.env.GITHUB_EVENT_NAME === 'workflow_dispatch') {
    assert.equal(process.env.GITHUB_REF, 'refs/heads/main')
    assert.equal(process.env.NPM_RELEASE_VERSION, main.version, 'Enter the exact plugin version to publish')
  } else {
    assert.equal(process.env.GITHUB_EVENT_NAME, 'push')
    assert.equal(process.env.GITHUB_REF, `refs/tags/v${main.version}`)
  }
}
const files = readdirSync('dist', { recursive: true, encoding: 'utf8' }).filter(f => f.endsWith('.tgz'))
assert.equal(files.length, targets.length + 1)
const release = resolve('release')
mkdirSync(release, { recursive: true })

function inspect(archive: string, target?: Target) {
  const manifest = JSON.parse(execFileSync('tar', ['-xOzf', archive, 'package/package.json'], { encoding: 'utf8' }))
  assert.equal(manifest.name, target?.package ?? main.name)
  assert.equal(manifest.version, target?.version ?? main.version)
  assert.ok(!manifest.private && !manifest.scripts && !manifest.devDependencies && !manifest.dependencies)
  assert.equal(manifest.repository.url, main.repository.url)
  const paths = execFileSync('tar', ['-tzf', archive], { encoding: 'utf8' }).trim().split('\n')
  if (target) {
    assert.deepEqual(manifest.os, [target.os])
    assert.deepEqual(manifest.cpu, target.cpus)
    assert.ok(!manifest.dsh && !manifest.optionalDependencies)
    const expected = ['package/package.json', `package/${target.executable}`]
    if (target.os === 'win32') expected.push('package/THIRD-PARTY-NOTICES.md')
    assert.deepEqual(paths.sort(), expected.sort())
    const bytes = execFileSync('tar', ['-xOzf', archive, `package/${target.executable}`], { maxBuffer: 64 << 20 })
    assert.deepEqual(manifest.desktopInput, { protocol: target.protocol, backend: target.backend,
      executable: target.executable, sha256: createHash('sha256').update(bytes).digest('hex') })
  } else {
    assert.deepEqual(manifest.optionalDependencies, main.optionalDependencies)
    assert.deepEqual(manifest.dsh, main.dsh)
    assert.deepEqual(paths.filter(p => p.startsWith('package/bin/')), ['package/bin/panel.js'])
    for (const file of ['index.js', 'client.js', 'cordis.patch.yml']) assert.ok(paths.includes(`package/${file}`))
    assert.ok(paths.every(p => p.startsWith('package/') && !p.includes('/node_modules/') && !p.includes('/../')))
  }
}

function candidate(target?: Target) {
  const name = target?.package ?? main.name
  const version = target?.version ?? main.version
  const file = `${name.slice(1).replace('/', '-')}-${version}.tgz`
  const path = files.find(f => basename(f) === file)
  assert.ok(path, `Missing ${file}`)
  const source = resolve('dist', path)
  inspect(source, target)
  return { target, name, version, file, source }
}

// The version endpoint and the tarball may become public at different times. Only retry reads.
async function registryRead(url: string, deadline: number, allowMissing = false): Promise<Response> {
  for (;;) {
    const res = await fetch(url, { headers: { 'cache-control': 'no-cache' }, signal: AbortSignal.timeout(30000) })
    if (res.ok || (allowMissing && res.status === 404)) return res
    await res.body?.cancel()
    if ((res.status !== 404 && res.status !== 429 && res.status < 500) || Date.now() >= deadline) {
      throw Error(`Registry returned ${res.status} for ${url}`)
    }
    await delay(8000)
  }
}

async function deliver({ name, version, file, source, target }: ReturnType<typeof candidate>) {
  const spec = `${name}@${version}`
  let bytes = readFileSync(source)
  if (!dry) {
    const url = registry + name.replace('/', '%2f') + '/' + version
    const deadline = Date.now() + 10 * 60_000
    let res = await registryRead(url, deadline, true)
    const publishing = res.status === 404
    if (publishing) {
      await res.body?.cancel()
      execFileSync('npx', ['--yes', 'npm@12.2.3', 'publish', source, '--provenance', '--access', 'public',
        '--tag', target ? 'latest' : 'dsh-0.4.0', '--ignore-scripts', '--registry', registry], { stdio: 'inherit' })
      console.log(`Waiting for ${spec} on npm`)
      res = await registryRead(url, deadline)
    }
    const info = await res.json()
    assert.equal(info.name, name)
    assert.equal(info.version, version)
    assert.equal(info.repository.url, main.repository.url)
    assert.equal(new URL(info.dist.tarball).origin, new URL(registry).origin)
    if (publishing || !target) {
      assert.equal(info.dist.integrity, 'sha512-' + createHash('sha512').update(bytes).digest('base64'), `${spec} differs from the build`)
    }
    const response = await registryRead(info.dist.tarball, deadline)
    bytes = Buffer.from(await response.arrayBuffer())
    assert.equal('sha512-' + createHash('sha512').update(bytes).digest('base64'), info.dist.integrity)
  }
  const archive = join(release, file)
  writeFileSync(archive, bytes)
  inspect(archive, target)
  console.log(`${dry ? 'Built' : 'Fetched'} ${spec}`)
  return archive
}

// Inspect every candidate before publishing anything. Verify the actual registry archives again
// before publishing the consumer, including unchanged components reused from an earlier release.
const components = targets.map(t => candidate(t))
const consumer = candidate()
const base = realpathSync(tmpdir())
const stage = mkdtempSync(join(base, 'desktop-input-offline-'))
try {
  for (const part of components) {
    const target = part.target!
    const dir = join(stage, target.id, 'desktop-input')
    const dependency = join(dir, 'node_modules', target.package)
    mkdirSync(dependency, { recursive: true })
    execFileSync('tar', ['-xzf', await deliver(part), '--strip-components=1', '-C', dependency])
    const executable = join(dependency, target.executable)
    if (target.os === 'darwin') {
      execFileSync('codesign', ['--verify', executable])
      const archs = execFileSync('lipo', ['-archs', executable], { encoding: 'utf8' }).trim().split(/\s+/)
      assert.deepEqual(archs, target.cpus, 'Unexpected architectures in the packaged Mac helper')
    }
  }
  const archive = await deliver(consumer)
  for (const target of targets) {
    const cwd = join(stage, target.id)
    const dir = join(cwd, 'desktop-input')
    execFileSync('tar', ['-xzf', archive, '--strip-components=1', '-C', dir])
    const result = resolveHelper(pathToFileURL(join(dir, 'index.js')).href, target)
    assert.deepEqual(result, { ok: true, executable: join(dir, 'node_modules', target.package, target.executable),
      panel: join(dir, 'bin/panel.js') })
    const output = join(release, `desktop-input-${main.version}-${target.id}-offline`)
    const options = { cwd, env: { ...process.env, COPYFILE_DISABLE: '1' } }
    if (target.os === 'win32') {
      // zip updates an existing archive in place, which could retain obsolete entries.
      execFileSync('zip', ['-qr', 'package.zip', 'desktop-input'], options)
      writeFileSync(output + '.zip', readFileSync(join(cwd, 'package.zip')))
    } else execFileSync('tar', ['-czf', output + '.tar.gz', 'desktop-input'], options)
  }
} finally {
  if (existsSync(stage) && dirname(stage) === base && realpathSync(stage) === stage) rmSync(stage, { recursive: true })
}
