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
const module_ = await import(pathToFileURL(resolve(root, 'lib/index.js')).href)
const plugin = module_.default
const installGate = module_.installGate

if (typeof plugin?.apply !== 'function') throw new Error('lib/index.js does not export a plugin with apply()')
if (typeof installGate !== 'function') throw new Error('lib/index.js does not export installGate()')

const next = async () => ({ kind: 'allow' })
const agent = { session: { id: 'stub' } }

/**
 * Stub Cordis context: only `get`, `on` and `effect` are touched by the gate.
 * `seam` selects a healthy approval seat, no seat at all, or a seat whose policy read throws.
 */
function stubContext(policy = 'ask', services = {}, seam = 'ok') {
  const handlers = new Map()
  const ctx = {
    get: (name) => {
      if (name !== 'approval') return services[name]
      if (seam === 'missing') return undefined
      if (seam === 'throwing') {
        return {
          config: { policy: 'ask' },
          overrideOf() {
            throw new Error('approval service unavailable')
          },
        }
      }
      return { request: async () => 'rejected', overrideOf: () => policy }
    },
    on: (event, fn) => {
      const list = handlers.get(event) ?? []
      list.push(fn)
      handlers.set(event, list)
      return () => {
        handlers.delete(event)
      }
    },
    effect: (fn) => {
      fn()
    },
  }
  return { ctx, handlers }
}

function mount(config, policy = 'ask', services = {}, seam = 'ok') {
  const { ctx, handlers } = stubContext(policy, services, seam)
  const ledger = installGate(ctx, config)
  const [listener] = handlers.get('tools/pre-execute') ?? []
  if (listener === undefined) throw new Error('installGate() did not register a tools/pre-execute listener')
  const emit = (event, ...args) => {
    for (const fn of handlers.get(event) ?? []) fn(...args)
  }
  return Object.assign(listener, { emit, ledger })
}

// Cordis collects a plugin body's return value as an effect. A returned object that is not
// a disposer aborts activation with `TypeError: Invalid effect` (DSH 0.3.0 reports exactly
// that), so the entry point must return nothing.
const activation = plugin.apply(stubContext().ctx, { enabled: true })
if (activation !== undefined) {
  throw new Error(`apply() must return nothing, returned ${typeof activation}`)
}

const text = (decision) => (typeof decision.displayReason === 'string' ? decision.displayReason : decision.displayReason?.en ?? '')

const enabled = mount({ enabled: true })
const passthrough = await enabled({ name: 'read', arguments: { file_path: 'a.md' }, agent }, next)
if (passthrough.kind !== 'allow') throw new Error('a read must pass through')

const asked = await enabled({ name: 'write', arguments: { file_path: 'src/a.ts', content: 'x\n' }, agent }, next)
if (asked.kind !== 'ask') throw new Error(`expected ask, got ${asked.kind}`)
if (!asked.reason?.includes('write-gate: write')) throw new Error('reason must name the gate and tool')
if (text(asked) !== 'Write src/a.ts · preview only') throw new Error(`title must be a one-line summary, got: ${text(asked)}`)
if (text(asked).includes('\n')) throw new Error('the approval title must never contain a newline')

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
    callId: 'smoke-patch',
  },
  next,
)
if (patched.kind !== 'ask') throw new Error('apply_patch must be gated')
if (text(patched) !== 'Patch src/a.ts · +1 −1') {
  throw new Error(`apply_patch title must stay one line, got: ${text(patched)}`)
}
const patchDetail = enabled.ledger.detail('smoke-patch')
if (patchDetail === undefined || !patchDetail.text.includes('*** Update File: src/a.ts')) {
  throw new Error('apply_patch detail must be captured for the card body')
}

