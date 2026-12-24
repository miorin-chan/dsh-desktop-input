import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-app-boot'
import { fileURLToPath } from 'node:url'
import { startHelper, type Notify } from './helper.js'
import { observeLocale } from './locale.js'
import { createServices } from './services.js'

export function apply(ctx: Context) {
  // The profile comes from the launcher. Shell environment variables can be inherited from another DSH.
  if (ctx.get('profileContext')?.name !== 'desktop' || process.platform !== 'darwin') return
  const executable = fileURLToPath(new URL('./bin/desktop-input', import.meta.url))
  const panel = fileURLToPath(new URL('./bin/panel.js', import.meta.url))
  let locale: string | null | undefined
  let push: Notify | undefined
  observeLocale(ctx, next => {
    locale = next
    push?.('locale', next)
  })
  ctx.effect(() => startHelper(executable, [panel], ctx.logger('desktop-input'), undefined, undefined, createServices(ctx),
    notify => {
      push = notify
      if (locale !== undefined) notify('locale', locale)
      return () => { if (push === notify) push = undefined }
    }), 'desktop-input: macOS panel')
}
