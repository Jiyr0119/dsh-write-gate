/**
 * Post-build smoke check for the browser bundle.
 *
 * Loads `lib/client.js` the way the Host's module loader does (a stub
 * `window.__ModuleLoader__`), applies it to a stub client context, and asserts that it
 * registers the right-sidebar tab, the tab slots, the approval-card detail slot, and the
 * `writeGate` Remote contribution. It cannot check pixels — only that the surfaces mount.
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const root = resolve(import.meta.dirname, '..')
const manifest = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8'))
const expectedId = manifest.name

let loaded = null
globalThis.window = {
  __ModuleLoader__: {
    load(module) {
      loaded = module
    },
  },
}

/** Minimal React stand-in: components are registered, never rendered here. */
class Component {
  constructor(props) {
    this.props = props
  }
}
const React = {
  Component,
  createElement: (type, props, ...children) => ({ type, props, children }),
  useEffect: () => undefined,
  useState: (value) => [value, () => undefined],
  useCallback: (fn) => fn,
}
const jsxRuntime = { jsx: React.createElement, jsxs: React.createElement, Fragment: 'fragment' }
const requireStub = (id) => {
  if (id === 'react') return React
  if (id === 'react/jsx-runtime') return jsxRuntime
  throw new Error(`unexpected require("${id}") in the client bundle`)
}

await import(pathToFileURL(resolve(root, 'lib/client.js')).href)
if (loaded === null) throw new Error('lib/client.js did not call window.__ModuleLoader__.load')
if (loaded.id !== expectedId) throw new Error(`bundle id ${String(loaded.id)} must equal the package name ${expectedId}`)

const plugin = loaded.factory(requireStub)
if (typeof plugin?.apply !== 'function') throw new Error('client bundle does not export apply()')
if (!Array.isArray(plugin?.inject)) throw new Error('client bundle must declare its injected services')

const registrations = []
const slots = {
  inject: (_name, fn) => fn(),
  register: (options) => {
    registrations.push(options)
    return () => undefined
  },
}
let tabDefinition = null
const sidebarRightTabs = {
  register(definition) {
    tabDefinition = definition
    return () => undefined
  },
}
let contribution = null
const remote = {
  async $mount(next) {
    contribution = next
    return async () => undefined
  },
}

/** Stand-in for the platform's `configForms` service, keyed by settings namespace. */
const configForms = {
  get(namespace) {
    return {
      getSnapshot: () => ({ status: 'ready', value: { enabled: false }, writable: true, revision: 1 }),
      subscribe: () => () => undefined,
      set: async () => true,
      namespace,
    }
  },
  whileServed(namespaces, register) {
    const off = register(new Set(namespaces))
    return () => off?.()
  },
}

/** Cordis injection callbacks receive a scope that carries the caller's `effect`. */
const runEffect = (fn) => fn()
const scopeOf = (services) => ({ ...services, effect: runEffect })
const ctx = {
  get: (name) => (name === 'slots' ? slots : undefined),
  effect: runEffect,
  inject: (dependencies, callback) => {
    if (dependencies.includes('configForms')) return callback(scopeOf({ configForms }))
    if (dependencies.includes('sidebarRightTabs')) return callback(scopeOf({ sidebarRightTabs }))
    if (dependencies.includes('remote')) return callback(scopeOf({ remote }))
    if (dependencies.includes('uiSession')) return callback(scopeOf({}))
    return callback(scopeOf({}))
  },
}

plugin.apply(ctx)
await new Promise((done) => setTimeout(done, 10))

