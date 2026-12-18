import { describe, expect, it } from 'vitest'
import {
  PREVIEW_CACHE_BYTE_CAP,
  PREVIEW_CACHE_ENTRY_CAP,
  SessionLedger,
  grantKey,
} from '../src/host/ledger'
import type { CallMeta } from '../src/host/ledger'

const session = { id: 's1' }
const BINDING = { cwdHash: 'c0ffee00c0ffee00', identity: 'file:1:2' }
const KEY = grantKey('write', 'a.ts', BINDING) as string
const meta: CallMeta = { tool: 'write', path: 'a.ts', key: KEY }

/** Drive one complete approval round through the ledger. */
function approve(
  ledger: SessionLedger,
  outcome: string,
  callId = 'c1',
  requestId = 'r1',
  remember = false,
): void {
  ledger.noteAsk(callId, session, meta)
  if (remember) expect(ledger.setRemember(callId, true)).toEqual({ available: true, requested: true })
  ledger.observe(session, { type: 'approval/asked', data: { id: requestId, callId, toolName: 'write' } })
  ledger.observe(session, { type: 'approval/decided', data: { id: requestId, outcome } })
}

describe('grantKey', () => {
  it('binds tool and path to the cwd digest and target identity', () => {
    expect(grantKey('write', 'a.ts', BINDING)).toBe('write\u0000a.ts\u0000c0ffee00c0ffee00\u0000file:1:2')
    expect(grantKey('edit', 'a.ts', BINDING)).toBe('edit\u0000a.ts\u0000c0ffee00c0ffee00\u0000file:1:2')
    // A different cwd or a recreated/symlinked target yields a different key, never a hit.
    expect(grantKey('write', 'a.ts', { ...BINDING, cwdHash: 'ffffffffffffffff' })).not.toBe(grantKey('write', 'a.ts', BINDING))
    expect(grantKey('write', 'a.ts', { ...BINDING, identity: 'file:9:9' })).not.toBe(grantKey('write', 'a.ts', BINDING))
  })

  it('refuses a patch, a call without a path, an unbound target, or a NUL in the path', () => {
    expect(grantKey('apply_patch', undefined, BINDING)).toBeNull()
    expect(grantKey('write', undefined, BINDING)).toBeNull()
    expect(grantKey('write', 'a.ts', undefined)).toBeNull()
    expect(grantKey('write', '', BINDING)).toBeNull()
    expect(grantKey('write', 'a\u0000b', BINDING)).toBeNull()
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
  it('promotes allowed-once to a grant only after the user explicitly ticks remember', () => {
    const ledger = new SessionLedger()
    approve(ledger, 'allowed-once', 'c1', 'r1', true)
    expect(ledger.allows(session, KEY)).toBe(true)
    expect(ledger.count(session)).toBe(1)
  })

  it('keeps allowed-once one-shot without an explicit remember opt-in (M8)', () => {
    const ledger = new SessionLedger()
    // The platform's Allow button returns `allowed-once`; no box ticked means no grant.
    approve(ledger, 'allowed-once')
    expect(ledger.allows(session, KEY)).toBe(false)
    // No grant exists; the closed call stays opt-in-able only for a toggle that raced the
    // Allow click, never automatically.
    expect(ledger.rememberState('c1')).toEqual({ available: true, requested: false })
    expect(ledger.count(session)).toBe(0)
    // A later call to the same tool+path asks again.
    ledger.noteAsk('c2', session, meta)
    ledger.observe(session, { type: 'approval/asked', data: { id: 'r2', callId: 'c2' } })
    ledger.observe(session, { type: 'approval/decided', data: { id: 'r2', outcome: 'allowed-once' } })
    expect(ledger.count(session)).toBe(0)
  })

  it('does not remember when the remember option is turned off', () => {
    const ledger = new SessionLedger({ rememberEnabled: () => false })
    ledger.noteAsk('c1', session, meta)
    // Even a direct toggle is refused while the setting is off.
    expect(ledger.setRemember('c1', true)).toEqual({ available: false, requested: false })
    expect(ledger.rememberState('c1')).toEqual({ available: false, requested: false })
    ledger.observe(session, { type: 'approval/asked', data: { id: 'r1', callId: 'c1' } })
    ledger.observe(session, { type: 'approval/decided', data: { id: 'r1', outcome: 'allowed-once' } })
    expect(ledger.allows(session, KEY)).toBe(false)
  })

  it('keeps a non-opt-in allowed-once call opt-in-able for a racing toggle, then grants', () => {
    const ledger = new SessionLedger()
    approve(ledger, 'allowed-once')
    expect(ledger.allows(session, KEY)).toBe(false)
    // The remember RPC lost the race with the Allow click: the explicit opt-in still applies
    // to that just-allowed call.
    expect(ledger.setRemember('c1', true)).toEqual({ available: true, requested: true })
    expect(ledger.allows(session, KEY)).toBe(true)
  })

  it('cancels a pending opt-in when the user unticks the box', () => {
    const ledger = new SessionLedger()
    ledger.noteAsk('c1', session, meta)
    expect(ledger.rememberState('c1')).toEqual({ available: true, requested: false })
    expect(ledger.setRemember('c1', true)).toEqual({ available: true, requested: true })
    expect(ledger.rememberState('c1')).toEqual({ available: true, requested: true })
    expect(ledger.setRemember('c1', false)).toEqual({ available: true, requested: false })
    ledger.observe(session, { type: 'approval/asked', data: { id: 'r1', callId: 'c1' } })
    ledger.observe(session, { type: 'approval/decided', data: { id: 'r1', outcome: 'allowed-once' } })
    expect(ledger.allows(session, KEY)).toBe(false)
  })

  it('offers remember only for a bound write/edit ask, never for apply_patch', () => {
    const ledger = new SessionLedger()
    ledger.noteAsk('p1', session, { tool: 'apply_patch', files: ['a.ts'], key: null })
    expect(ledger.rememberState('p1')).toEqual({ available: false, requested: false })
    expect(ledger.setRemember('p1', true)).toEqual({ available: false, requested: false })
  })

  it('clears grants and pending remember intent when the session changes cwd', () => {
    const ledger = new SessionLedger()
    approve(ledger, 'allowed-once', 'c1', 'r1', true)
    expect(ledger.allows(session, KEY)).toBe(true)
    ledger.noteAsk('c2', session, meta)
    expect(ledger.setRemember('c2', true)).toEqual({ available: true, requested: true })

    ledger.observe(session, { type: 'working-directory/change', data: { cwd: '/other' } })
    expect(ledger.allows(session, KEY)).toBe(false)
    expect(ledger.grantsOf('s1')).toEqual([])
    // The pending ask for the old directory can no longer create a grant either.
    expect(ledger.rememberState('c2')).toEqual({ available: false, requested: false })
    ledger.observe(session, { type: 'approval/asked', data: { id: 'r2', callId: 'c2' } })
    ledger.observe(session, { type: 'approval/decided', data: { id: 'r2', outcome: 'allowed-once' } })
    expect(ledger.count(session)).toBe(0)
  })

  it('drops every binding of one tool+path on revoke and lists one row for it', () => {
    const ledger = new SessionLedger()
    const other = { tool: 'write', path: 'a.ts', key: grantKey('write', 'a.ts', { cwdHash: 'aaaaaaaaaaaaaaaa', identity: 'file:3:4' }) }
    approve(ledger, 'allowed-once', 'c1', 'r1', true)
    ledger.noteAsk('c2', session, other)
    ledger.setRemember('c2', true)
    ledger.observe(session, { type: 'approval/asked', data: { id: 'r2', callId: 'c2' } })
    ledger.observe(session, { type: 'approval/decided', data: { id: 'r2', outcome: 'allowed-once' } })
    expect(ledger.count(session)).toBe(2)
    // Both bindings are one displayed row: same tool + path as the user sees it.
    expect(ledger.grantsOf('s1')).toEqual([{ tool: 'write', path: 'a.ts' }])
    expect(ledger.revoke('s1', 'write', 'a.ts')).toBe(true)
    expect(ledger.count(session)).toBe(0)
    expect(ledger.grantsOf('s1')).toEqual([])
    expect(ledger.revoke('s1', 'write', 'a.ts')).toBe(false)
    // A late remember RPC for the revoked call must not silently re-add its grant.
    expect(ledger.setRemember('c1', true)).toEqual({ available: false, requested: false })
    expect(ledger.count(session)).toBe(0)
  })

  it('forgets a rejected or cancelled ask', () => {
    const ledger = new SessionLedger()
    approve(ledger, 'rejected')
    expect(ledger.allows(session, KEY)).toBe(false)
    approve(ledger, 'cancelled', 'c2', 'r2')
    expect(ledger.allows(session, KEY)).toBe(false)
  })

  it('ignores a decision that matches no ask of ours', () => {
    const ledger = new SessionLedger()
    ledger.observe(session, { type: 'approval/asked', data: { id: 'r9', callId: 'other' } })
    ledger.observe(session, { type: 'approval/decided', data: { id: 'r9', outcome: 'allowed-once' } })
    expect(ledger.count(session)).toBe(0)
  })

  it('keeps sessions apart', () => {
    const ledger = new SessionLedger()
    approve(ledger, 'allowed-once', 'c1', 'r1', true)
    expect(ledger.allows({ id: 's2' }, KEY)).toBe(false)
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
    expect(ledger.allows(session, KEY)).toBe(false)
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

  it('drops the oldest preview once the global cache is full', () => {
    const ledger = new SessionLedger()
    const total = PREVIEW_CACHE_ENTRY_CAP + 40
    for (let index = 0; index < total; index += 1) {
      ledger.noteDetail(`c${String(index)}`, { text: `text-${String(index)}` })
    }
    expect(ledger.detail('c39')).toBeUndefined()
    expect(ledger.detail('c40')?.text).toBe('text-40')
    expect(ledger.detail(`c${String(total - 1)}`)?.text).toBe(`text-${String(total - 1)}`)
  })

  it('keeps a preview for every row inside the audit window', () => {
    const ledger = new SessionLedger()
    for (let index = 0; index < 200; index += 1) {
      ledger.noteAsk(`c${String(index)}`, session, meta)
      ledger.noteDetail(`c${String(index)}`, { text: `text-${String(index)}` }, session)
    }
    expect(ledger.entries('s1')).toHaveLength(200)
    // The trail used to keep 200 rows while previews stopped at 40, so row 41 onward
    // opened onto nothing. Both windows are now the same cap.
    expect(ledger.detail('c0')?.text).toBe('text-0')
    expect(ledger.detail('c199')?.text).toBe('text-199')
  })

  it('releases a preview when its audit row leaves the window', () => {
    const ledger = new SessionLedger()
    for (let index = 0; index < 201; index += 1) {
      ledger.noteAsk(`c${String(index)}`, session, meta)
      ledger.noteDetail(`c${String(index)}`, { text: `text-${String(index)}` }, session)
    }
    expect(ledger.entries('s1')).toHaveLength(200)
    expect(ledger.entries('s1')[0]?.callId).toBe('c1')
    // The evicted row's diff must go with it: keeping it would leak memory, and the row
    // can no longer be opened to show it.
    expect(ledger.detail('c0')).toBeUndefined()
    expect(ledger.detail('c1')?.text).toBe('text-1')
    expect(ledger.detail('c200')?.text).toBe('text-200')
  })

  it('keeps a busy session from evicting the diffs of another session', () => {
    const ledger = new SessionLedger()
    const other = { id: 's2' }
    for (let index = 0; index < 200; index += 1) {
      ledger.noteAsk(`a${String(index)}`, session, meta)
      ledger.noteDetail(`a${String(index)}`, { text: `a-${String(index)}` }, session)
    }
    for (let index = 0; index < 200; index += 1) {
      ledger.noteAsk(`b${String(index)}`, other, meta)
      ledger.noteDetail(`b${String(index)}`, { text: `b-${String(index)}` }, other)
    }
    // Two full trails both keep their own previews instead of sharing one global window.
    expect(ledger.detail('a0')?.text).toBe('a-0')
    expect(ledger.detail('b0')?.text).toBe('b-0')
    expect(ledger.detail('a199')?.text).toBe('a-199')
    expect(ledger.detail('b199')?.text).toBe('b-199')
  })

  it('bounds 64 busy sessions with the global entry budget', () => {
    const ledger = new SessionLedger()
    // 64 sessions × 200 previews used to stay resident (12,800 diffs). The global cap must
    // keep the newest TAIL within the entry budget whatever the session count.
    for (let s = 0; s < 70; s += 1) {
      const owned = { id: `s${String(s)}` }
      for (let index = 0; index < 200; index += 1) {
        ledger.noteDetail(`c-${String(s)}-${String(index)}`, { text: `t-${String(s)}-${String(index)}` }, owned)
      }
    }
    const keptFrom = 70 * 200 - PREVIEW_CACHE_ENTRY_CAP
    const evicted = `c-${String(Math.floor((keptFrom - 1) / 200))}-${String((keptFrom - 1) % 200)}`
    const oldestKept = `c-${String(Math.floor(keptFrom / 200))}-${String(keptFrom % 200)}`
    expect(ledger.detail('c-0-0')).toBeUndefined()
    expect(ledger.detail(evicted)).toBeUndefined()
    expect(ledger.detail(oldestKept)?.text).toBe(`t-${String(Math.floor(keptFrom / 200))}-${String(keptFrom % 200)}`)
    expect(ledger.detail('c-69-199')?.text).toBe('t-69-199')
  })

  it('evicts least-recently-used previews, not first-in previews', () => {
    const ledger = new SessionLedger()
    for (let index = 0; index < PREVIEW_CACHE_ENTRY_CAP; index += 1) {
      ledger.noteDetail(`c${String(index)}`, { text: `text-${String(index)}` })
    }
    // Reading a preview makes it the most recent: it must survive the next eviction round.
    expect(ledger.detail('c0')?.text).toBe('text-0')
    for (let index = 0; index < 10; index += 1) ledger.noteDetail(`x${String(index)}`, { text: `x-${String(index)}` })
    expect(ledger.detail('c0')?.text).toBe('text-0')
    expect(ledger.detail('c1')).toBeUndefined()
    expect(ledger.detail('x9')?.text).toBe('x-9')
  })

  it('bounds the cache by estimated bytes even when the entry count is small', () => {
    const ledger = new SessionLedger()
    // Each preview weighs about a quarter of the byte cap, so the byte budget — not the
    // entry cap — is what evicts here.
    const chunk = 'x'.repeat(Math.ceil(PREVIEW_CACHE_BYTE_CAP / 16))
    for (let index = 0; index < 9; index += 1) {
      ledger.noteDetail(`big${String(index)}`, { text: `${String(index)}${chunk}` })
    }
    expect(ledger.detail('big0')).toBeUndefined()
    expect(ledger.detail('big1')).toBeUndefined()
    expect(ledger.detail('big8')?.text.startsWith('8')).toBe(true)
  })

  it('releases a disposed session, its previews and its grants', () => {
    const ledger = new SessionLedger()
    const other = { id: 's2' }
    approve(ledger, 'allowed-once', 'c1', 'r1', true)
    ledger.noteDetail('c1', { text: 'preview-s1' }, session)
    ledger.noteDetail('o1', { text: 'preview-s2' }, other)
    ledger.noteAsk('o2', other, { ...meta, path: 'b.ts' })
    expect(ledger.entries('s1')).toHaveLength(1)
    expect(ledger.allows(session, KEY)).toBe(true)

    ledger.forgetSession(session)
    expect(ledger.entries('s1')).toEqual([])
    expect(ledger.detail('c1')).toBeUndefined()
    expect(ledger.allows(session, KEY)).toBe(false)
    expect(ledger.grantsOf('s1')).toEqual([])
    expect(ledger.sessionOf('s1')).toBeUndefined()
    // The other session's trail, preview and pending ask stay intact.
    expect(ledger.detail('o1')?.text).toBe('preview-s2')
    expect(ledger.detail('o2')).toBeUndefined()
    expect(ledger.entries('s2')).toHaveLength(1)
  })

  it('drops pending asks of a disposed session so a late decision cannot grant', () => {
    const ledger = new SessionLedger()
    ledger.noteAsk('c1', session, meta)
    ledger.forgetSession(session)
    ledger.observe(session, { type: 'approval/asked', data: { id: 'r1', callId: 'c1' } })
    ledger.observe(session, { type: 'approval/decided', data: { id: 'r1', outcome: 'allowed-once' } })
    expect(ledger.count(session)).toBe(0)
    expect(ledger.entries('s1')).toEqual([])
  })
})
