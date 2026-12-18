/**
 * A grant must be re-validated with a fresh `lstat` before every hit, and the identity must
 * cover more than `dev:ino`: on Linux ext4 an unlink/recreate can reuse the inode number.
 * These tests mock `node:fs/promises` so the same-`dev:ino` changes (`size`, `mtimeNs`,
 * `ctimeNs`) and the `dev`/`ino` changes are deterministic on every filesystem.
 */
import type { BigIntStats } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import type { Context } from '@deepseek-ai/cordis'

/** The stat fields the grant fingerprint is built from. */
type StatFields = { dev: bigint; ino: bigint; size: bigint; mtimeNs: bigint; ctimeNs: bigint }

/** Baseline where every field is a distinctive bigint. */
const base: StatFields = {
  dev: 66305n,
  ino: 8283884n,
  size: 4n,
  mtimeNs: 1_700_000_000_000_000_000n,
  ctimeNs: 1_700_000_000_000_000_000n,
}

/** Mutable result of the mocked `lstat`, swapped between gate calls. */
const mock = vi.hoisted(() => ({ stat: null as StatFields | null }))

vi.mock('node:fs/promises', () => ({
  realpath: async (path: string) => path,
  lstat: async () => {
    const stat = mock.stat
    if (stat === null) throw Object.assign(new Error('missing'), { code: 'ENOENT' })
    return {
      ...stat,
      isSymbolicLink: () => false,
      isFile: () => true,
      isDirectory: () => false,
    } as unknown as BigIntStats
  },
}))

import { installGate } from '../src/index'

/** The listener `installGate` registers, with a board emitter and its ledger. */
type Emitter = ((
  exec: { name: string; arguments?: unknown; agent?: unknown; callId?: unknown },
  next: () => Promise<unknown>,
) => Promise<{ kind: string }>) & {
  emit: (event: string, ...args: unknown[]) => void
  ledger: import('../src/host/ledger').SessionLedger
}

/** Minimal Cordis stub: an ask policy, a working directory, and the session event feed. */
function mount(): Emitter {
  let listener: Emitter | undefined
  const handlers = new Map<string, Array<(...args: unknown[]) => unknown>>()
  const ctx = {
    get: (name: string) => {
      if (name === 'approval') return { overrideOf: () => 'ask' }
      if (name === 'workingDirectory') return { ensure: async () => '/repo' }
      return undefined
    },
    on: (event: string, fn: (...args: unknown[]) => unknown) => {
      const list = handlers.get(event) ?? []
      list.push(fn)
      handlers.set(event, list)
      if (event === 'tools/pre-execute') listener = fn as unknown as Emitter
      return () => {
        handlers.delete(event)
        if (event === 'tools/pre-execute') listener = undefined
      }
    },
    effect: (fn: () => unknown) => {
      fn()
    },
  }
  const ledger = installGate(ctx as unknown as Context, { enabled: true, rememberApprovals: true })
  if (listener === undefined) throw new Error('installGate did not register a listener')
  return Object.assign(listener, {
    emit: (event: string, ...args: unknown[]) => {
      for (const fn of handlers.get(event) ?? []) fn(...args)
    },
    ledger,
  })
}

const agent = { session: { id: 's-fp' } }
const allow = () => Promise.resolve({ kind: 'allow' })
const call = (callId: string) => ({
  callId,
  name: 'write',
  arguments: { file_path: 'a.ts', content: 'new\n' },
  agent,
})

/** Replay the audit pair the platform appends for one ask. */
function settle(gate: Emitter, callId: string, requestId: string): void {
  gate.emit('session/event', agent.session, { type: 'approval/asked', data: { id: requestId, callId, toolName: 'write' } })
  gate.emit('session/event', agent.session, { type: 'approval/decided', data: { id: requestId, outcome: 'allowed-once' } })
}

/**
 * One remember cycle at `initial`, then switch the mocked `lstat` to `changed` at the same
 * path and cwd and assert the next call asks again.
 */
async function asksAfterChange(initial: StatFields, changed: StatFields): Promise<void> {
  mock.stat = initial
  const gate = mount()
  expect((await gate(call('c1'), allow)).kind).toBe('ask')
  expect(gate.ledger.setRemember('c1', true)).toEqual({ available: true, requested: true })
  settle(gate, 'c1', 'r1')
  expect((await gate(call('c2'), allow)).kind).toBe('allow')

  mock.stat = changed
  expect((await gate(call('c3'), allow)).kind).toBe('ask')
}

describe('grant fingerprint / fresh lstat before every hit', () => {
  it('re-asks when only size changes while dev:ino stay the same', async () => {
    await asksAfterChange(base, { ...base, size: base.size + 1n })
  })

  it('re-asks when only mtimeNs changes while dev:ino stay the same', async () => {
    await asksAfterChange(base, { ...base, mtimeNs: base.mtimeNs + 1n })
  })

  it('re-asks when only ctimeNs changes while dev:ino stay the same', async () => {
    await asksAfterChange(base, { ...base, ctimeNs: base.ctimeNs + 1n })
  })

  it('re-asks when dev or ino changes too', async () => {
    await asksAfterChange(base, { ...base, dev: base.dev + 1n })
    await asksAfterChange(base, { ...base, ino: base.ino + 1n })
  })
})
