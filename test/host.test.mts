import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { copyFile, mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { boot, loadOverlayPatches } from '@deepseek-ai/dsh-app-boot'

const root = fileURLToPath(new URL('../', import.meta.url))
const mac = process.platform === 'darwin'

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
  await writeFile(config, '[]\n')
  const events = []
  const profile = { name, home, dir, cwd: home, installAnchor: config, overlayPaths: [],
    patchPath: join(dir, 'cordis.patch.yml'), startedBundles: ['@miorin/dsh-desktop-input'] }
  const patches = loadOverlayPatches('input-test', join(root, 'cordis.patch.yml'))
  ctx = await boot('input-test', config, patches, host => {
    host.provide('profileContext', profile)
    host.logger.exporter({ export: ({ args }) => events.push(args) })
    setup?.(host)
  })
  const entry = [...ctx.loader.entries()].find(item => item.options.id === 'dsh-desktop-input')
  assert.ok(entry)
  assert.equal(entry.fiber?.state, 2, 'Cordis FiberState.ACTIVE (compile-time enum)')
  return { ctx, entry, events }
}

test('Web profile loads without owning a desktop process', async t => {
  const configured = []
  const { entry } = await fixture(t, 'web', host => {
    host.provide('settings', {
      describe: () => [{ ns: 'locale', value: { preference: 'zh' } }],
      configure: (policy, fiber) => { configured.push([policy, fiber]); return () => {} },
    })
  })
  assert.equal(configured.length, 1)
  assert.deepEqual(configured[0][0], { auto: false })
  assert.ok(configured[0][1] === entry.fiber.ctx.fiber)
  assert.ok(!entry.fiber.getEffects().some(effect => effect.label === 'desktop-input: macOS panel'))
})

test('WebKit dictation, waveform, refinement and single-use Mac destination', { skip: !mac }, () => {
  const output = execFileSync(join(root, 'bin/desktop-input'), [join(root, 'bin/panel.js'), '--self-test'],
    { encoding: 'utf8', timeout: 20000, killSignal: 'SIGKILL' })
  assert.equal(output.trim(), 'PASS')
})

test('switch changes reach a running helper once each', { skip: !mac }, async t => {
  // The built Host is self-contained, so a copy can own a helper that only records its input.
  const bundle = await mkdtemp(join(await realpath(tmpdir()), 'dsh-input-bundle-'))
  t.after(() => rm(bundle, { recursive: true }))
  for (const file of ['package.json', 'index.js', 'cordis.patch.yml']) await copyFile(join(root, file), join(bundle, file))
  await mkdir(join(bundle, 'bin'))
  const helper = join(bundle, 'bin/desktop-input')
  await writeFile(helper, '#!/bin/sh\nprintf "READY\\n"\nexec cat > "$0.log"\n', { mode: 0o755 })
  const { entry } = await fixture(t, 'desktop', undefined, bundle)
  const received = async () => (await readFile(`${helper}.log`, 'utf8')).trim().split('\n').map(line => JSON.parse(line))
    .filter(({ event }) => event === 'autoDictate' || event === 'compatInsert')
  const initial = [{ event: 'autoDictate', value: false }, { event: 'compatInsert', value: true }]
  await t.waitFor(async () => assert.deepEqual(await received(), initial), { timeout: 5000 })
  await entry.update({ config: { compatInsert: false } })
  await entry.update({ config: { compatInsert: false, autoDictate: true } })
  await t.waitFor(async () => assert.deepEqual(await received(),
    [...initial, { event: 'compatInsert', value: false }, { event: 'autoDictate', value: true }]), { timeout: 5000 })
})

test('desktop disable, re-enable and shutdown each join the native process', { skip: !mac }, async t => {
  const { ctx, entry, events } = await fixture(t, 'desktop')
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
  await entry.update({ config: { shortcuts: ['Option+Space'], dictationShortcuts: ['F13'], autoDictate: true } })
  process.kill(first, 0)
  assert.equal(events.filter(([message]) => message === 'Native input ready (pid %d)').length, 0)
  await entry.update({ disabled: true })
  assert.throws(() => process.kill(first, 0), { code: 'ESRCH' })
  await entry.update({ disabled: false })
  const second = await ready()
  assert.notEqual(second, first)
  await ctx.fiber.dispose()
  assert.throws(() => process.kill(second, 0), { code: 'ESRCH' })
})
