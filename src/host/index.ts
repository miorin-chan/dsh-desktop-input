import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-app-boot'
import { fileURLToPath } from 'node:url'
import { startHelper } from './helper.js'
import { createServices } from './services.js'

export function apply(ctx: Context) {
  // The profile comes from the launcher. Shell environment variables can be inherited from another DSH.
  if (ctx.get('profileContext')?.name !== 'desktop' || process.platform !== 'darwin') return
  const executable = fileURLToPath(new URL('./bin/desktop-input', import.meta.url))
  const panel = fileURLToPath(new URL('./bin/panel.js', import.meta.url))
  ctx.effect(() => startHelper(executable, [panel], ctx.logger('desktop-input'), undefined, undefined, createServices(ctx)),
    'desktop-input: macOS panel')
}
