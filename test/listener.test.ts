/**
 * The Host adapter: policy gating, decision shaping, and composition with whatever the rest
 * of the `tools/pre-execute` waterfall returns.
 */
import { describe, expect, it, vi } from 'vitest'
import type { Context } from '@deepseek-ai/cordis'
import { installGate } from '../src/index'

/** The listener shape `installGate` registers. */
type Listener = (
  exec: { name: string; arguments?: unknown; agent?: unknown; callId?: unknown },
  next: () => Promise<unknown>,
) => Promise<{ kind: string; reason?: string; displayReason?: { en: string; [locale: string]: string } }>

/** A captured listener that can also replay observation events into the plugin. */
type Emitter = Listener & {
  emit: (event: string, ...args: unknown[]) => void
  /** The ledger the gate writes into, for asserting captured details. */
  ledger: import('../src/host/ledger').SessionLedger
}

/** Stub Cordis context that captures the registered `tools/pre-execute` listener. */
function mount(
  options: {
    approval?: unknown
    config?: Record<string, unknown>
    services?: Record<string, unknown>
  } = {},
): Emitter {
  let listener: Listener | undefined
  const handlers = new Map<string, Array<(...args: unknown[]) => unknown>>()
  const ctx = {
    get: (name: string) =>
      name === 'approval' ? options.approval : options.services?.[name],
    on: (event: string, fn: (...args: unknown[]) => unknown) => {
      const list = handlers.get(event) ?? []
      list.push(fn)
      handlers.set(event, list)
      if (event === 'tools/pre-execute') listener = fn as Listener
      return () => {
        handlers.delete(event)
        if (event === 'tools/pre-execute') listener = undefined
      }
    },
    effect: (fn: () => unknown) => {
      fn()
    },
  }
  const ledger = installGate(ctx as unknown as Context, options.config ?? { enabled: true })
  if (listener === undefined) throw new Error('installGate did not register a listener')
  const emitter = listener as Emitter
  emitter.emit = (event, ...args) => {
    for (const fn of handlers.get(event) ?? []) fn(...args)
  }
  emitter.ledger = ledger
  return emitter
}

const allow = () => Promise.resolve({ kind: 'allow' })
const call = { name: 'write', arguments: { file_path: 'src/a.ts', content: 'hello\n' }, agent: { session: { id: 's1' } } }

describe('installGate / policy', () => {
  it('asks with localized text when the approval policy is ask', async () => {
    const decision = await mount({ approval: { overrideOf: () => 'ask' } })(call, allow)
    expect(decision.kind).toBe('ask')
    expect(decision.reason).toBe('write-gate: write src/a.ts')
    // No filesystem in this mount, so the title degrades to a one-line summary and the
    // cheap preview stays in the detail payload.
    expect(decision.displayReason?.en).toBe('write-gate: write src/a.ts · preview')
    expect(decision.displayReason?.zh).toBe('写入闸门: write src/a.ts · 预览')
  })

  it('stands aside when the session policy is never, instead of failing the call closed', async () => {
    const next = vi.fn(allow)
    const decision = await mount({ approval: { overrideOf: () => 'never' } })(call, next)
    expect(decision.kind).toBe('allow')
    expect(next).toHaveBeenCalledOnce()
  })

  it('falls back to the service policy default when the session logged no override', async () => {
    const never = await mount({ approval: { config: { policy: 'never' } } })(call, allow)
    expect(never.kind).toBe('allow')
    const ask = await mount({ approval: { config: { policy: 'ask' } } })(call, allow)
    expect(ask.kind).toBe('ask')
  })

  it('treats a missing override and a missing default as ask', async () => {
    const decision = await mount({ approval: {} })(call, allow)
    expect(decision.kind).toBe('ask')
  })

  it('stands aside without an approval seam', async () => {
    expect((await mount()(call, allow)).kind).toBe('allow')
  })

  it('stands aside without an agent to route the question through', async () => {
    const headless = { name: 'write', arguments: { file_path: 'src/a.ts', content: 'x' } }
    expect((await mount({ approval: { overrideOf: () => 'ask' } })(headless, allow)).kind).toBe('allow')
  })

  it('stands aside when the gate is disabled', async () => {
    expect((await mount({ approval: { overrideOf: () => 'ask' }, config: { enabled: false } })(call, allow)).kind).toBe('allow')
  })
})

