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

const surfaces = []
const slots = {
  inject: (_name, fn) => fn(),
  register: (options) => {
    surfaces.push(`${options.name}:${String(options.key)}`)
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

const ctx = {
  get: (name) => (name === 'slots' ? slots : undefined),
  effect: (fn) => fn(),
  inject: (dependencies, callback) => {
    if (dependencies.includes('configForms')) return callback({ configForms })
    if (dependencies.includes('sidebarRightTabs')) return callback({ sidebarRightTabs })
    if (dependencies.includes('remote')) return callback({ remote })
    if (dependencies.includes('uiSession')) return callback({})
    return callback({})
  },
}

plugin.apply(ctx)
await new Promise((done) => setTimeout(done, 10))

if (tabDefinition === null) throw new Error('no right-sidebar tab was registered')
if (tabDefinition.id !== 'write-gate-audit' || tabDefinition.kind !== 'write-gate') {
  throw new Error(`unexpected tab definition: ${JSON.stringify(tabDefinition)}`)
}
for (const surface of [
  'sidebar.right.pane.tab:write-gate-audit',
  'sidebar.right.pane.tab.title:write-gate-audit',
  'conversation.approval.detail:write-gate-audit',
  `plugins.row.config:${expectedId}#write-gate`,
]) {
  if (!surfaces.includes(surface)) throw new Error(`missing slot registration: ${surface}`)
}
if (contribution === null) throw new Error('no Remote contribution was mounted')
const methods = contribution.descriptors.map((descriptor) => descriptor.method).sort()
if (methods.join(',') !== 'audit,detail,revoke,status') throw new Error(`unexpected Remote methods: ${methods.join(',')}`)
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
})
if (statusPayload.canPrompt !== true || statusPayload.grants?.[0]?.path !== 'a.ts') {
  throw new Error('status codec did not parse the diagnostic payload')
}
const revokeDescriptor = contribution.descriptors.find((descriptor) => descriptor.method === 'revoke')
const revokePayload = revokeDescriptor.result.create().parse({ removed: true, grants: [] })
if (revokePayload.removed !== true || revokePayload.grants?.length !== 0) {
  throw new Error('revoke codec did not parse the result')
}

console.log(`ok: ${expectedId}/client registers the audit tab, approval detail, row config page and writeGate Remote`)
