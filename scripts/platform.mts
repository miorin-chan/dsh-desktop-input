import { execFileSync } from 'node:child_process'
import { access, constants, mkdir, readFile, readdir, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'

const root = fileURLToPath(new URL('../', import.meta.url))
const check = process.argv.includes('--check')
const bin = join(root, 'bin')
const panel = join(bin, 'panel.js')
const bundle = await build({
  entryPoints: [join(root, 'src/panel/index.ts')], format: 'iife', platform: 'neutral', mainFields: ['module', 'main'],
  bundle: true, target: 'safari17', write: false,
})
const code = bundle.outputFiles[0].text
if (check) {
  if (await readFile(panel, 'utf8') !== code) throw Error('Stale panel. Run npm run build.')
} else {
  await mkdir(bin, { recursive: true })
  await writeFile(panel, code)
}

if (process.platform === 'darwin') {
  const dir = join(root, 'native/macos')
  const sources = (await readdir(dir)).filter(file => file.endsWith('.swift')).sort().map(file => join(dir, file))
  const executable = join(bin, 'desktop-input')
  const args = ['swiftc', '-swift-version', '6', '-module-cache-path', join(bin, 'cache'), ...sources]
  if (check) {
    execFileSync('xcrun', [...args, '-typecheck'], { stdio: 'inherit' })
    await access(executable, constants.X_OK)
    const built = await stat(executable)
    for (const source of sources) {
      if ((await stat(source)).mtimeMs > built.mtimeMs) throw Error('Stale native helper. Run npm run build.')
    }
  } else {
    execFileSync('xcrun', [...args, '-o', executable], { stdio: 'inherit' })
  }
}
