/**
 * The Host Remote surface: caller binding (M12) and the explicit remember RPC.
 *
 * `RemoteInvocation` exposes the calling Peer and its fixed principal, but no session
 * identity. The gate therefore enforces the strongest binding it can: every session-scoped
 * method is owner-only (a share-viewer Peer is refused), while the wire `sessionId` /
 * `callId` remain owner-supplied and cannot be bound to a caller session today. These tests
 * pin the owner-only fence and the explicit opt-in RPC that replaces the old silent upgrade.
 */
import { Context } from '@deepseek-ai/cordis'
import { describe, expect, it } from 'vitest'
import { gateStatus } from '../src/index'
import { SessionLedger, grantKey } from '../src/host/ledger'
import { WriteGateService } from '../src/host/remote'
import type { StatusSource } from '../src/host/remote'

const BINDING = { cwdHash: 'c0ffee00c0ffee00', identity: 'file:1:2' }
const KEY = grantKey('write', 'a.ts', BINDING) as string
const session = { id: 's1' }
const signal = new AbortController().signal

/** Mount the Remote service on a real Cordis context, optionally as one invocation. */
function mount(
  ledger: SessionLedger,
  config: Parameters<typeof gateStatus>[2] = { enabled: true, rememberApprovals: true },
  invocation?: unknown,
): { service: WriteGateService; source: StatusSource } {
  const root = new Context()
  const ctx = invocation === undefined ? root : root.extend({ invocation })
  const source = gateStatus(ctx, ledger, config)
  const service = new WriteGateService(ctx, ledger, source)
  return { service, source }
}

/** A non-owner invocation whose only relevant field is the Peer principal. */
const viewer = { peer: { principal: { kind: 'share-viewer' } } }
/** An owner invocation (the platform's local browser / paired owner device). */
const owner = { peer: { principal: { kind: 'owner' } } }

describe('WriteGateService / owner-only caller binding (M12)', () => {
  it('serves owner and in-process callers on every method', async () => {
    const ledger = new SessionLedger()
    ledger.noteAsk('c1', session, { tool: 'write', path: 'a.ts', key: KEY })
    for (const invocation of [undefined, owner]) {
      const { service } = mount(ledger, { enabled: true, rememberApprovals: true }, invocation)
      await expect(service.audit({ sessionId: 's1' }, signal)).resolves.toMatchObject({ entries: [{ callId: 'c1' }] })
      await expect(service.status({ sessionId: 's1' }, signal)).resolves.toMatchObject({ enabled: true, canPrompt: false })
      await expect(service.detail({ callId: 'c1' }, signal)).resolves.toMatchObject({ text: '' })
      await expect(service.remember({ callId: 'c1', remember: true }, signal)).resolves.toEqual({ available: true, requested: true })
      await expect(service.revoke({ sessionId: 's1', tool: 'write', path: 'a.ts' }, signal)).resolves.toEqual({ removed: false, grants: [] })
    }
  })

  it('refuses a non-owner Peer on every session-scoped method without side effects', async () => {
    const ledger = new SessionLedger()
    ledger.noteAsk('c1', session, { tool: 'write', path: 'a.ts', key: KEY })
    const { service } = mount(ledger, { enabled: true, rememberApprovals: true }, viewer)
    const calls: Array<[string, () => Promise<unknown>]> = [
      ['audit', () => service.audit({ sessionId: 's1' }, signal)],
      ['detail', () => service.detail({ callId: 'c1' }, signal)],
      ['status', () => service.status({ sessionId: 's1' }, signal)],
      ['revoke', () => service.revoke({ sessionId: 's1', tool: 'write', path: 'a.ts' }, signal)],
      ['remember', () => service.remember({ callId: 'c1', remember: true }, signal)],
    ]
    for (const [endpoint, run] of calls) {
      await expect(run(), endpoint).rejects.toMatchObject({
        code: 'write-gate/forbidden',
        details: { endpoint },
      })
    }
    // A refused call must not have opted the pending ask in or changed the trail.
    expect(ledger.rememberState('c1')).toEqual({ available: true, requested: false })
    expect(ledger.entries('s1')).toHaveLength(1)
  })

  it('fails closed on a malformed invocation that cannot prove the owner', async () => {
    const ledger = new SessionLedger()
    const { service } = mount(ledger, { enabled: true, rememberApprovals: true }, { peer: null })
    await expect(service.audit({ sessionId: 's1' }, signal)).rejects.toMatchObject({ code: 'write-gate/forbidden' })
  })
})

describe('WriteGateService / explicit remember opt-in', () => {
  it('reports and applies remember only while the call is pending and config is on', async () => {
    const ledger = new SessionLedger()
    ledger.noteAsk('c1', session, { tool: 'write', path: 'a.ts', key: KEY })
    const { service } = mount(ledger)
    await expect(service.detail({ callId: 'c1' }, signal)).resolves.toMatchObject({
      remember: { available: true, requested: false },
    })
    await expect(service.remember({ callId: 'c1', remember: true }, signal)).resolves.toEqual({ available: true, requested: true })
    await expect(service.detail({ callId: 'c1' }, signal)).resolves.toMatchObject({
      remember: { available: true, requested: true },
    })
    await expect(service.remember({ callId: 'c1', remember: false }, signal)).resolves.toEqual({ available: true, requested: false })
    expect(ledger.rememberState('c1')).toEqual({ available: true, requested: false })
  })

  it('returns available:false when rememberApprovals is off and never grants', async () => {
    const ledger = new SessionLedger()
    ledger.noteAsk('c1', session, { tool: 'write', path: 'a.ts', key: KEY })
    const { service } = mount(ledger, { enabled: true })
    await expect(service.detail({ callId: 'c1' }, signal)).resolves.toMatchObject({
      remember: { available: false, requested: false },
    })
    await expect(service.remember({ callId: 'c1', remember: true }, signal)).resolves.toEqual({ available: false, requested: false })
    ledger.observe(session, { type: 'approval/asked', data: { id: 'r1', callId: 'c1' } })
    ledger.observe(session, { type: 'approval/decided', data: { id: 'r1', outcome: 'allowed-once' } })
    expect(ledger.grantsOf('s1')).toEqual([])
  })

  it('rejects malformed remember payloads before touching the ledger', async () => {
    const ledger = new SessionLedger()
    ledger.noteAsk('c1', session, { tool: 'write', path: 'a.ts', key: KEY })
    const { service } = mount(ledger)
    await expect(service.remember({ callId: '', remember: true }, signal)).rejects.toMatchObject({ code: 'write-gate/bad-request' })
    await expect(service.remember({ callId: 'c1', remember: 'yes' as never }, signal)).rejects.toMatchObject({
      code: 'write-gate/bad-request',
      details: { field: 'remember' },
    })
    expect(ledger.rememberState('c1')).toEqual({ available: true, requested: false })
  })
})
