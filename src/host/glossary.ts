import { createHash } from 'node:crypto'
import type { HostConnectionHandle as Connection } from '@deepseek-ai/dsh-client-connection'
import type { EffectiveRule } from '@miorin/text-morphisms/glossary'

export interface PanelGlossary {
  version: string
  baseEnabled: boolean
  rules: EffectiveRule[]
}

// The webview performs the scan. Only forward fields used by the matcher.
function globalRule(value: unknown): EffectiveRule {
  if (!value || typeof value !== 'object') throw new TypeError('Invalid glossary rule')
  const { from, to, source, mixed } = value as Record<string, unknown>
  if (typeof from !== 'string' || !from.trim() || (to !== null && typeof to !== 'string')
    || (source !== 'base' && source !== 'global') || (mixed !== undefined && typeof mixed !== 'boolean')) {
    throw new TypeError('Invalid glossary rule')
  }
  return { from, to, source, ...(mixed !== undefined && { mixed }) }
}

export function glossaryBridge() {
  // The upstream version contains filesystem paths. Keep it here for cheap revalidation.
  let previous: string | undefined
  return async (connection: Connection, versionOnly: boolean, signal: AbortSignal): Promise<PanelGlossary | string | null> => {
    const stop = AbortSignal.any([signal, AbortSignal.timeout(8000)])
    const read = async (version?: string) => {
      stop.throwIfAborted()
      const request = new Request('http://localhost/api/draft-glossary', {
        method: 'POST', signal: stop, cache: 'no-store', redirect: 'error', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: version ? 'check' : 'resolve', sessionId: '', workspaceId: null, version }),
      })
      return connection.createSharedFetchHandler('/api').fetch(request, connection.browserPeer)
    }
    const check = versionOnly ? previous : undefined
    let response = await read(check)
    if (check && response.status === 409) response = await read()
    stop.throwIfAborted()
    if (response.status === 404) return null
    if (!response.ok) throw new Error(`Glossary unavailable (${response.status})`)
    const { workspaceId, version, baseEnabled, rules } = await response.json()
    stop.throwIfAborted()
    if (workspaceId !== null || typeof version !== 'string' || !version) throw new TypeError('Invalid glossary scope')
    const token = createHash('sha256').update(version).digest('hex')
    if (versionOnly && version === check) return token
    if (typeof baseEnabled !== 'boolean' || !Array.isArray(rules)) throw new TypeError('Invalid glossary')
    const snapshot = { version: token, baseEnabled, rules: rules.map(globalRule) }
    previous = version
    return versionOnly ? token : snapshot
  }
}