describe('installGate / composition', () => {
  it('appends its preview to a downstream ask and keeps that ask', async () => {
    const downstream = () =>
      Promise.resolve({
        kind: 'ask',
        reason: 'auto review denied tool "write": too broad',
        displayReason: { en: 'Auto review denied.', zh: '自动审查拒绝。' },
      })
    const decision = await mount({ approval: { overrideOf: () => 'ask' } })(call, downstream)
    expect(decision.kind).toBe('ask')
    expect(decision.reason).toBe('auto review denied tool "write": too broad')
    expect(decision.displayReason?.en).toContain('Auto review denied.')
    // The merge appends the one-line summary, never the multi-line preview.
    expect(decision.displayReason?.en).toContain('write-gate: write src/a.ts · preview')
    expect(decision.displayReason?.en).not.toContain('\n+ hello')
    // The preview is appended to every locale the downstream listener supplied; a zh card
    // must not lose this gate's text just because the merge only knew about `en`.
    expect(decision.displayReason?.zh).toContain('自动审查拒绝。')
    expect(decision.displayReason?.zh).toContain('写入闸门: write src/a.ts · 预览')
  })

  it('accepts a plain-string displayReason from downstream', async () => {
    const downstream = () => Promise.resolve({ kind: 'ask', reason: 'r', displayReason: 'plain text' })
    const decision = await mount({ approval: { overrideOf: () => 'ask' } })(call, downstream)
    expect(decision.displayReason?.en).toContain('plain text')
    expect(decision.displayReason?.en).toContain('write-gate: write src/a.ts · preview')
  })

  it('passes a downstream denial through untouched', async () => {
    const deny = () => Promise.resolve({ kind: 'deny', reason: 'downstream said no' })
    expect(await mount({ approval: { overrideOf: () => 'ask' } })(call, deny)).toEqual({ kind: 'deny', reason: 'downstream said no' })
  })

  it('shows a diff when the filesystem can read the target', async () => {
    const services = {
      workingDirectory: { ensure: () => Promise.resolve('/repo') },
      fs: {
        resolve: () => Promise.resolve({ target: 'a.ts' }),
        stat: () => Promise.resolve({ type: 'file', size: 4 }),
        readText: () => Promise.resolve('a\nb\n'),
      },
    }
    const call = { callId: 'diff-1', name: 'write', arguments: { file_path: 'a.ts', content: 'a\nX\n' }, agent: { session: { id: 's1' } } }
    const gate = mount({ approval: { overrideOf: () => 'ask' }, services })
    const decision = await gate(call, allow)
    // The card title stays one line; the diff moves to the detail slot, keyed by call id.
    expect(decision.displayReason?.en).toBe('write-gate: write a.ts · 1 hunk · +1 -1')
    const detail = gate.ledger.detail('diff-1')
    expect(detail?.text).toContain('~ a.ts: 2 → 2 lines')
    expect(detail?.text).toContain('+X')
    expect(detail?.hunks?.[0]?.path).toBe('a.ts')
    expect(detail?.files).toEqual(['a.ts'])
  })

  it('falls back to the cheap preview when the read fails', async () => {
    const services = {
      workingDirectory: { ensure: () => Promise.resolve('/repo') },
      fs: {
        resolve: () => Promise.reject(new Error('FS_NOT_FOUND')),
      },
    }
    const call = { callId: 'fallback-1', name: 'write', arguments: { file_path: 'a.ts', content: 'a\n' }, agent: { session: { id: 's1' } } }
    const gate = mount({ approval: { overrideOf: () => 'ask' }, services })
    const decision = await gate(call, allow)
    expect(decision.kind).toBe('ask')
    expect(decision.displayReason?.en).toBe('write-gate: write a.ts · preview')
    expect(gate.ledger.detail('fallback-1')?.text).toContain('+ content: 1 lines')
  })

  it('does not read the target when downstream already denies', async () => {
    const read = vi.fn(() => Promise.resolve('a\n'))
    const services = {
      workingDirectory: { ensure: () => Promise.resolve('/repo') },
      fs: {
        resolve: () => Promise.resolve({ target: 'a.ts' }),
        stat: () => Promise.resolve({ type: 'file', size: 2 }),
        readText: read,
      },
    }
    const deny = () => Promise.resolve({ kind: 'deny', reason: 'no' })
    const decision = await mount({ approval: { overrideOf: () => 'ask' }, services })(call, deny)
    expect(decision).toEqual({ kind: 'deny', reason: 'no' })
    expect(read).not.toHaveBeenCalled()
  })

  it('previews an apply_patch from its real `input` argument', async () => {
    const patch = {
      name: 'apply_patch',
      arguments: { input: '*** Begin Patch\n*** Update File: src/a.ts\n@@\n-old\n+new\n*** End Patch' },
      agent: { session: { id: 's1' } },
    }
    const withId = { ...patch, callId: 'patch-1' }
    const gate = mount({ approval: { overrideOf: () => 'ask' } })
    const decision = await gate(withId, allow)
    expect(decision.displayReason?.en).toBe('write-gate: apply_patch src/a.ts · 1 hunk · +1 -1')
    const detail = gate.ledger.detail('patch-1')
    expect(detail?.text).toContain('patch: 6 lines')
    expect(detail?.text).toContain('*** Update File: src/a.ts')
    expect(detail?.hunks?.[0]?.path).toBe('src/a.ts')
  })
})

