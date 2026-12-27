import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { chmod, copyFile, mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { boot, loadOverlayPatches } from '@deepseek-ai/dsh-app-boot'
import { targets } from '../platforms/targets.mts'
import { STATUS_PATH, isNativeStatus } from '../src/status.ts'

const root = fileURLToPath(new URL('../', import.meta.url))
const mac = process.platform === 'darwin' && process.arch === 'arm64'
const packaged = process.env.DSH_INPUT_TEST_BUNDLE && resolve(process.env.DSH_INPUT_TEST_BUNDLE)
const [target] = targets
const component = { package: target.package, version: target.version, platform: target.os }

// Boot the bundle's actual patch with the DSH Loader in a private directory. Only the launcher's
// profile facts are supplied by the fixture. No running Desktop or user profile is needed.
async function fixture(t, name, setup?, bundle = root) {
  const base = await realpath(tmpdir())
  const home = await mkdtemp(join(base, 'dsh-input-test-'))
  const dir = join(home, 'profiles', name)
  const config = join(dir, 'cordis.yml')
  const saved = process.env.DSH_HOME
  process.env.DSH_HOME = home
  let ctx
  t.after(async () => {
    await ctx?.fiber.dispose()
    if (saved === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = saved
    assert.equal(await realpath(home), home)
    assert.ok(home.startsWith(join(base, 'dsh-input-test-')))
    await rm(home, { recursive: true })
  })
  const scope = join(dir, 'node_modules', '@miorin')
  await mkdir(scope, { recursive: true })
  await symlink(bundle, join(scope, 'dsh-desktop-input'), 'junction')
  // Cordis uses the profile's package scope when the native Node loader is unavailable.
  await writeFile(join(dir, 'package.json'), JSON.stringify({ private: true }))
  await writeFile(config, '[]\n')
  const events = []
  const profile = { name, home, dir, cwd: home, installAnchor: config, overlayPaths: [],
    patchPath: join(dir, 'cordis.patch.yml'), startedBundles: ['@miorin/dsh-desktop-input'] }
  const patches = loadOverlayPatches('input-test', join(bundle, 'cordis.patch.yml'))
  patches.push({ id: 'dsh-desktop-input', config: { shortcuts: [], dictationShortcuts: [] } })
  let route
  ctx = await boot('input-test', config, patches, host => {
    host.provide('profileContext', profile)
    host.provide('connection', { fetch: { register(value) {
      assert.equal(route, undefined)
      route = value
      return () => { route = undefined }
    } } })
    host.logger.exporter({ export: ({ args }) => events.push(args) })
    setup?.(host)
  })
  const entry = [...ctx.loader.entries()].find(item => item.options.id === 'dsh-desktop-input')
  assert.ok(entry)
  assert.equal(entry.fiber?.state, 2, 'Cordis FiberState.ACTIVE (compile-time enum)')
  async function status() {
    if (!route) return undefined
    assert.equal(route.path, STATUS_PATH)
    assert.deepEqual(route.methods, ['GET'])
    const response = await route.fetch(new Request(`http://127.0.0.1${STATUS_PATH}`, { method: 'GET' }))
    assert.equal(response.headers.get('cache-control'), 'no-store')
    const body = await response.json()
    assert.ok(isNativeStatus(body))
    return body
  }
  return { ctx, entry, events, status }
}

test('Web profile loads without owning a desktop process', async t => {
  const configured = []
  const { entry, status } = await fixture(t, 'web', host => {
    host.provide('settings', {
      describe: () => [{ ns: 'locale', value: { preference: 'zh' } }],
      configure: (policy, fiber) => { configured.push([policy, fiber]); return () => {} },
    })
  }, packaged || root)
  assert.equal(configured.length, 1)
  assert.deepEqual(configured[0][0], { auto: false })
  assert.ok(configured[0][1] === entry.fiber.ctx.fiber)
  assert.ok(!entry.fiber.getEffects().some(effect => effect.label === 'desktop-input: native panel'))
  assert.deepEqual(await status(), { state: 'web' })
})

test('WebKit dictation, waveform, refinement and single-use Mac destination', { skip: !mac }, () => {
  const output = execFileSync(join(root, 'node_modules', target.package, target.executable), [join(root, 'bin/panel.js'), '--self-test'],
    { encoding: 'utf8', timeout: process.env.CI ? 120_000 : 60_000, killSignal: 'SIGKILL' })
  assert.equal(output.trim(), 'PASS')
})

async function isolatedBundle(t) {
  const bundle = await mkdtemp(join(await realpath(tmpdir()), 'dsh-input-bundle-'))
  t.after(() => rm(bundle, { recursive: true }))
  for (const file of ['package.json', 'index.js', 'cordis.patch.yml']) await copyFile(join(root, file), join(bundle, file))
  await mkdir(join(bundle, 'bin'))
  const panel = join(bundle, 'bin/panel.js')
  await writeFile(panel, '// test')
  const native = join(bundle, 'node_modules', target.package)
  const helper = join(native, target.executable)
  const capabilities = { accessibility: false, microphone: 'prompt', shortcuts: 'off' }
  async function install(greeting = JSON.stringify({ type: 'ready', protocol: 1, backend: 'appkit', capabilities })) {
    await mkdir(join(native, 'bin'), { recursive: true })
    const script = `#!/bin/sh\nprintf '%s\\n' '${greeting}'\nexec cat > "$0.log"\n`
    await writeFile(helper, script, { mode: 0o755 })
    const manifest = { name: target.package, version: target.version, os: [target.os], cpu: target.cpus,
      exports: { './package.json': './package.json' }, desktopInput: {
        executable: target.executable, protocol: target.protocol, backend: target.backend,
        sha256: createHash('sha256').update(script).digest('hex'),
      } }
    await writeFile(join(native, 'package.json'), JSON.stringify(manifest))
    return manifest
  }
  return { bundle, native, helper, panel, install, capabilities }
}

test('missing package ignores legacy executable and recovers on re-enable after repair', { skip: !mac }, async t => {
  const { bundle, install, capabilities } = await isolatedBundle(t)
  await writeFile(join(bundle, 'bin/desktop-input'), '#!/bin/sh\nexit 1\n', { mode: 0o755 })
  const { status, entry } = await fixture(t, 'desktop', undefined, bundle)
  assert.deepEqual(await status(), { state: 'failed', ...component, reason: 'missing' })
  assert.ok(!entry.fiber.getEffects().some(effect => effect.label === 'desktop-input: native panel'))
  await entry.update({ disabled: true })
  await install()
  await entry.update({ disabled: false })
  await t.waitFor(async () => assert.deepEqual(await status(), { state: 'ready', ...component, capabilities }))
})

test('broken components cannot start or acquire a destination', { skip: !mac }, async t => {
  for (const [problem, reason] of [['version', 'mismatch'], ['protocol', 'mismatch'], ['cpu', 'mismatch'],
    ['permission', 'invalid'], ['corrupt', 'invalid'], ['escape', 'invalid'], ['redirect', 'invalid'], ['panel', 'panel']]) {
    await t.test(problem, async t => {
      const { bundle, helper, native, install, panel } = await isolatedBundle(t)
      const manifest = await install()
      if (problem === 'permission') await chmod(helper, 0o644)
      if (problem === 'corrupt') await writeFile(helper, 'bad')
      if (problem === 'panel') await writeFile(panel, '')
      if (problem === 'escape') {
        await copyFile(helper, join(bundle, 'outside'))
        await rm(helper)
        await symlink(join(bundle, 'outside'), helper)
      }
      if (problem === 'version') manifest.version = '0.0.0'
      if (problem === 'protocol') manifest.desktopInput.protocol++
      if (problem === 'cpu') manifest.cpu = ['x64']
      if (problem === 'redirect') {
        manifest.exports['./package.json'] = './alternate/package.json'
        await mkdir(join(native, 'alternate/bin'), { recursive: true })
        await copyFile(helper, join(native, 'alternate', target.executable))
        await writeFile(join(native, 'alternate/package.json'), JSON.stringify(manifest))
      }
      await writeFile(join(native, 'package.json'), JSON.stringify(manifest))
      const { status } = await fixture(t, 'desktop', undefined, bundle)
      assert.deepEqual(await status(), { state: 'failed', ...component, reason })
    })
  }
})

test('an old greeting fails after launch and the diagnostic survives process cleanup', { skip: !mac }, async t => {
  const { bundle, install } = await isolatedBundle(t)
  await install('READY')
  const { status } = await fixture(t, 'desktop', undefined, bundle)
  await t.waitFor(async () => assert.deepEqual(await status(), { state: 'failed', ...component, reason: 'protocol' }))
})

test('switch changes reach a running helper once each', { skip: !mac }, async t => {
  const { bundle, helper, install, capabilities } = await isolatedBundle(t)
  await install()
  const { entry, status } = await fixture(t, 'desktop', undefined, bundle)
  const received = async () => (await readFile(`${helper}.log`, 'utf8')).trim().split('\n').map(line => JSON.parse(line))
    .filter(({ event }) => event === 'autoDictate' || event === 'compatInsert')
  const initial = [{ event: 'autoDictate', value: false }, { event: 'compatInsert', value: true }]
  await t.waitFor(async () => assert.deepEqual(await received(), initial), { timeout: 5000 })
  assert.deepEqual(await status(), { state: 'ready', ...component, capabilities })
  await entry.update({ config: { compatInsert: false } })
  await entry.update({ config: { compatInsert: false, autoDictate: true } })
  await t.waitFor(async () => assert.deepEqual(await received(),
    [...initial, { event: 'compatInsert', value: false }, { event: 'autoDictate', value: true }]), { timeout: 5000 })
})

test('desktop disable, re-enable and shutdown each join the native process', { skip: !mac && !packaged }, async t => {
  const { ctx, entry, events, status } = await fixture(t, 'desktop', undefined, packaged || root)
  async function ready() {
    await t.waitFor(() => assert.ok(events.some(([message]) => message === 'Native input ready (pid %d)'),
      JSON.stringify(events)), { timeout: 18000 })
    const pids = events.filter(([message]) => message === 'Native input ready (pid %d)').map(([, pid]) => pid)
    assert.equal(pids.length, 1)
    assert.ok(Number.isInteger(pids[0]) && pids[0] > 0)
    process.kill(pids[0], 0)
    events.length = 0
    return pids[0]
  }
  const first = await ready()
  const initial = await status()
  assert.equal(initial.state, 'ready')
  assert.equal(initial.platform, process.platform)
  const { session } = initial.capabilities
  if (process.platform === 'linux' && ['wayland', 'x11'].includes(process.env.GDK_BACKEND)) {
    assert.equal(session, process.env.GDK_BACKEND)
  }
  assert.equal(initial.capabilities.shortcuts, session === 'wayland' ? 'unsupported' : 'off')
  await entry.update({ config: { shortcuts: [], dictationShortcuts: ['F13'], autoDictate: false } })
  if (session === 'wayland') assert.equal((await status()).capabilities.shortcuts, 'unsupported')
  else await t.waitFor(async () => assert.ok(['available', 'limited'].includes((await status()).capabilities.shortcuts)))
  process.kill(first, 0)
  assert.equal(events.filter(([message]) => message === 'Native input ready (pid %d)').length, 0)
  await entry.update({ disabled: true })
  assert.equal(await status(), undefined)
  assert.throws(() => process.kill(first, 0), { code: 'ESRCH' })
  await entry.update({ disabled: false })
  const second = await ready()
  assert.notEqual(second, first)
  await ctx.fiber.dispose()
  assert.equal(await status(), undefined)
  assert.throws(() => process.kill(second, 0), { code: 'ESRCH' })
})
