import { createHash } from 'node:crypto'
import { accessSync, constants, existsSync, readFileSync, realpathSync, statSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Target } from '../../platforms/targets.mjs'
import type { PackageFailure } from '../status.js'

type Resolution = { ok: true; executable: string; panel: string } | { ok: false; reason: PackageFailure }

function matches(items: unknown, expected: readonly string[]) {
  return Array.isArray(items) && items.length === expected.length && expected.every((item, i) => item === items[i])
}

/** Resolve relative to the actual consumer, including when the main package is linked into a profile. */
export function resolveHelper(entry: string, target: Target): Resolution {
  const script = realpathSync(fileURLToPath(entry))
  const consumer = dirname(script)
  const resolve = createRequire(script).resolve
  let manifest: string
  try {
    manifest = resolve(`${target.package}/package.json`)
  } catch (error) {
    return { ok: false, reason: (error as NodeJS.ErrnoException).code === 'MODULE_NOT_FOUND' ? 'missing' : 'invalid' }
  }

  let executable: string
  try {
    // Accept linked packages and hoisted dependencies, but not NODE_PATH or redirected manifests.
    const modules = resolve.paths(target.package)?.find(path => {
      const parent = dirname(path)
      return path === join(parent, 'node_modules') && (consumer === parent || consumer.startsWith(join(parent, '/')))
        && existsSync(join(path, target.package))
    })
    if (!modules) return { ok: false, reason: 'missing' }
    const root = realpathSync(join(modules, target.package))
    if (manifest !== join(root, 'package.json') || !statSync(manifest).isFile()) return { ok: false, reason: 'invalid' }
    const pkg = JSON.parse(readFileSync(manifest, 'utf8'))
    const native = pkg.desktopInput
    if (pkg.name !== target.package || pkg.version !== target.version || !matches(pkg.os, [target.os]) || !matches(pkg.cpu, target.cpus)
      || native?.protocol !== target.protocol || native.backend !== target.backend || native.executable !== target.executable) {
      return { ok: false, reason: 'mismatch' }
    }
    executable = join(root, target.executable)
    if (realpathSync(executable) !== executable || !statSync(executable).isFile()) return { ok: false, reason: 'invalid' }
    accessSync(executable, target.backend === 'webkitgtk' ? constants.R_OK : constants.X_OK)
    if (createHash('sha256').update(readFileSync(executable)).digest('hex') !== native.sha256) return { ok: false, reason: 'invalid' }
  } catch { return { ok: false, reason: 'invalid' } }

  try {
    const panel = join(consumer, 'bin/panel.js')
    const info = statSync(panel)
    if (realpathSync(panel) !== panel || !info.isFile() || !info.size) return { ok: false, reason: 'panel' }
    accessSync(panel, constants.R_OK)
    return { ok: true, executable, panel }
  } catch { return { ok: false, reason: 'panel' } }
}