describe('installGate / one-line title', () => {
  it('keeps the title single-line when the filesystem cannot be read', async () => {
    const gate = mount({ approval: { overrideOf: () => 'ask' } })
    const decision = await gate(call, allow)
    expect(decision.displayReason?.en).not.toContain('\n')
    expect(decision.displayReason?.en).toBe('write-gate: write src/a.ts · preview')
  })

  it('localizes the title and omits zero counters', async () => {
    const services = {
      workingDirectory: { ensure: () => Promise.resolve('/repo') },
      fs: {
        resolve: () => Promise.resolve({ target: 'a.ts' }),
        stat: () => Promise.resolve({ type: 'file', size: 4 }),
        readText: () => Promise.resolve('a\nb\n'),
      },
    }
    const gate = mount({ approval: { overrideOf: () => 'ask' }, services })
    const decision = await gate({ callId: 'zh-1', name: 'write', arguments: { file_path: 'a.ts', content: 'a\nX\n' }, agent: { session: { id: 's-zh' } } }, allow)
    expect(decision.displayReason?.en).toBe('write-gate: write a.ts · 1 hunk · +1 -1')
    expect(decision.displayReason?.zh).toBe('写入闸门: write a.ts · 1 处改动 · +1 -1')
  })

  it('marks truncated counters as a floor', async () => {
    const services = {
      workingDirectory: { ensure: () => Promise.resolve('/repo') },
      fs: {
        resolve: () => Promise.resolve({ target: 'a.ts' }),
        stat: () => Promise.resolve({ type: 'file', size: 4 }),
        readText: () => Promise.resolve(Array.from({ length: 40 }, (_, index) => `line ${String(index)}`).join('\n')),
      },
    }
    const gate = mount({ approval: { overrideOf: () => 'ask' }, config: { enabled: true, detailChars: 400 }, services })
    const content = Array.from({ length: 40 }, (_, index) => `rewritten ${String(index)} with a longer body`).join('\n')
    const decision = await gate({ callId: 'trunc-1', name: 'write', arguments: { file_path: 'a.ts', content }, agent: { session: { id: 's-trunc' } } }, allow)
    expect(decision.displayReason?.en).toContain('≥')
  })
})

