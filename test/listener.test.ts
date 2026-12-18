/**
 * The Host adapter: policy gating, decision shaping, and composition with whatever the rest
 * of the `tools/pre-execute` waterfall returns.
 */
import { appendFileSync, lstatSync, mkdtempSync, realpathSync, rmSync, symlinkSync, unlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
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

const tempDirs: string[] = []

/** A real temporary directory (canonicalized), removed after the test. */
function tempDir(): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'dsh-wg-listener-')))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

describe('installGate / policy', () => {
  it('asks with localized text when the approval policy is ask', async () => {
    const decision = await mount({ approval: { overrideOf: () => 'ask' } })(call, allow)
    expect(decision.kind).toBe('ask')
    expect(decision.reason).toBe('write-gate: write src/a.ts')
    // No filesystem in this mount, so the title degrades to a one-line summary and the
    // cheap preview stays in the detail payload.
    expect(decision.displayReason?.en).toBe('Write src/a.ts · preview only')
    expect(decision.displayReason?.zh).toBe('写入 src/a.ts · 仅预览')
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
    expect(decision.displayReason?.en).toContain('Write src/a.ts · preview only')
    expect(decision.displayReason?.en).not.toContain('\n+ hello')
    // The preview is appended to every locale the downstream listener supplied; a zh card
    // must not lose this gate's text just because the merge only knew about `en`.
    expect(decision.displayReason?.zh).toContain('自动审查拒绝。')
    expect(decision.displayReason?.zh).toContain('写入 src/a.ts · 仅预览')
  })

  it('accepts a plain-string displayReason from downstream', async () => {
    const downstream = () => Promise.resolve({ kind: 'ask', reason: 'r', displayReason: 'plain text' })
    const decision = await mount({ approval: { overrideOf: () => 'ask' } })(call, downstream)
    expect(decision.displayReason?.en).toContain('plain text')
    expect(decision.displayReason?.en).toContain('Write src/a.ts · preview only')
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
    expect(decision.displayReason?.en).toBe('Write a.ts · +1 −1')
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
    expect(decision.displayReason?.en).toBe('Write a.ts · preview only')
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
    expect(decision.displayReason?.en).toBe('Patch src/a.ts · +1 −1')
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
    expect(decision.displayReason?.en).toBe('Write src/a.ts · preview only')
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
    expect(decision.displayReason?.en).toBe('Write a.ts · +1 −1')
    expect(decision.displayReason?.zh).toBe('写入 a.ts · +1 −1')
  })

  it('states truncation in words instead of a bare ≥ symbol', async () => {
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
    expect(decision.displayReason?.en).not.toContain('≥')
    expect(decision.displayReason?.en).toContain('at least')
    expect(decision.displayReason?.en).toContain('preview cut')
  })

  it('reports how many of a truncated patch files the diff still shows', async () => {
    const gate = mount({ approval: { overrideOf: () => 'ask' }, config: { enabled: true, detailChars: 400 } })
    const long = Array.from({ length: 8 }, (_, index) => `-${String(index)} ${'x'.repeat(80)}`)
    const patch = [
      '*** Begin Patch',
      '*** Update File: a.ts',
      '@@',
      ...long,
      '*** Update File: b.ts',
      '@@',
      '-b',
      '+B',
      '*** End Patch',
    ].join('\n')
    const decision = await gate({ callId: 'trunc-patch', name: 'apply_patch', arguments: { input: patch }, agent: { session: { id: 's-patch-trunc' } } }, allow)
    // The budget cut the body inside the first file, so only 1 of the 2 touched files is shown.
    expect(decision.displayReason?.en).toContain('Patch 2 files (1 shown)')
    expect(decision.displayReason?.en).toContain('preview cut')
    expect(decision.displayReason?.en).toContain('at least')
    expect(decision.displayReason?.zh).toContain('补丁 2 个文件(已显示 1 个)')
  })
})