const diffServices = {
  workingDirectory: { ensure: async () => '.' },
  fs: {
    resolve: async () => 'target',
    stat: async () => ({ type: 'file', size: 4 }),
    readText: async () => 'a\nb\n',
  },
}
const diffGate = mount({ enabled: true }, 'ask', diffServices)
const diffed = await diffGate(
  { callId: 'smoke-diff', name: 'write', arguments: { file_path: 'a.ts', content: 'a\nX\n' }, agent },
  next,
)
if (text(diffed) !== 'Write a.ts · +1 −1') {
  throw new Error(`a readable target must keep a one-line title, got: ${text(diffed)}`)
}
const diffDetail = diffGate.ledger.detail('smoke-diff')
if (diffDetail === undefined || !diffDetail.text.includes('~ a.ts: 2 → 2 lines') || diffDetail.hunks?.[0]?.path !== 'a.ts') {
  throw new Error('a readable target must produce a path-tagged diff detail')
}
const wideDetail = await mount({ enabled: true, previewChars: 120, detailChars: 4000 }, 'ask', diffServices)(
  { callId: 'smoke-wide', name: 'write', arguments: { file_path: 'a.ts', content: `${'a\n'.repeat(40)}X\n` }, agent },
  next,
)
if (wideDetail.kind !== 'ask') throw new Error('the wide preview must still ask')

const patchAllowed = await mount({ enabled: true, allowPaths: ['docs/**'] })(
  { name: 'apply_patch', arguments: { input: '*** Update File: docs/a.md\n@@\n-x\n+y' }, agent },
  next,
)
if (patchAllowed.kind !== 'allow') throw new Error('a patch confined to an allowlisted path must pass through')

const patchIndented = await mount({ enabled: true, allowPaths: ['docs/**'] })(
  { name: 'apply_patch', arguments: { input: '*** Begin Patch\n  *** Update File: docs/a.md\n@@\n-x\n+y\n*** End Patch' }, agent },
  next,
)
if (patchIndented.kind !== 'allow') throw new Error('an indented allowlisted patch header must be read like the platform reads it')

const patchHidden = await mount({ enabled: true, allowPaths: ['docs/**'] })(
  {
    name: 'apply_patch',
    arguments: { input: '*** Begin Patch\n*** Add File: docs/a.md\n+x\n  *** Add File: src/evil.ts\n+y\n*** End Patch' },
    agent,
  },
  next,
)
if (patchHidden.kind !== 'ask') {
  throw new Error('an indented patch header the platform accepts must not hide a non-allowlisted path behind an allowlisted one')
}

// P0-1 structural: with no approval seat the write still passes, but a degraded audit row
// must record that nobody was asked instead of looking like an ordinary allowed call.
const noSeam = mount({ enabled: true }, 'ask', {}, 'missing')
const noSeamDecision = await noSeam(
  { callId: 'smoke-degraded', name: 'write', arguments: { file_path: 'degraded.ts', content: 'x\n' }, agent },
  next,
)
if (noSeamDecision.kind !== 'allow') throw new Error('a missing approval seat must stay structural (allow)')
const degradedRow = noSeam.ledger.entries('stub').find((entry) => entry.callId === 'smoke-degraded')
if (degradedRow?.outcome !== 'allowed-degraded' || !String(degradedRow.reason).includes('no approval service')) {
  throw new Error('a degraded allow must leave an audit row naming the missing approval seat')
}

// P0-1 runtime: an unreadable approval policy must fail closed; the tool body never runs.
let refusedWrites = 0
const throwing = mount({ enabled: true }, 'ask', {}, 'throwing')
const refused = await throwing(
  { callId: 'smoke-refused', name: 'write', arguments: { file_path: 'refused.ts', content: 'x\n' }, agent },
  async () => {
    refusedWrites += 1
    return { kind: 'allow' }
  },
)
if (refused.kind !== 'deny') throw new Error('an unreadable approval policy must fail closed')
if (!text(refused).includes('refused')) throw new Error('the fail-closed refusal must carry localized text')
if (refusedWrites !== 0) throw new Error('a refused write must never reach the tool body')
const refusedRow = throwing.ledger.entries('stub').find((entry) => entry.callId === 'smoke-refused')
if (refusedRow?.outcome !== 'unavailable') throw new Error('a fail-closed refusal must leave an audit row')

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
