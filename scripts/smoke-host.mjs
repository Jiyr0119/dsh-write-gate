/**
 * Post-build smoke check for the host bundle.
 *
 * Loads `lib/index.js`, applies it to a stub Cordis context, and drives the registered
 * `tools/pre-execute` listener through the three cases that matter: passthrough, ask, and
 * stand-aside when the gate is off.
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const root = resolve(import.meta.dirname, '..')
const manifest = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8'))
const plugin = (await import(pathToFileURL(resolve(root, 'lib/index.js')).href)).default

if (typeof plugin?.apply !== 'function') throw new Error('lib/index.js does not export a plugin with apply()')

const next = async () => ({ kind: 'allow' })
const agent = { session: 'stub' }

function mount(config) {
  let listener = null
  const disposers = []
  const ctx = {
    get: (name) => (name === 'approval' ? { request: async () => 'rejected' } : undefined),
    on: (event, fn) => { if (event !== 'tools/pre-execute') throw new Error(`unexpected event ${event}`); listener = fn; return () => { listener = null } },
    effect: (fn) => { const dispose = fn(); if (typeof dispose === 'function') disposers.push(dispose) },
  }
  plugin.apply(ctx, config)
  if (listener === null) throw new Error('apply() did not register a tools/pre-execute listener')
  return listener
}

const enabled = mount({ enabled: true })
const passthrough = await enabled({ name: 'read', arguments: { file_path: 'a.md' }, agent }, next)
if (passthrough.kind !== 'allow') throw new Error('a read must pass through')

const asked = await enabled({ name: 'write', arguments: { file_path: 'src/a.ts', content: 'x\n' }, agent }, next)
if (asked.kind !== 'ask') throw new Error(`expected ask, got ${asked.kind}`)
if (!asked.reason?.includes('write-gate: write')) throw new Error('reason must name the gate and tool')
if (!asked.displayReason?.includes('+ x')) throw new Error('displayReason must carry the preview')

const allowlisted = await enabled({ name: 'write', arguments: { file_path: 'docs/a.md', content: 'x' }, agent }, async () => ({ kind: 'allow' }))
if (allowlisted.kind !== 'ask') throw new Error('allowlist was empty in this config, so this row is still gated')

const allowed = await mount({ enabled: true, allowPaths: ['docs/**'] })({ name: 'write', arguments: { file_path: 'docs/a.md', content: 'x' }, agent }, next)
if (allowed.kind !== 'allow') throw new Error('an allowlisted path must pass through')

const disabled = await mount({ enabled: false })({ name: 'write', arguments: { file_path: 'a.md', content: 'x' }, agent }, next)
if (disabled.kind !== 'allow') throw new Error('a disabled gate must stand aside')

const headless = await enabled({ name: 'write', arguments: { file_path: 'a.md', content: 'x' } }, next)
if (headless.kind !== 'allow') throw new Error('without an agent the gate must stand aside')

console.log(`ok: ${manifest.name} registers the pre-execute gate and handles pass/ask/allowlist/disabled/headless`)
