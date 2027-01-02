import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { access, constants, cp, glob, mkdir, mkdtemp, readFile, readdir, realpath, stat, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { basename, dirname, isAbsolute, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { targetFor, targets, type Target } from '../platforms/targets.mjs'

const root = await realpath(fileURLToPath(new URL('../', import.meta.url)))
const check = process.argv.includes('--check')
const pack = process.argv.includes('--pack')
const bin = join(root, 'bin')
const pkg = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'))
const pins = Object.fromEntries(targets.map(t => [t.package, t.version]))
const combinations = targets.flatMap(t => t.cpus.map(cpu => `${t.os}-${cpu}`))
assert.equal(new Set(combinations).size, combinations.length, 'Ambiguous native targets')
assert.equal(new Set(targets.map(t => t.id)).size, targets.length, 'Duplicate platform directory')
assert.equal(Object.keys(pins).length, targets.length, 'Duplicate platform package')
assert.deepEqual(pkg.optionalDependencies, pins, 'Sync optionalDependencies with platforms/targets.mts')
assert.deepEqual(pkg.dsh.bundle.platforms, [...new Set(targets.map(t => t.os))])

const json = (value: unknown) => JSON.stringify(value, null, 2) + '\n'

async function ensureFresh(executable: string, sources: string[]) {
  const built = await stat(executable)
  for (const source of sources) {
    if ((await stat(source)).mtimeMs > built.mtimeMs) throw Error('Stale native helper. Run pnpm run build.')
  }
}

async function buildMac(executable: string) {
  const dir = join(root, 'native/macos')
  const sources = (await readdir(dir)).filter(file => file.endsWith('.swift')).sort().map(file => join(dir, file))
  const info = join(dir, 'Info.plist')
  const args = ['swiftc', '-swift-version', '6', '-target', 'arm64-apple-macosx14.0',
    '-module-cache-path', join(bin, 'cache'), ...sources]
  if (check || pack) {
    if (check) execFileSync('xcrun', [...args, '-typecheck'], { stdio: 'inherit' })
    await access(executable, constants.X_OK)
    await ensureFresh(executable, [...sources, info])
  } else {
    execFileSync('xcrun', [...args, '-Xlinker', '-sectcreate', '-Xlinker', '__TEXT', '-Xlinker', '__info_plist',
      '-Xlinker', info, '-o', executable], { stdio: 'inherit' })
  }
  assert.equal(execFileSync('lipo', ['-archs', executable], { encoding: 'utf8' }).trim(), 'arm64')
  execFileSync('codesign', ['--verify', executable])
}

async function buildWindows(executable: string) {
  const cwd = join(root, 'native/windows')
  const env = { ...process.env, GOOS: 'windows', GOARCH: 'amd64', CGO_ENABLED: '0' }
  if (check || pack) {
    if (check) execFileSync('go', ['vet', './...'], { cwd, env, stdio: 'inherit' })
    const inputs = (await readdir(cwd)).filter(name => /(?:\.go|^go\.(?:mod|sum))$/.test(name))
    await ensureFresh(executable, inputs.map(name => join(cwd, name)))
  } else {
    execFileSync('go', ['build', '-mod=readonly', '-trimpath', '-buildvcs=false', '-ldflags=-H=windowsgui', '-o', executable, '.'],
      { cwd, env, stdio: 'inherit' })
  }
  const pe = await readFile(executable)
  const header = pe.readUInt32LE(0x3c)
  assert.equal(pe.readUInt16LE(0), 0x5a4d, 'Missing MZ header')
  assert.equal(pe.readUInt32LE(header), 0x4550, 'Missing PE signature')
  assert.equal(pe.readUInt16LE(header + 4), 0x8664, 'Expected Windows x64')
  assert.equal(pe.readUInt16LE(header + 24 + 68), 2, 'Expected Windows GUI subsystem')
}

async function buildPlatform(target: Target, output: string) {
  const executable = join(output, target.executable)
  if (!check && !pack) await mkdir(dirname(executable), { recursive: true })
  const files: string[] = [target.executable]
  let system: string
  switch (target.backend) {
    case 'appkit':
      system = 'macOS with Apple silicon'
      await buildMac(executable)
      break
    case 'webview2': {
      system = 'Windows x64'
      await buildWindows(executable)
      const source = join(root, 'native/windows/NOTICES.md')
      const notice = join(output, 'THIRD-PARTY-NOTICES.md')
      if (check || pack) assert.deepEqual(await readFile(notice), await readFile(source))
      else await cp(source, notice)
      files.push('THIRD-PARTY-NOTICES.md')
      break
    }
    case 'webkitgtk':
      system = 'Linux with GTK 3 and WebKitGTK'
      execFileSync('python3', ['-I', join(root, 'scripts/linux.py'), executable, ...(check || pack ? ['--check'] : [])],
        { stdio: 'inherit' })
      break
  }
  const manifest = join(output, 'package.json')
  const metadata = json({
    name: target.package, version: target.version, license: pkg.license,
    description: `Native helper for ${pkg.name} on ${system}. Install the main plugin in DSH Desktop.`,
    repository: pkg.repository, homepage: pkg.homepage, bugs: pkg.bugs, publishConfig: pkg.publishConfig,
    os: [target.os], cpu: target.cpus, files, exports: { './package.json': './package.json' },
    desktopInput: { protocol: target.protocol, backend: target.backend, executable: target.executable,
      sha256: createHash('sha256').update(await readFile(executable)).digest('hex') },
  })
  if (check || pack) assert.equal(await readFile(manifest, 'utf8'), metadata, 'Stale platform package')
  else await writeFile(manifest, metadata)
  const resolve = createRequire(join(root, 'index.js')).resolve
  assert.equal(await realpath(resolve(`${target.package}/package.json`)), manifest, 'Run pnpm install --frozen-lockfile')
  return { target, output, files }
}

/** Stage only consumer files. The linked offline directory and the registry tarballs use identical contents. */
async function stage(packages: Awaited<ReturnType<typeof buildPlatform>>[]) {
  const delivery = await mkdtemp(join(bin, 'delivery-'))
  const main = join(delivery, packages.length === 1 ? 'desktop-input' : 'common')
  await mkdir(main)
  const { scripts, devDependencies, ...manifest } = pkg
  await writeFile(join(main, 'package.json'), json({ ...manifest, optionalDependencies: pins }))
  for await (const file of glob(pkg.files, { cwd: root })) {
    await cp(join(root, file), join(main, file), { recursive: true })
  }
  for (const cwd of [main, ...packages.map(p => p.output)]) {
    // Both staged manifests omit scripts. pnpm pack rejects npm's --ignore-scripts flag.
    const args = ['pack', '--pack-destination', delivery]
    const cli = process.env.npm_execpath
    if (cli && isAbsolute(cli) && /^pnpm\.[cm]?js$/i.test(basename(cli))) {
      execFileSync(process.execPath, [cli, ...args], { cwd, stdio: 'inherit' })
    } else if (process.platform === 'win32') {
      throw Error('On Windows, invoke pack:platform through pnpm run so npm_execpath points to pnpm.')
    } else {
      execFileSync('pnpm', args, { cwd, stdio: 'inherit' })
    }
  }
  for (const { target, output, files } of packages) {
    const offline = packages.length === 1 ? main : join(delivery, target.id, 'desktop-input')
    if (offline !== main) await cp(main, offline, { recursive: true })
    const local = join(offline, 'node_modules', target.package)
    for (const file of ['package.json', ...files]) await cp(join(output, file), join(local, file))
    console.log(`Offline directory: ${offline}`)
  }
}

const requested = process.argv.filter(arg => arg.startsWith('--target=')).map(arg => arg.slice('--target='.length))
for (const id of requested) {
  if (!targets.some(t => t.id === id)) throw Error(`No native package for ${id}`)
}
const current = targetFor(process.platform, process.arch)
const selected = requested.length ? targets.filter(t => requested.includes(t.id))
  : process.argv.includes('--all') ? targets : current ? [current] : []
if (!selected.length && pack) throw Error(`No native package for ${process.platform}-${process.arch}`)
const built = []
for (const target of selected) built.push(await buildPlatform(target, join(bin, target.id)))
if (pack) await stage(built)
