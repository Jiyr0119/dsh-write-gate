/**
 * The diagnostics the audit tab renders: why the gate would or would not ask, and which
 * grants a session currently holds.
 */
import { describe, expect, it } from 'vitest'
import type { Context } from '@deepseek-ai/cordis'
import { gateStatus } from '../src/index'
import { SessionLedger } from '../src/host/ledger'

const session = { id: 's1' }

/** Ledger with one approved `write` of `a.ts`. */
function granted(): SessionLedger {
  const ledger = new SessionLedger()
  ledger.noteAsk('c1', session, { tool: 'write', path: 'a.ts', key: 'write\u0000a.ts' })
  ledger.observe(session, { type: 'approval/asked', data: { id: 'r1', callId: 'c1' } })
  ledger.observe(session, { type: 'approval/decided', data: { id: 'r1', outcome: 'allowed-once' } })
  return ledger
}

/** Stub context exposing only the approval seam. */
function context(policy?: 'ask' | 'never'): Context {
  return {
    get: (name: string) => (name === 'approval' ? { overrideOf: () => policy, config: { policy } } : undefined),
  } as unknown as Context
}

describe('gateStatus', () => {
  it('reports an interactive session as ready', () => {
    const ledger = granted()
    const status = gateStatus(context('ask'), ledger, { enabled: true }).describe('s1')
    expect(status.enabled).toBe(true)
    expect(status.policy).toBe('ask')
    expect(status.canPrompt).toBe(true)
    expect(status.grants).toEqual([{ tool: 'write', path: 'a.ts' }])
    expect(status.previewChars).toBe(400)
    expect(status.detailChars).toBe(4000)
  })

  it('explains a non-interactive policy', () => {
    const status = gateStatus(context('never'), granted(), { enabled: true }).describe('s1')
    expect(status.policy).toBe('never')
    expect(status.canPrompt).toBe(false)
  })

  it('reports disabled and unknown sessions without inventing a prompt', () => {
    const ledger = new SessionLedger()
    const disabled = gateStatus(context('ask'), ledger, { enabled: false }).describe('nobody')
    expect(disabled.enabled).toBe(false)
    expect(disabled.canPrompt).toBe(false)
    expect(disabled.grants).toEqual([])
  })

  it('drops a grant on revoke and reports what is left', () => {
    const ledger = granted()
    const status = gateStatus(context('ask'), ledger, { enabled: true })
    expect(status.revoke('s1', 'write', 'a.ts')).toEqual({ removed: true, grants: [] })
    expect(status.revoke('s1', 'write', 'a.ts').removed).toBe(false)
    expect(ledger.allows(session, 'write\u0000a.ts')).toBe(false)
  })
})