describe('installGate / composition detail', () => {
  it('captures the diff, the audit entry and the grant when downstream already asks', async () => {
    const dir = tempDir()
    writeFileSync(join(dir, 'a.ts'), 'a\nb\n')
    const services = {
      workingDirectory: { ensure: () => Promise.resolve(dir) },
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
    expect(decision.displayReason?.en).toContain('Write a.ts · +1 −1')
    expect(gate.ledger.detail('c-down')?.hunks).toHaveLength(1)
    expect(gate.ledger.entries('s-down')[0]?.callId).toBe('c-down')
    expect(gate.ledger.entries('s-down')[0]?.files).toEqual(['a.ts'])

    // The platform still emits the audit pair for this call, so composition must not lose it.
    // The user explicitly ticks remember on this composed card, so the grant can form.
    expect(gate.ledger.setRemember('c-down', true)).toEqual({ available: true, requested: true })
    gate.emit('session/event', session, { type: 'approval/asked', data: { id: 'r-down', callId: 'c-down' } })
    gate.emit('session/event', session, { type: 'approval/decided', data: { id: 'r-down', outcome: 'allowed-once' } })
    expect(gate.ledger.entries('s-down')[0]?.outcome).toBe('allowed-once')
    expect(gate.ledger.grantsOf('s-down')).toEqual([{ tool: 'write', path: 'a.ts' }])
    expect((await gate({ ...gated, callId: 'c-down-2' }, allow)).kind).toBe('allow')
  })
})

describe('installGate / remembered approvals', () => {
  const agent = { session: { id: 's-remember' } }

  /** One temp workspace with `a.ts`, a mutable cwd, and a preview reader over it. */
  function workspace(): { dir: string; cwd: { current: string }; services: Record<string, unknown> } {
    const dir = tempDir()
    writeFileSync(join(dir, 'a.ts'), 'old\n')
    const cwd = { current: dir }
    return {
      dir,
      cwd,
      services: {
        workingDirectory: { ensure: async () => cwd.current },
        fs: {
          resolve: async () => 'target',
          stat: async () => ({ type: 'file', size: 4 }),
          readText: async () => 'old\n',
        },
      },
    }
  }

  const callFor = (callId: string, path = 'a.ts') => ({
    callId,
    name: 'write',
    arguments: { file_path: path, content: 'new\n' },
    agent,
  })

  /** A gate with rememberApprovals on, over a real temp workspace. */
  function remembered(): ReturnType<typeof workspace> & { gate: Emitter } {
    const ws = workspace()
    const gate = mount({
      approval: { overrideOf: () => 'ask' },
      config: { enabled: true, rememberApprovals: true },
      services: ws.services,
    })
    return { ...ws, gate }
  }

  /** Replay the audit pair the platform appends for one ask. */
  function settle(gate: Emitter, outcome: string, callId = 'c1', requestId = 'r1'): void {
    gate.emit('session/event', agent.session, { type: 'approval/asked', data: { id: requestId, callId, toolName: 'write' } })
    gate.emit('session/event', agent.session, { type: 'approval/decided', data: { id: requestId, outcome } })
  }

  it('keeps allowed-once one-shot: clicking Allow without ticking Remember asks again (M8)', async () => {
    const { gate } = remembered()
    expect((await gate(callFor('c1'), allow)).kind).toBe('ask')
    settle(gate, 'allowed-once')
    expect(gate.ledger.grantsOf('s-remember')).toEqual([])
    // The platform only ever returns allowed-once; it must not silently become a grant.
    expect((await gate(callFor('c2'), allow)).kind).toBe('ask')
  })

  it('stops asking only after the user explicitly ticks remember and the call is allowed', async () => {
    const { gate } = remembered()
    expect((await gate(callFor('c1'), allow)).kind).toBe('ask')
    expect(gate.ledger.setRemember('c1', true)).toEqual({ available: true, requested: true })
    settle(gate, 'allowed-once')
    expect(gate.ledger.grantsOf('s-remember')).toEqual([{ tool: 'write', path: 'a.ts' }])
    expect((await gate(callFor('c2'), allow)).kind).toBe('allow')
    expect(gate.ledger.entries('s-remember').map((entry) => entry.outcome)).toEqual(['allowed-once', 'remembered'])
  })

  it('asks again when the same relative path is written in a different working directory', async () => {
    const { gate, cwd, dir } = remembered()
    expect((await gate(callFor('c1'), allow)).kind).toBe('ask')
    gate.ledger.setRemember('c1', true)
    settle(gate, 'allowed-once')
    expect(gate.ledger.grantsOf('s-remember')).toHaveLength(1)

    // A second workspace has its own `a.ts`; the same relative path now names another file.
    const other = tempDir()
    writeFileSync(join(other, 'a.ts'), 'other\n')
    cwd.current = other
    // The cwd digest is part of the key, so the old grant cannot hit even before any event.
    expect((await gate(callFor('c2'), allow)).kind).toBe('ask')
    // The platform's cwd-change event also clears the old grant so it is no longer listed
    // or revivable; going back to the original directory must ask again.
    gate.emit('session/event', agent.session, { type: 'working-directory/change', data: { cwd: other } })
    expect(gate.ledger.grantsOf('s-remember')).toEqual([])
    cwd.current = dir
    expect((await gate(callFor('c3'), allow)).kind).toBe('ask')
  })

  it('asks again after the target file is deleted and recreated at the same path', async () => {
    const { gate, dir } = remembered()
    const file = join(dir, 'a.ts')
    utimesSync(file, new Date(1_700_000_000_000), new Date(1_700_000_000_000))
    expect((await gate(callFor('c1'), allow)).kind).toBe('ask')
    gate.ledger.setRemember('c1', true)
    settle(gate, 'allowed-once')
    expect((await gate(callFor('c2'), allow)).kind).toBe('allow')

    // Deterministic on every filesystem: recreate with a different size and an explicit
    // mtime. The stat fingerprint changes even when ext4 hands back the same inode, so the
    // stale grant must not match.
    unlinkSync(file)
    writeFileSync(file, 'a completely different replacement\n')
    utimesSync(file, new Date(1_700_100_000_000), new Date(1_700_100_000_000))
    expect((await gate(callFor('c3'), allow)).kind).toBe('ask')
  })

  it('asks again when the same inode changes size or mtime at the same path', async () => {
    const { gate, dir } = remembered()
    const file = join(dir, 'a.ts')
    expect((await gate(callFor('c1'), allow)).kind).toBe('ask')
    gate.ledger.setRemember('c1', true)
    settle(gate, 'allowed-once')
    expect((await gate(callFor('c2'), allow)).kind).toBe('allow')

    // In-place append: the inode is untouched, but size, mtime and ctime change.
    const beforeSize = lstatSync(file, { bigint: true })
    appendFileSync(file, 'more\n')
    const afterSize = lstatSync(file, { bigint: true })
    expect(afterSize.dev).toBe(beforeSize.dev)
    expect(afterSize.ino).toBe(beforeSize.ino)
    expect(afterSize.size).not.toBe(beforeSize.size)
    expect((await gate(callFor('c3'), allow)).kind).toBe('ask')

    // Re-remember the appended state, then move only the mtime with explicit utimes: the
    // dev, ino and size all stay the same, yet the fingerprint differs, so the grant misses.
    gate.ledger.setRemember('c3', true)
    settle(gate, 'allowed-once', 'c3', 'r2')
    expect((await gate(callFor('c4'), allow)).kind).toBe('allow')
    const beforeMtime = lstatSync(file, { bigint: true })
    utimesSync(file, new Date(1_700_000_000_000), new Date(1_700_000_000_000))
    const afterMtime = lstatSync(file, { bigint: true })
    expect(afterMtime.dev).toBe(beforeMtime.dev)
    expect(afterMtime.ino).toBe(beforeMtime.ino)
    expect(afterMtime.size).toBe(beforeMtime.size)
    expect(afterMtime.mtimeNs).not.toBe(beforeMtime.mtimeNs)
    expect((await gate(callFor('c5'), allow)).kind).toBe('ask')
  })

  it('asks again when the target is replaced by a symlink', async () => {
    const { gate, dir } = remembered()
    expect((await gate(callFor('c1'), allow)).kind).toBe('ask')
    gate.ledger.setRemember('c1', true)
    settle(gate, 'allowed-once')
    expect((await gate(callFor('c2'), allow)).kind).toBe('allow')

    unlinkSync(join(dir, 'a.ts'))
    writeFileSync(join(dir, 'victim.ts'), 'do not write\n')
    symlinkSync(join(dir, 'victim.ts'), join(dir, 'a.ts'))
    expect((await gate(callFor('c3'), allow)).kind).toBe('ask')
  })

  it('asks once more after remembering the creation of a freshly written file', async () => {
    const { gate, dir } = remembered()
    expect((await gate(callFor('c1', 'fresh.ts'), allow)).kind).toBe('ask')
    gate.ledger.setRemember('c1', true)
    settle(gate, 'allowed-once')
    // At approval time `fresh.ts` was absent; the write creates a new inode, so the next
    // write asks once more before the now-existing file can be remembered.
    writeFileSync(join(dir, 'fresh.ts'), 'created\n')
    expect((await gate(callFor('c2', 'fresh.ts'), allow)).kind).toBe('ask')
  })

  it('keeps asking after the user rejected it', async () => {
    const { gate } = remembered()
    await gate(callFor('c1'), allow)
    gate.ledger.setRemember('c1', true)
    settle(gate, 'rejected')
    expect(gate.ledger.grantsOf('s-remember')).toEqual([])
    expect((await gate(callFor('c2'), allow)).kind).toBe('ask')
  })

  it('keeps asking for apply_patch, which names several files', async () => {
    const { gate } = remembered()
    const patch = { callId: 'p1', name: 'apply_patch', arguments: { input: '*** Update File: a.ts\n@@\n-x\n+y' }, agent }
    expect((await gate(patch, allow)).kind).toBe('ask')
    expect(gate.ledger.setRemember('p1', true)).toEqual({ available: false, requested: false })
    settle(gate, 'allowed-once', 'p1', 'r2')
    expect((await gate({ ...patch, callId: 'p2' }, allow)).kind).toBe('ask')
  })

  it('never remembers unless the setting is on', async () => {
    const ws = workspace()
    const gate = mount({ approval: { overrideOf: () => 'ask' }, services: ws.services })
    await gate(callFor('c1'), allow)
    expect(gate.ledger.setRemember('c1', true)).toEqual({ available: false, requested: false })
    settle(gate, 'allowed-once')
    expect((await gate(callFor('c2'), allow)).kind).toBe('ask')
  })

  it('does not offer remember for a target it cannot bind (no working directory)', async () => {
    const gate = mount({ approval: { overrideOf: () => 'ask' }, config: { enabled: true, rememberApprovals: true } })
    expect((await gate(callFor('c1'), allow)).kind).toBe('ask')
    expect(gate.ledger.setRemember('c1', true)).toEqual({ available: false, requested: false })
    settle(gate, 'allowed-once')
    expect((await gate(callFor('c2'), allow)).kind).toBe('ask')
  })

  it('does not leak a grant into another session', async () => {
    const { gate } = remembered()
    await gate(callFor('c1'), allow)
    gate.ledger.setRemember('c1', true)
    settle(gate, 'allowed-once')
    const other = { ...callFor('c3'), agent: { session: { id: 's-other' } } }
    expect((await gate(other, allow)).kind).toBe('ask')
  })
})

describe('installGate / session lifecycle', () => {
  it('releases a disposed session trail, preview and grants', async () => {
    const dir = tempDir()
    writeFileSync(join(dir, 'a.ts'), 'old\n')
    const gate = mount({
      approval: { overrideOf: () => 'ask' },
      config: { enabled: true, rememberApprovals: true },
      services: { workingDirectory: { ensure: async () => dir } },
    })
    const session = { id: 's-disposed' }
    const call = { callId: 'd1', name: 'write', arguments: { file_path: 'a.ts', content: 'x\n' }, agent: { session } }
    expect((await gate(call, allow)).kind).toBe('ask')
    expect(gate.ledger.setRemember('d1', true)).toEqual({ available: true, requested: true })
    gate.emit('session/event', session, { type: 'approval/asked', data: { id: 'r1', callId: 'd1' } })
    gate.emit('session/event', session, { type: 'approval/decided', data: { id: 'r1', outcome: 'allowed-once' } })
    expect(gate.ledger.entries('s-disposed')).toHaveLength(1)
    expect(gate.ledger.detail('d1')).toBeDefined()
    expect(gate.ledger.grantsOf('s-disposed')).toHaveLength(1)

    // `session/disposed` is the platform's "this session left the store" feed; the ledger
    // must drop the session's memory instead of keeping it until the process exits.
    gate.emit('session/disposed', session)
    expect(gate.ledger.entries('s-disposed')).toEqual([])
    expect(gate.ledger.detail('d1')).toBeUndefined()
    expect(gate.ledger.grantsOf('s-disposed')).toEqual([])
  })
})

describe('installGate / degraded and fail-closed', () => {
  it('allows structurally and records that nobody was asked when no approval service exists', async () => {
    const gate = mount({ config: { enabled: true } })
    const decision = await gate(call, allow)
    expect(decision.kind).toBe('allow')
    const [row] = gate.ledger.entries('s1')
    expect(row?.outcome).toBe('allowed-degraded')
    expect(row?.reason).toContain('no approval service')
  })

  it('records a degraded allow when the session policy is never', async () => {
    const gate = mount({ approval: { overrideOf: () => 'never' }, config: { enabled: true } })
    expect((await gate(call, allow)).kind).toBe('allow')
    const [row] = gate.ledger.entries('s1')
    expect(row?.outcome).toBe('allowed-degraded')
    expect(row?.reason).toContain('"never"')
  })

  it('fails closed when reading the approval policy throws', async () => {
    const broken = {
      config: { policy: 'ask' as const },
      overrideOf: (): 'ask' => {
        throw new Error('approval service unavailable')
      },
    }
    const next = vi.fn(allow)
    const gate = mount({ approval: broken, config: { enabled: true } })
    const decision = await gate({ ...call, callId: 'refused-1' }, next)
    // The tool body must never run: no write happens when the gate cannot read the policy.
    expect(next).not.toHaveBeenCalled()
    expect(decision.kind).toBe('deny')
    expect(decision.reason).toContain('approval policy unreadable')
    expect(decision.displayReason?.en).toContain('refused')
    expect(decision.displayReason?.zh).toContain('已拒绝')
    const [row] = gate.ledger.entries('s1')
    expect(row?.outcome).toBe('unavailable')
    expect(row?.reason).toContain('could not be read')
  })

  it('does not fail closed for an ungated tool or a disabled gate', async () => {
    const broken = { overrideOf: () => { throw new Error('unavailable') } }
    const read = { name: 'read', arguments: { file_path: 'a.md' }, agent: { session: { id: 's1' } } }
    const next = vi.fn(allow)
    expect((await mount({ approval: broken, config: { enabled: true } })(read, next)).kind).toBe('allow')
    expect(next).toHaveBeenCalledOnce()
    const disabledNext = vi.fn(allow)
    expect((await mount({ approval: broken, config: { enabled: false } })(call, disabledNext)).kind).toBe('allow')
    expect(disabledNext).toHaveBeenCalledOnce()
  })

  it('stays structural (allow, no audit row) when there is no session to attribute', async () => {
    const gate = mount({ config: { enabled: true } })
    const headless = { name: 'write', arguments: { file_path: 'a.ts', content: 'x' } }
    expect((await gate(headless, allow)).kind).toBe('allow')
    expect(gate.ledger.entries('s1')).toEqual([])
  })
})