if (tabDefinition === null) throw new Error('no right-sidebar tab was registered')
if (tabDefinition.id !== 'write-gate-audit' || tabDefinition.kind !== 'write-gate') {
  throw new Error(`unexpected tab definition: ${JSON.stringify(tabDefinition)}`)
}
const registrationOf = (name) => registrations.find((options) => options.name === name)
// Plugin-owned keyed cells: the keys are ours (the platform never dispatches them to anyone
// else) and the explicit priority states that these entries neither shadow nor collide.
for (const [name, key] of [
  ['sidebar.right.pane.tab', 'write-gate-audit'],
  ['sidebar.right.pane.tab.title', 'write-gate-audit'],
  ['plugins.row.config', `${expectedId}#write-gate`],
]) {
  const registration = registrationOf(name)
  if (registration === undefined) throw new Error(`missing slot registration: ${name}`)
  if (registration.key !== key) throw new Error(`${name} must register key ${key}, got ${String(registration.key)}`)
  if (registration.priority !== 0) throw new Error(`${name} must state its own-cell priority 0, got ${String(registration.priority)}`)
}
// The approval-detail slot is `single` and the platform registers its own occupant at the
// default priority 0: a same-priority second registration crashes web boot in one of the two
// bundle orders. The built bundle must therefore carry a negative priority (lowest renders).
const detailRegistration = registrationOf('conversation.approval.detail')
if (detailRegistration === undefined) throw new Error('missing conversation.approval.detail registration')
// A `single` slot ignores `key`; carrying one would read as if the cell were keyed.
if (detailRegistration.key !== undefined) throw new Error('conversation.approval.detail is single and must not carry a key')
if (typeof detailRegistration.priority !== 'number' || detailRegistration.priority >= 0) {
  throw new Error(`approval detail must register below the platform's priority 0, got ${String(detailRegistration.priority)}`)
}
// The declaring packages must be ordered ahead of this bundle for the code that declares the
// slots we fill (approval detail factory, Plugins page) to be available.
for (const owner of [
  '@deepseek-ai/dsh-client-ui-approval',
  '@deepseek-ai/dsh-client-ui-plugin-manager',
  '@deepseek-ai/dsh-client-ui-sidebar-right',
]) {
  if (!(manifest.dsh?.client?.inject ?? []).includes(owner)) {
    throw new Error(`dsh.client.inject must declare the slot owner ${owner}`)
  }
}
if (contribution === null) throw new Error('no Remote contribution was mounted')
const methods = contribution.descriptors.map((descriptor) => descriptor.method).sort()
if (methods.join(',') !== 'audit,detail,remember,revoke,status') throw new Error(`unexpected Remote methods: ${methods.join(',')}`)
if (contribution.descriptors.some((descriptor) => descriptor.namespace !== 'writeGate')) {
  throw new Error('every Remote descriptor must target the writeGate namespace')
}

// The codecs are what actually validate the wire payload; parse representative shapes.
const detailDescriptor = contribution.descriptors.find((descriptor) => descriptor.method === 'detail')
const detailPayload = detailDescriptor.result.create().parse({
  text: '@@ -1,1 +1,1 @@\n-a\n+b',
  summary: 'write-gate: edit a.ts · 1 hunk · +1 -1',
  files: ['a.ts'],
  truncated: true,
  hunks: [{
    header: '@@ -1,1 +1,1 @@',
    path: 'a.ts',
    oldStart: 1,
    oldCount: 1,
    newStart: 1,
    newCount: 1,
    lines: [{ kind: 'del', text: 'a', oldLine: 1 }, { kind: 'add', text: 'b', newLine: 1 }],
  }],
})
if (detailPayload.hunks?.[0]?.lines?.[1]?.newLine !== 1) throw new Error('detail codec did not parse structured hunk lines')
if (detailPayload.files?.[0] !== 'a.ts' || detailPayload.truncated !== true) {
  throw new Error('detail codec did not parse files/truncated')
}
if (detailPayload.hunks?.[0]?.path !== 'a.ts') throw new Error('detail codec dropped the hunk path')
if (detailPayload.summary !== 'write-gate: edit a.ts · 1 hunk · +1 -1') throw new Error('detail codec dropped the summary')
// The approval card's explicit remember option travels with the detail payload.
const rememberDetail = detailDescriptor.result.create().parse({
  text: '', remember: { available: true, requested: false },
})
if (rememberDetail.remember?.available !== true || rememberDetail.remember?.requested !== false) {
  throw new Error('detail codec dropped the remember opt-in state')
}
if (detailPayload.remember !== undefined) throw new Error('detail codec invented a remember state when the Host sent none')

