import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { access, constants, cp, glob, mkdir, mkdtemp, readFile, readdir, realpath, stat, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { targets, type Target } from '../platforms/targets.mjs'

const root = await realpath(fileURLToPath(new URL('../', import.meta.url)))
const check = process.argv.includes('--check')
const pack = process.argv.includes('--pack')
const bin = join(root, 'bin')
const pkg = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'))
const pins = Object.fromEntries(targets.map(t => [t.package, t.version]))
assert.equal(new Set(targets.map(t => `${t.os}-${t.cpu}`)).size, targets.length, 'Ambiguous native targets')
assert.equal(Object.keys(pins).length, targets.length, 'Duplicate platform package')
assert.deepEqual(pkg.optionalDependencies, pins, 'Sync optionalDependencies with platforms/targets.mts')
assert.deepEqual(pkg.dsh.bundle.platforms, [...new Set(targets.map(t => t.os))])

const json = (value: unknown) => JSON.stringify(value, null, 2) + '\n'

async function buildMac(target: Target, output: string) {
  const dir = join(root, 'native/macos')
  const sources = (await readdir(dir)).filter(file => file.endsWith('.swift')).sort().map(file => join(dir, file))
  const executable = join(output, target.executable)
  const info = join(dir, 'Info.plist')
  const args = ['swiftc', '-swift-version', '6', '-target', `${target.cpu}-apple-macosx14.0`,
    '-module-cache-path', join(bin, 'cache'), ...sources]
  if (check || pack) {
    if (check) execFileSync('xcrun', [...args, '-typecheck'], { stdio: 'inherit' })
    await access(executable, constants.X_OK)
    const built = await stat(executable)
    for (const source of [...sources, info]) {
      if ((await stat(source)).mtimeMs > built.mtimeMs) throw Error('Stale native helper. Run npm run build.')
    }
  } else {
    await mkdir(dirname(executable), { recursive: true })
    execFileSync('xcrun', [...args, '-Xlinker', '-sectcreate', '-Xlinker', '__TEXT', '-Xlinker', '__info_plist',
      '-Xlinker', info, '-o', executable], { stdio: 'inherit' })
  }
  assert.equal(execFileSync('lipo', ['-archs', executable], { encoding: 'utf8' }).trim(), target.cpu)
  execFileSync('codesign', ['--verify', executable])
  const manifest = join(output, 'package.json')
  const metadata = json({
    name: target.package, version: target.version, license: pkg.license,
    description: `Native helper for ${pkg.name} on macOS with Apple silicon. Install the main plugin in DSH Desktop.`,
    repository: pkg.repository, homepage: pkg.homepage, bugs: pkg.bugs, publishConfig: pkg.publishConfig,
    os: [target.os], cpu: [target.cpu], files: [target.executable], exports: { './package.json': './package.json' },
    desktopInput: { protocol: target.protocol, backend: target.backend, executable: target.executable,
      sha256: createHash('sha256').update(await readFile(executable)).digest('hex') },
  })
  if (check || pack) assert.equal(await readFile(manifest, 'utf8'), metadata, 'Stale platform package')
  else await writeFile(manifest, metadata)
  const resolve = createRequire(join(root, 'index.js')).resolve
  assert.equal(await realpath(resolve(`${target.package}/package.json`)), manifest, 'Run pnpm install --frozen-lockfile')
}

/** Stage only consumer files. The linked offline directory and the registry tarballs use identical contents. */
async function stage(target: Target, output: string) {
  const delivery = await mkdtemp(join(bin, 'delivery-'))
  const main = join(delivery, 'desktop-input')
  await mkdir(main)
  const { scripts, devDependencies, ...manifest } = pkg
  await writeFile(join(main, 'package.json'), json({ ...manifest, optionalDependencies: pins }))
  for await (const file of glob(pkg.files, { cwd: root })) {
    await cp(join(root, file), join(main, file), { recursive: true })
  }
  for (const cwd of [output, main]) {
    execFileSync('npm', ['pack', '--ignore-scripts', '--pack-destination', delivery], { cwd, stdio: 'inherit' })
  }
  const local = join(main, 'node_modules', target.package)
  for (const file of ['package.json', target.executable]) await cp(join(output, file), join(local, file))
  console.log(`Offline directory: ${main}`)
}

const target = targets.find(t => t.os === process.platform && t.cpu === process.arch)
if (target) {
  const output = join(bin, `${target.os}-${target.cpu}`)
  await buildMac(target, output)
  if (pack) await stage(target, output)
} else if (pack) {
  throw Error(`No native package for ${process.platform}-${process.arch}`)
}
