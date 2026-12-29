import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { pathToFileURL } from 'node:url'
import { verifyDarwinMachO } from '../platforms/macho.mts'
import { targets, targetFor } from '../platforms/targets.mts'
import { resolveHelper } from '../src/host/platform.ts'
import { isNativeStatus } from '../src/status.ts'
import { startHelper } from '../src/host/helper.ts'

test('resolve only the exact local package for the Host OS and CPU, even with all components present', async t => {
  const base = await realpath(tmpdir())
  const home = await mkdtemp(join(base, 'desktop input '))
  t.after(async () => {
    assert.equal(dirname(await realpath(home)), base)
    await rm(home, { recursive: true })
  })
  const root = join(home, 'bundle')
  await mkdir(root)
  const link = join(home, 'linked')
  await symlink(root, link, 'junction')
  const entry = join(root, 'index.js')
  const panel = join(root, 'bin', 'panel.js')
  await mkdir(dirname(panel))
  await writeFile(entry, '')
  await writeFile(panel, '/* private panel */')
  const resolve = target => resolveHelper(pathToFileURL(entry).href, target)
  const expected = [
    ['darwin', 'arm64', 'appkit'], ['win32', 'x64', 'webview2'], ['linux', 'x64', 'webkitgtk'], ['linux', 'arm64', 'webkitgtk'],
  ]
  for (const [platform, arch, backend] of expected) assert.equal(targetFor(platform, arch)?.backend, backend)
  for (const [platform, arch] of [['win32', 'arm64'], ['linux', 'ia32'], ['darwin', 'x64'], ['aix', 'x64']]) {
    assert.equal(targetFor(platform, arch), undefined)
  }
  assert.equal(targetFor('linux', 'x64'), targetFor('linux', 'arm64'))
  for (const target of targets) {
    assert.deepEqual(resolve(target), { ok: false, reason: 'missing' })
    const dir = join(root, 'node_modules', target.package)
    const executable = join(dir, target.executable)
    await mkdir(dirname(executable), { recursive: true })
    await writeFile(executable, target.backend, { mode: target.os === 'linux' ? 0o644 : 0o755 })
    const manifest = {
      name: target.package, version: target.version, os: [target.os], cpu: target.cpus,
      exports: { './package.json': './package.json' },
      desktopInput: { backend: target.backend, executable: target.executable, protocol: target.protocol,
        sha256: createHash('sha256').update(target.backend).digest('hex') },
    }
    const save = overrides => writeFile(join(dir, 'package.json'), JSON.stringify({ ...manifest, ...overrides }))
    await save({ cpu: ['ia32'] })
    assert.deepEqual(resolve(target), { ok: false, reason: 'mismatch' })
    await save({ version: '0.0.1' })
    assert.deepEqual(resolve(target), { ok: false, reason: 'mismatch' })
    await save({})
  }
  for (const target of targets) {
    const executable = join(root, 'node_modules', target.package, target.executable)
    assert.deepEqual(resolve(target), { ok: true, executable, panel })
    assert.deepEqual(resolveHelper(pathToFileURL(join(link, 'index.js')).href, target), { ok: true, executable, panel })
    await writeFile(executable, 'corrupt')
    assert.deepEqual(resolve(target), { ok: false, reason: 'invalid' })
  }
})

test('only Linux accepts a session and Wayland cannot advertise X11 grabs', () => {
  const component = { package: 'p', version: '1.0.0', platform: 'linux' }
  const caps = { shortcuts: 'available', accessibility: true, microphone: 'granted' }
  const ready = capabilities => ({ ...component, state: 'ready', capabilities })
  assert.ok(isNativeStatus(ready({ ...caps, session: 'x11' })))
  assert.ok(isNativeStatus(ready({ ...caps, session: 'wayland', shortcuts: 'unsupported' })))
  assert.ok(!isNativeStatus(ready(caps)))
  assert.ok(!isNativeStatus(ready({ ...caps, session: 'wayland' })))
  assert.ok(!isNativeStatus(ready({ ...caps, session: 'x11', name: 'app' })))
  assert.ok(!isNativeStatus({ ...ready({ ...caps, session: 'x11' }), platform: 'win32' }))
  for (const reason of ['python', 'gtk', 'webkitgtk', 'display']) {
    assert.ok(isNativeStatus({ ...component, state: 'failed', reason }))
    assert.ok(!isNativeStatus({ ...component, state: 'failed', reason, platform: 'darwin' }))
  }
})

test('Linux launches isolated system Python and retains the first launch diagnostic after EOF',
  { skip: process.platform === 'win32' }, async t => {
    const base = await realpath(tmpdir())
    const root = await mkdtemp(join(base, 'desktop-input-python-'))
    const program = join(root, 'probe.py')
    const target = targetFor('linux', 'arm64')!
    const reports = []
    await writeFile(program, `import sys, json
assert sys.flags.isolated and sys.argv[1:] == ['a b/panel.js']
print(json.dumps(dict(type='unavailable', reason='display')), flush=True)
`)
    const stop = startHelper(program, ['a b/panel.js'], { info() {}, warn() {} }, { target,
      onFailure: reason => reports.push(reason), onCapabilities: value => reports.push(value) })
    t.after(async () => {
      await stop()
      assert.equal(dirname(await realpath(root)), base)
      await rm(root, { recursive: true })
    })
    // Allow the helper's own 15 s handshake deadline to report a cold-start failure.
    await t.waitFor(() => assert.ok(reports.length), { timeout: 18_000 })
    assert.deepEqual(reports, ['display'])
    await stop()
    assert.deepEqual(reports, ['display'])
  })

test('verifyDarwinMachO accepts signed arm64 Mach-O executables and rejects fat, wrong-CPU or unsigned binaries', () => {
  const valid = Buffer.alloc(64)
  valid.writeUInt32LE(0xfeedfacf, 0)
  valid.writeUInt32LE(0x0100000c, 4)
  valid.writeUInt32LE(2, 12)
  valid.writeUInt32LE(1, 16)
  valid.writeUInt32LE(16, 20)
  valid.writeUInt32LE(0x1d, 32)
  valid.writeUInt32LE(16, 36)
  valid.writeUInt32LE(48, 40)
  valid.writeUInt32LE(16, 44)
  verifyDarwinMachO(valid, ['arm64'])

  const fat = Buffer.from(valid)
  fat.writeUInt32LE(0xbebafeca, 0)
  assert.throws(() => verifyDarwinMachO(fat, ['arm64']), /Expected single-architecture 64-bit Mach-O executable/)

  const x86 = Buffer.from(valid)
  x86.writeUInt32LE(0x01000007, 4)
  assert.throws(() => verifyDarwinMachO(x86, ['arm64']), /Expected arm64 Mach-O CPU_TYPE_ARM64/)

  const unsigned = Buffer.from(valid)
  unsigned.writeUInt32LE(0x01, 32)
  assert.throws(() => verifyDarwinMachO(unsigned, ['arm64']), /Missing Mach-O LC_CODE_SIGNATURE/)

  const badRange = Buffer.from(valid)
  badRange.writeUInt32LE(32, 44)
  assert.throws(() => verifyDarwinMachO(badRange, ['arm64']), /Invalid Mach-O code signature range/)
})
