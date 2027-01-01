import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { test } from 'node:test'
import { pathToFileURL } from 'node:url'
import { Context } from '@deepseek-ai/cordis'
import { compileTerms } from '@miorin/text-morphisms/glossary'
import { createServices } from '../src/host/services.ts'

// Integration only. The desktop package has no runtime dependency on either plugin.
function sibling(path, name) {
  const url = path ? pathToFileURL(resolve(path) + '/') : new URL(`../../${name}/`, import.meta.url)
  return path || existsSync(new URL('index.js', url)) ? url : undefined
}
const glossary = sibling(process.env.DICTATION_GLOSSARY_DIR, 'dsh-draft-glossary')
const refine = sibling(process.env.DICTATION_REFINE_DIR, 'dsh-dictation-refine')

test('the desktop bridge combines global suggestions and independently authorized corrections across live changes', {
  skip: (!glossary || !refine) && 'Build both sibling plugins or set DICTATION_GLOSSARY_DIR and DICTATION_REFINE_DIR',
}, async t => {
  const terms = await import(new URL('index.js', glossary).href)
  const polish = await import(new URL('index.js', refine).href)
  const { defaults } = await import(new URL('lib/preferences.js', refine).href)
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'desktop-terms-')))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  function workspace(id, pairs) {
    const path = join(root, id)
    const dir = join(path, '.dsh', 'glossary-extract')
    mkdirSync(dir, { recursive: true })
    const rules = pairs.map(([from, to]) => ({ from, to, evidence: 'user', dictation: true }))
    writeFileSync(join(dir, 'plan.json'), JSON.stringify({ rules }))
    return { id, path, title: id, defaultEnvironmentId: id, sessionIds: [] }
  }
  const spaces = [
    workspace('a', [['米奥林', 'Miorin'], ['绘画', '会话']]),
    workspace('b', [['五亿全书', '5e全书']]),
  ]
  const ctx = new Context()
  t.after(() => ctx.fiber.dispose())
  const get = id => spaces.find(space => space.id === id)
  ctx.provide('workspaceRegistry', { list: () => spaces, get, environments: {
    get: id => ({ resources: [{ kind: 'dir', path: get(id).path }] }),
    mainDirectory: id => get(id).path,
  } })
  ctx.provide('sessionPersistence', { stat: async () => undefined })
  const routes = new Map()
  ctx.provide('connection', {
    fetch: { register(route) { routes.set(route.path, route); return () => routes.delete(route.path) } },
    createSharedFetchHandler: () => ({ fetch: request => routes.get(new URL(request.url).pathname).fetch(request) }),
  })
  const pipeline = { version: 1, nodes: defaults.pipeline.nodes.map(node => ({ ...node, enabled: false })) }
  const saved = { format: 3, revision: 1, preferences: { ...defaults, mode: 'auto', pipeline } }
  ctx.provide('storageDomain', { async open() {
    return { table: () => ({ get: key => key === 'automatic' ? saved : undefined }), close() {} }
  } })
  await ctx.plugin(polish)
  const grants = spaces.map(({ id, path }) => ({ workspaceId: id, path, scope: 'shared' }))
  let mounted
  async function load(desktop, active = grants) {
    await mounted?.dispose()
    const sharing = { version: 1, grants: active, isolated: [], external: [], pending: [], ...(desktop && { desktop }) }
    mounted = ctx.plugin(terms, { baseEnabled: false, sharing })
    await mounted
  }
  await load()
  const services = createServices(ctx)
  const call = (method, params = {}) => services(method, params, new AbortController().signal)
  const first = await call('glossary')
  const text = '米奥林和五亿全书。孩子明天去上绘画课。'
  assert.equal(compileTerms(first.rules).scan(text).matches.length, 3)
  assert.ok(!JSON.stringify(first).includes(root))
  const plan = await call('plan')
  assert.equal(plan.model, 'dictation-corrections')
  const auto = { revision: plan.revision, trigger: 'auto', text }
  assert.equal((await call('polish', auto)).status, 'unchanged')
  const desktop = { enabled: true, exceptions: ['绘画'] }
  await load(desktop)
  const corrected = await call('polish', auto)
  assert.equal(corrected.text, 'Miorin和5e全书。孩子明天去上绘画课。')
  assert.equal(corrected.trace.original, text)
  assert.equal(corrected.trace.output, corrected.text)
  assert.equal((await call('polish', { ...auto, trigger: 'manual', selection: true })).status, 'unchanged')
  const before = await call('glossaryVersion')
  await load(desktop, [grants[1]])
  assert.notEqual(await call('glossaryVersion'), before)
  assert.equal((await call('polish', auto)).text, '米奥林和5e全书。孩子明天去上绘画课。')
  assert.deepEqual((await call('glossary')).rules.map(({ from }) => from), ['五亿全书'])
})