describe('installGate / composition detail', () => {
  it('captures the diff, the audit entry and the grant when downstream already asks', async () => {
    const services = {
      workingDirectory: { ensure: () => Promise.resolve('/repo') },
      fs: {
        resolve: () => Promise.resolve({ target: 'a.ts' }),
        stat: () => Promise.resolve({ type: 'file', size: 4 }),
        readText: () => Promise.resolve('a\nb\n'),
      },
    }
    const gate = mount({ approval: { overrideOf: () => 'ask' }, config: { enabled: true, rememberApprovals: true }, services })
    const session = { id: 's-down' }
    const gated = { callId: 'c-down', name: 'write', arguments: { file_path: 'a.ts', content: 'a\nX\n' }, agent: { session } }
    const downstream = () => Promise.resolve({ kind: 'ask', reason: 'auto review: too broad', displayReason: { en: 'Auto review.' } })

    const decision = await gate(gated, downstream)
    expect(decision.reason).toBe('auto review: too broad')
    expect(decision.displayReason?.en).toContain('Auto review.')
    expect(decision.displayReason?.en).toContain('write-gate: write a.ts · 1 hunk · +1 -1')
    expect(gate.ledger.detail('c-down')?.hunks).toHaveLength(1)
    expect(gate.ledger.entries('s-down')[0]?.callId).toBe('c-down')
    expect(gate.ledger.entries('s-down')[0]?.files).toEqual(['a.ts'])

    // The platform still emits the audit pair for this call, so composition must not lose it.
    gate.emit('session/event', session, { type: 'approval/asked', data: { id: 'r-down', callId: 'c-down' } })
    gate.emit('session/event', session, { type: 'approval/decided', data: { id: 'r-down', outcome: 'allowed-once' } })
    expect(gate.ledger.entries('s-down')[0]?.outcome).toBe('allowed-once')
    expect((await gate({ ...gated, callId: 'c-down-2' }, allow)).kind).toBe('allow')
  })
})

describe('installGate / remembered approvals', () => {
  const agent = { session: { id: 's-remember' } }
  const call = { callId: 'c1', name: 'write', arguments: { file_path: 'a.ts', content: 'x' }, agent }
  const remembered = () => mount({ approval: { overrideOf: () => 'ask' }, config: { enabled: true, rememberApprovals: true } })

  /** Replay the audit pair the platform appends for one ask. */
  function settle(gate: Emitter, outcome: string, callId = 'c1', requestId = 'r1'): void {
    gate.emit('session/event', agent.session, { type: 'approval/asked', data: { id: requestId, callId, toolName: 'write' } })
    gate.emit('session/event', agent.session, { type: 'approval/decided', data: { id: requestId, outcome } })
  }

  it('stops asking once this session granted the same tool and path', async () => {
    const gate = remembered()
    expect((await gate(call, allow)).kind).toBe('ask')
    settle(gate, 'allowed-once')
    expect((await gate({ ...call, callId: 'c2' }, allow)).kind).toBe('allow')
  })

  it('keeps asking after the user rejected it', async () => {
    const gate = remembered()
    await gate(call, allow)
    settle(gate, 'rejected')
    expect((await gate({ ...call, callId: 'c2' }, allow)).kind).toBe('ask')
  })

  it('keeps asking for apply_patch, which names several files', async () => {
    const gate = remembered()
    const patch = { callId: 'p1', name: 'apply_patch', arguments: { input: '*** Update File: a.ts\n@@\n-x\n+y' }, agent }
    expect((await gate(patch, allow)).kind).toBe('ask')
    settle(gate, 'allowed-once', 'p1', 'r2')
    expect((await gate({ ...patch, callId: 'p2' }, allow)).kind).toBe('ask')
  })

  it('never remembers unless the setting is on', async () => {
    const gate = mount({ approval: { overrideOf: () => 'ask' } })
    await gate(call, allow)
    settle(gate, 'allowed-once')
    expect((await gate({ ...call, callId: 'c2' }, allow)).kind).toBe('ask')
  })

  it('does not leak a grant into another session', async () => {
    const gate = remembered()
    await gate(call, allow)
    settle(gate, 'allowed-once')
    const other = { ...call, callId: 'c3', agent: { session: { id: 's-other' } } }
    expect((await gate(other, allow)).kind).toBe('ask')
  })
})
