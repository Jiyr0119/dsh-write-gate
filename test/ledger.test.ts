import { describe, expect, it } from 'vitest'
import { SessionLedger, grantKey } from '../src/host/ledger'
import type { CallMeta } from '../src/host/ledger'

const session = { id: 's1' }
const meta: CallMeta = { tool: 'write', path: 'a.ts', key: 'write\u0000a.ts' }

/** Drive one complete approval round through the ledger. */
function approve(ledger: SessionLedger, outcome: string, callId = 'c1', requestId = 'r1'): void {
  ledger.noteAsk(callId, session, meta)
  ledger.observe(session, { type: 'approval/asked', data: { id: requestId, callId, toolName: 'write' } })
  ledger.observe(session, { type: 'approval/decided', data: { id: requestId, outcome } })
}

describe('grantKey', () => {
  it('keys write and edit by tool and path', () => {
    expect(grantKey('write', 'a.ts')).toBe('write\u0000a.ts')
    expect(grantKey('edit', 'a.ts')).toBe('edit\u0000a.ts')
  })

  it('refuses a patch or a call without a path', () => {
    expect(grantKey('apply_patch', undefined)).toBeNull()
    expect(grantKey('write', undefined)).toBeNull()
  })
})

describe('SessionLedger / audit fields', () => {
  it('records the call id and every touched file on the audit entry', () => {
    const ledger = new SessionLedger()
    ledger.noteAsk('c9', session, { tool: 'apply_patch', files: ['a.ts', 'b.ts'], key: null })
    const [entry] = ledger.entries('s1')
    expect(entry?.callId).toBe('c9')
    expect(entry?.files).toEqual(['a.ts', 'b.ts'])
    expect(entry?.path).toBeUndefined()
  })

  it('settles the entry carrying its call id', () => {
    const ledger = new SessionLedger()
    ledger.noteAsk('c1', session, { ...meta, files: ['a.ts'] })
    ledger.observe(session, { type: 'approval/asked', data: { id: 'r1', callId: 'c1' } })
    ledger.observe(session, { type: 'approval/decided', data: { id: 'r1', outcome: 'allowed-once' } })
    const [entry] = ledger.entries('s1')
    expect(entry?.outcome).toBe('allowed-once')
    expect(entry?.callId).toBe('c1')
    expect(entry?.files).toEqual(['a.ts'])
  })
})

describe('SessionLedger / grants', () => {
  it('remembers an allowed-once grant', () => {
    const ledger = new SessionLedger()
    approve(ledger, 'allowed-once')
    expect(ledger.allows(session, 'write\u0000a.ts')).toBe(true)
    expect(ledger.count(session)).toBe(1)
  })

  it('forgets a rejected or cancelled ask', () => {
    const ledger = new SessionLedger()
    approve(ledger, 'rejected')
    expect(ledger.allows(session, 'write\u0000a.ts')).toBe(false)
    approve(ledger, 'cancelled', 'c2', 'r2')
    expect(ledger.allows(session, 'write\u0000a.ts')).toBe(false)
  })

  it('ignores a decision that matches no ask of ours', () => {
    const ledger = new SessionLedger()
    ledger.observe(session, { type: 'approval/asked', data: { id: 'r9', callId: 'other' } })
    ledger.observe(session, { type: 'approval/decided', data: { id: 'r9', outcome: 'allowed-once' } })
    expect(ledger.count(session)).toBe(0)
  })

  it('keeps sessions apart', () => {
    const ledger = new SessionLedger()
    approve(ledger, 'allowed-once')
    expect(ledger.allows({ id: 's2' }, 'write\u0000a.ts')).toBe(false)
  })

  it('does not remember when it never learned a call id', () => {
    const ledger = new SessionLedger()
    ledger.noteAsk(undefined, session, meta)
    ledger.observe(session, { type: 'approval/asked', data: { id: 'r1' } })
    ledger.observe(session, { type: 'approval/decided', data: { id: 'r1', outcome: 'allowed-once' } })
    expect(ledger.count(session)).toBe(0)
  })
})

describe('SessionLedger / audit', () => {
  it('records an ask and settles it from the audit pair', () => {
    const ledger = new SessionLedger()
    approve(ledger, 'allowed-once')
    const entries = ledger.entries('s1')
    expect(entries).toHaveLength(1)
    expect(entries[0]).toMatchObject({ tool: 'write', path: 'a.ts', outcome: 'allowed-once' })
  })

  it('records a remembered call without a prompt', () => {
    const ledger = new SessionLedger()
    ledger.noteRemembered(session, meta)
    expect(ledger.entries('s1')).toEqual([expect.objectContaining({ tool: 'write', path: 'a.ts', outcome: 'remembered' })])
    expect(ledger.allows(session, 'write\u0000a.ts')).toBe(false)
  })

  it('reports nothing for an unknown session', () => {
    expect(new SessionLedger().entries('nope')).toEqual([])
  })

  it('keeps the trail bounded', () => {
    const ledger = new SessionLedger()
    for (let index = 0; index < 260; index += 1) ledger.noteAsk(`c${String(index)}`, session, meta)
    expect(ledger.entries('s1').length).toBe(200)
  })
})

describe('SessionLedger / detail', () => {
  it('keeps the last structured preview per call', () => {
    const ledger = new SessionLedger()
    const hunks = [{ header: '@@ -1,1 +1,1 @@', oldStart: 1, oldCount: 1, newStart: 1, newCount: 1, lines: [{ kind: 'del' as const, text: 'a', oldLine: 1 }, { kind: 'add' as const, text: 'b', newLine: 1 }] }]
    ledger.noteDetail('c1', { text: '@@ -1,1 +1,1 @@\n-a\n+b', hunks })
    expect(ledger.detail('c1')?.text).toContain('@@')
    expect(ledger.detail('c1')?.hunks?.[0]?.lines).toHaveLength(2)
    expect(ledger.detail('missing')).toBeUndefined()
  })

  it('drops the oldest preview once bounded', () => {
    const ledger = new SessionLedger()
    for (let index = 0; index < 45; index += 1) ledger.noteDetail(`c${String(index)}`, { text: `text-${String(index)}` })
    expect(ledger.detail('c0')).toBeUndefined()
    expect(ledger.detail('c44')?.text).toBe('text-44')
  })
})
