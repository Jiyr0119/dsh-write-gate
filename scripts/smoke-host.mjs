/**
 * Post-build smoke check for the host bundle.
 *
 * Loads `lib/index.js`, applies it to a stub Cordis context, and drives the registered
 * `tools/pre-execute` listener through the cases that matter: passthrough, ask, allowlist,
 * disabled, headless, a non-interactive approval policy, and an `apply_patch` preview.
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const root = resolve(import.meta.dirname, '..')
const manifest = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8'))
const plugin = (await import(pathToFileURL(resolve(root, 'lib/index.js')).href)).default

if (typeof plugin?.apply !== 'function') throw new Error('lib/index.js does not export a plugin with apply()')

const next = async () => ({ kind: 'allow' })
const agent = { session: { id: 'stub' } }

function mount(config, policy = 'ask', services = {}) {
  let listener = null
  const handlers = new Map()
  const ctx = {
    get: (name) =>
      name === 'approval'
        ? { request: async () => 'rejected', overrideOf: () => policy }
        : services[name],
    on: (event, fn) => {
      const list = handlers.get(event) ?? []
      list.push(fn)
      handlers.set(event, list)
      if (event === 'tools/pre-execute') listener = fn
      return () => {
        handlers.delete(event)
        if (event === 'tools/pre-execute') listener = null
      }
    },
    effect: (fn) => {
      fn()
    },
  }
  plugin.apply(ctx, config)
  if (listener === null) throw new Error('apply() did not register a tools/pre-execute listener')
  const emit = (event, ...args) => {
    for (const fn of handlers.get(event) ?? []) fn(...args)
  }
  return Object.assign(listener, { emit })
}

const text = (decision) => (typeof decision.displayReason === 'string' ? decision.displayReason : decision.displayReason?.en ?? '')

const enabled = mount({ enabled: true })
const passthrough = await enabled({ name: 'read', arguments: { file_path: 'a.md' }, agent }, next)
if (passthrough.kind !== 'allow') throw new Error('a read must pass through')

const asked = await enabled({ name: 'write', arguments: { file_path: 'src/a.ts', content: 'x\n' }, agent }, next)
if (asked.kind !== 'ask') throw new Error(`expected ask, got ${asked.kind}`)
if (!asked.reason?.includes('write-gate: write')) throw new Error('reason must name the gate and tool')
if (!text(asked).includes('+ x')) throw new Error('displayReason must carry the preview')

const allowlisted = await enabled({ name: 'write', arguments: { file_path: 'docs/a.md', content: 'x' }, agent }, next)
if (allowlisted.kind !== 'ask') throw new Error('allowlist was empty in this config, so this row is still gated')

const allowed = await mount({ enabled: true, allowPaths: ['docs/**'] })({ name: 'write', arguments: { file_path: 'docs/a.md', content: 'x' }, agent }, next)
if (allowed.kind !== 'allow') throw new Error('an allowlisted path must pass through')

const traversing = await mount({ enabled: true, allowPaths: ['docs/**'] })({ name: 'write', arguments: { file_path: 'docs/../.env', content: 'x' }, agent }, next)
if (traversing.kind !== 'ask') throw new Error('a path that climbs out of the allowlisted tree must still be gated')

const disabled = await mount({ enabled: false })({ name: 'write', arguments: { file_path: 'a.md', content: 'x' }, agent }, next)
if (disabled.kind !== 'allow') throw new Error('a disabled gate must stand aside')

const headless = await enabled({ name: 'write', arguments: { file_path: 'a.md', content: 'x' } }, next)
if (headless.kind !== 'allow') throw new Error('without an agent the gate must stand aside')

const nonInteractive = await mount({ enabled: true }, 'never')({ name: 'write', arguments: { file_path: 'a.md', content: 'x' }, agent }, next)
if (nonInteractive.kind !== 'allow') throw new Error('an approval policy of "never" must not turn a write into a silent rejection')

const patched = await enabled(
  {
    name: 'apply_patch',
    arguments: { input: '*** Begin Patch\n*** Update File: src/a.ts\n@@\n-old\n+new\n*** End Patch' },
    agent,
  },
  next,
)
if (patched.kind !== 'ask') throw new Error('apply_patch must be gated')
if (!text(patched).includes('patch:') || !text(patched).includes('*** Update File')) {
  throw new Error(`apply_patch preview must read the real "input" argument, got: ${text(patched)}`)
}

const diffServices = {
  workingDirectory: { ensure: async () => '.' },
  fs: {
    resolve: async () => 'target',
    stat: async () => ({ type: 'file', size: 4 }),
    readText: async () => 'a\nb\n',
  },
}
const diffed = await mount({ enabled: true }, 'ask', diffServices)(
  { name: 'write', arguments: { file_path: 'a.ts', content: 'a\nX\n' }, agent },
  next,
)
if (!text(diffed).includes('~ a.ts: 2 → 2 lines') || !text(diffed).includes('+X')) {
  throw new Error(`a readable target must be diffed, got: ${text(diffed)}`)
}

const patchAllowed = await mount({ enabled: true, allowPaths: ['docs/**'] })(
  { name: 'apply_patch', arguments: { input: '*** Update File: docs/a.md\n@@\n-x\n+y' }, agent },
  next,
)
if (patchAllowed.kind !== 'allow') throw new Error('a patch confined to an allowlisted path must pass through')

const rememberGate = mount({ enabled: true, rememberApprovals: true })
const rememberedCall = { callId: 'smoke-1', name: 'write', arguments: { file_path: 'remember.ts', content: 'x\n' }, agent }
const firstAsk = await rememberGate(rememberedCall, next)
if (firstAsk.kind !== 'ask') throw new Error('a fresh call must be gated')
rememberGate.emit('session/event', agent.session, { type: 'approval/asked', data: { id: 'smoke-r1', callId: 'smoke-1', toolName: 'write' } })
rememberGate.emit('session/event', agent.session, { type: 'approval/decided', data: { id: 'smoke-r1', outcome: 'allowed-once' } })
const remembered = await rememberGate({ ...rememberedCall, callId: 'smoke-2' }, next)
if (remembered.kind !== 'allow') throw new Error('a granted tool+path must not ask again in the same session')

console.log(
  `ok: ${manifest.name} gates writers, passes allowlisted paths, diffs readable targets, remembers session grants, and stands aside when it cannot prompt`,
)
