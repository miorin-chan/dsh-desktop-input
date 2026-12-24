import { execFileSync } from 'node:child_process'
import { access, constants, readdir, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const check = process.argv.includes('--check')
const bin = join(root, 'bin')

if (process.platform === 'darwin') {
  const dir = join(root, 'native/macos')
  const sources = (await readdir(dir)).filter(file => file.endsWith('.swift')).sort().map(file => join(dir, file))
  const executable = join(bin, 'desktop-input')
  const info = join(dir, 'Info.plist')
  const args = ['swiftc', '-swift-version', '6', '-module-cache-path', join(bin, 'cache'), ...sources]
  if (check) {
    execFileSync('xcrun', [...args, '-typecheck'], { stdio: 'inherit' })
    await access(executable, constants.X_OK)
    const built = await stat(executable)
    for (const source of [...sources, info]) {
      if ((await stat(source)).mtimeMs > built.mtimeMs) throw Error('Stale native helper. Run npm run build.')
    }
  } else {
    execFileSync('xcrun', [...args, '-Xlinker', '-sectcreate', '-Xlinker', '__TEXT', '-Xlinker', '__info_plist',
      '-Xlinker', info, '-o', executable], { stdio: 'inherit' })
  }
}