const auditDescriptor = contribution.descriptors.find((descriptor) => descriptor.method === 'audit')
const auditPayload = auditDescriptor.result.create().parse({
  entries: [{ at: 1, tool: 'write', path: 'a.ts', outcome: 'allowed-once', callId: 'c1' }],
})
if (auditPayload.entries?.[0]?.outcome !== 'allowed-once') throw new Error('audit codec did not parse an entry')
if (auditPayload.entries?.[0]?.callId !== 'c1') throw new Error('audit codec dropped the call id')
const patchEntry = auditDescriptor.result.create().parse({
  entries: [{ at: 2, tool: 'apply_patch', outcome: 'asked', files: ['a.ts', 'b.ts'] }],
})
if (patchEntry.entries?.[0]?.files?.length !== 2) throw new Error('audit codec dropped the file list')

// Status is what the tab uses to explain "why is nothing asking"; revoke drops a grant.
const statusDescriptor = contribution.descriptors.find((descriptor) => descriptor.method === 'status')
const statusPayload = statusDescriptor.result.create().parse({
  enabled: true,
  tools: ['write', 'edit'],
  allowPaths: ['docs/**'],
  previewChars: 400,
  detailChars: 4000,
  rememberApprovals: true,
  policy: 'ask',
  canPrompt: true,
  grants: [{ tool: 'write', path: 'a.ts' }],
  degraded: false,
})
if (statusPayload.canPrompt !== true || statusPayload.grants?.[0]?.path !== 'a.ts') {
  throw new Error('status codec did not parse the diagnostic payload')
}
if (statusPayload.degraded !== false) throw new Error('status codec did not parse the degraded flag')
const degradedStatus = statusDescriptor.result.create().parse({
  enabled: true,
  tools: ['write'],
  allowPaths: [],
  previewChars: 400,
  detailChars: 4000,
  rememberApprovals: false,
  policy: 'never',
  canPrompt: false,
  grants: [],
  degraded: true,
  degradedReason: 'no-approval-seat',
})
if (degradedStatus.degraded !== true || degradedStatus.degradedReason !== 'no-approval-seat') {
  throw new Error('status codec dropped the degraded reason')
}
const revokeDescriptor = contribution.descriptors.find((descriptor) => descriptor.method === 'revoke')
const revokePayload = revokeDescriptor.result.create().parse({ removed: true, grants: [] })
if (revokePayload.removed !== true || revokePayload.grants?.length !== 0) {
  throw new Error('revoke codec did not parse the result')
}

// Explicit remember opt-in: a boolean toggle in, an availability/requested state out.
const rememberDescriptor = contribution.descriptors.find((descriptor) => descriptor.method === 'remember')
if (rememberDescriptor === undefined) throw new Error('missing remember Remote descriptor')
const rememberRequest = rememberDescriptor.parameters[0].codec.create().parse({ callId: 'c1', remember: true })
if (rememberRequest.callId !== 'c1' || rememberRequest.remember !== true) {
  throw new Error('remember request codec did not parse callId/remember')
}
let badRememberRejected = false
try {
  rememberDescriptor.parameters[0].codec.create().parse({ callId: 'c1', remember: 'yes' })
} catch {
  badRememberRejected = true
}
if (!badRememberRejected) throw new Error('remember request codec accepted a non-boolean remember')
const rememberResult = rememberDescriptor.result.create().parse({ available: true, requested: true })
if (rememberResult.available !== true || rememberResult.requested !== true) {
  throw new Error('remember result codec did not parse the opt-in state')
}

console.log(`ok: ${expectedId}/client registers the audit tab, approval detail, row config page and writeGate Remote`)
