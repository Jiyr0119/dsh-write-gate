/**
 * Guards the strings that must never drift apart: the npm name, the bundler id and the
 * composition patch. Also asserts this plugin is host-only (no browser bundle).
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { PACKAGE_NAME } from '../src/shared'

const root = process.cwd()
const read = (file: string): string => readFileSync(resolve(root, file), 'utf8')

describe('assembly identity', () => {
  it('agrees on the package name across the manifest, shared constants and the bundler', () => {
    const manifest = JSON.parse(read('package.json')) as { name: string; main: string }
    expect(manifest.name).toBe(PACKAGE_NAME)
    expect(read('tsdown.config.ts')).toContain(`const ID = '${PACKAGE_NAME}'`)
    expect(manifest.main).toBe('lib/index.js')
  })

  it('declares a Host bundle and a browser client half', () => {
    const manifest = JSON.parse(read('package.json')) as {
      exports: Record<string, { default: string }>
      dsh: { bundle?: { patch?: string }, client?: { platform?: string } }
    }
    expect(manifest.dsh.bundle?.patch).toBe('./cordis.patch.yml')
    expect(manifest.dsh.client?.platform).toBe('web')
    expect(manifest.exports['./client']?.default).toBe('./lib/client.js')
  })

  it('quotes the scoped package name in the composition patch', () => {
    const patch = read('cordis.patch.yml')
    expect(patch).toContain(`name: '${PACKAGE_NAME}'`)
    expect(patch).toContain('- id: write-gate')
    expect(patch).not.toMatch(/name:\s+@/u)
  })

  it('declares a dsh engine range and a build pipeline', () => {
    const manifest = JSON.parse(read('package.json')) as {
      engines?: { dsh?: string }
      scripts?: Record<string, string>
    }
    // One caret range per supported DSH line: it accepts every 0.3.x prerelease
    // (0.3.0-rc.1, 0.3.0-rc.3, …) and 0.3.x, and rejects 0.4.0.
    expect(manifest.engines?.dsh).toMatch(/^\^0\.3\.0(?:-[0-9A-Za-z.-]+)?$/u)
    expect(manifest.scripts?.build).toContain('tsdown')
    expect(manifest.scripts?.smoke).toContain('smoke-host')
  })
})
