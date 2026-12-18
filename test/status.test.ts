/**
 * The diagnostics the audit tab renders: why the gate would or would not ask, and which
 * grants a session currently holds.
 */
import { describe, expect, it } from 'vitest'
import type { Context } from '@deepseek-ai/cordis'
import { gateStatus } from '../src/index'
import { SessionLedger, grantKey } from '../src/host/ledger'

const session = { id: 's1' }
const BINDING = { cwdHash: 'c0ffee00c0ffee00', identity: 'file:1:2' }
const KEY = grantKey('write', 'a.ts', BINDING) as string

/** Ledger with one approved `write` of `a.ts`. */
function granted(): SessionLedger {
  const ledger = new SessionLedger()
  ledger.noteAsk('c1', session, { tool: 'write', path: 'a.ts', key: KEY })
  ledger.setRemember('c1', true)
  ledger.observe(session, { type: 'approval/asked', data: { id: 'r1', callId: 'c1' } })
  ledger.observe(session, { type: 'approval/decided', data: { id: 'r1', outcome: 'allowed-once' } })
  return ledger
}

/** Stub context exposing only the approval seam; `mode` selects absent/throwing variants. */
function context(policy?: 'ask' | 'never', mode: 'ok' | 'missing' | 'throwing' = 'ok'): Context {
  return {
    get: (name: string) => {
      if (name !== 'approval') return undefined
      if (mode === 'missing') return undefined
      if (mode === 'throwing') {
        return {
          config: { policy: 'ask' },
          overrideOf: () => {
            throw new Error('approval service unavailable')
          },
        }
      }
      return { overrideOf: () => policy, config: { policy } }
    },
  } as unknown as Context
}

describe('gateStatus', () => {
  it('reports an interactive session as ready', () => {
    const ledger = granted()
    const status = gateStatus(context('ask'), ledger, { enabled: true, rememberApprovals: true }).describe('s1')
    expect(status.enabled).toBe(true)
    expect(status.policy).toBe('ask')
    expect(status.canPrompt).toBe(true)
    expect(status.degraded).toBe(false)
    expect(status.degradedReason).toBeUndefined()
    expect(status.grants).toEqual([{ tool: 'write', path: 'a.ts' }])
    expect(status.previewChars).toBe(400)
    expect(status.detailChars).toBe(4000)
  })

  it('explains a non-interactive policy', () => {
    const status = gateStatus(context('never'), granted(), { enabled: true, rememberApprovals: true }).describe('s1')
    expect(status.policy).toBe('never')
    expect(status.canPrompt).toBe(false)
    expect(status.degraded).toBe(true)
    expect(status.degradedReason).toBe('policy-never')
  })

  it('reports disabled and unknown sessions without inventing a prompt', () => {
    const ledger = new SessionLedger()
    const disabled = gateStatus(context('ask'), ledger, { enabled: false }).describe('nobody')
    expect(disabled.enabled).toBe(false)
    expect(disabled.canPrompt).toBe(false)
    // A session the gate has not seen yet is not degraded: a later write may still prompt.
    expect(disabled.degraded).toBe(false)
    expect(disabled.grants).toEqual([])
  })

  it('marks a profile with no approval service as degraded', () => {
    const status = gateStatus(context('ask', 'missing'), granted(), { enabled: true, rememberApprovals: true }).describe('s1')
    expect(status.canPrompt).toBe(false)
    expect(status.degraded).toBe(true)
    expect(status.degradedReason).toBe('no-approval-seat')
  })

  it('marks an unreadable policy as degraded and fail-closed', () => {
    const status = gateStatus(context('ask', 'throwing'), granted(), { enabled: true, rememberApprovals: true }).describe('s1')
    expect(status.canPrompt).toBe(false)
    expect(status.degraded).toBe(true)
    expect(status.degradedReason).toBe('policy-error')
  })

  it('drops a grant on revoke and reports what is left', () => {
    const ledger = granted()
    const status = gateStatus(context('ask'), ledger, { enabled: true, rememberApprovals: true })
    expect(status.revoke('s1', 'write', 'a.ts')).toEqual({ removed: true, grants: [] })
    expect(status.revoke('s1', 'write', 'a.ts').removed).toBe(false)
    expect(ledger.allows(session, KEY)).toBe(false)
  })

  it('clears grants and refuses remember once rememberApprovals is off', () => {
    const ledger = granted()
    expect(ledger.allows(session, KEY)).toBe(true)
    const status = gateStatus(context('ask'), ledger, { enabled: true, rememberApprovals: false })
    expect(status.describe('s1')).toMatchObject({ rememberApprovals: false, grants: [] })
    expect(ledger.allows(session, KEY)).toBe(false)
    expect(status.rememberState('c1')).toEqual({ available: false, requested: false })
    expect(status.remember('c1', true)).toEqual({ available: false, requested: false })
  })

  it('reports and applies the explicit remember opt-in for a pending call', () => {
    const ledger = new SessionLedger()
    ledger.noteAsk('c1', session, { tool: 'write', path: 'a.ts', key: KEY })
    const status = gateStatus(context('ask'), ledger, { enabled: true, rememberApprovals: true })
    expect(status.rememberState('c1')).toEqual({ available: true, requested: false })
    expect(status.remember('c1', true)).toEqual({ available: true, requested: true })
    expect(status.rememberState('c1')).toEqual({ available: true, requested: true })
    // An unknown call or a non-bound call (apply_patch) is never rememberable.
    expect(status.remember('missing', true)).toEqual({ available: false, requested: false })
    ledger.noteAsk('p1', session, { tool: 'apply_patch', files: ['a.ts'], key: null })
    expect(status.rememberState('p1')).toEqual({ available: false, requested: false })
  })
})
