/**
 * Regression tests for the 0.10.1 boot crash: this plugin's `conversation.approval.detail`
 * registration must coexist with the platform's own occupant in either bundle order.
 *
 * The slot registry double in `test/slots-fake.ts` reproduces the platform rules the crash
 * depended on: same-priority registrations in one cell throw, the lowest priority renders.
 * Before the fix every case below either threw or rendered the wrong entry:
 *
 * - order A (write-gate loads first): the platform's own priority-0 registration threw;
 * - order B (platform loads first): this plugin's priority-0 registration threw inside the
 *   declaration wait, so the rich diff detail never rendered at all;
 * - disposing the plugin did not cancel the declaration wait, so a late declaration still
 *   registered an orphan entry;
 * - a repeated `apply` re-registered instead of replacing;
 * - two live loads (a second copy / a reload before the first unload) collided at one
 *   cell+priority, and an owner-props `form` overrode the config page's `configForms` face.
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { apply } from '../src/client/index'
import { APPROVAL_DETAIL_PRIORITY, OWN_CELL_PRIORITY, contributeSlot } from '../src/client/slot-registration'
import { PACKAGE_NAME } from '../src/shared'
import {
  FakeSlotRegistry,
  createFakeContext,
  fakeConfigForms,
  fakeSidebarTabs,
  priorityOf,
  type FakeEntry,
} from './slots-fake'

/** The slot the write gate's diff detail lives in. */
const DETAIL = 'conversation.approval.detail'

/** Marker component the platform registers at the default priority. */
const platformComponent = (): null => null

/** Marker component for a hypothetical priority-less write-gate registration. */
const writeGateAtZero = (): null => null

/** The entries this plugin owns (the negative-priority one). */
function ownedEntries(slots: FakeSlotRegistry): FakeEntry[] {
  return slots.entries(DETAIL).filter((entry) => entry.options.priority === APPROVAL_DETAIL_PRIORITY)
}

describe('the slot double reproduces the platform rules', () => {
  it('rejects a second registration in a single-slot cell at the same priority', () => {
    const slots = new FakeSlotRegistry()
    slots.declare(DETAIL, 'single')
    slots.register({ name: DETAIL }, platformComponent)
    expect(() => slots.register({ name: DETAIL }, writeGateAtZero))
      .toThrow(/single slot "conversation\.approval\.detail" already has a registration at priority 0/u)
  })

  it('renders the lowest priority and lets different priorities coexist in one cell', () => {
    const slots = new FakeSlotRegistry()
    slots.declare(DETAIL, 'single')
    slots.register({ name: DETAIL }, platformComponent)
    slots.register({ name: DETAIL, priority: APPROVAL_DETAIL_PRIORITY }, writeGateAtZero)
    expect(slots.entries(DETAIL)).toHaveLength(2)
    expect(slots.winner(DETAIL)?.component).toBe(writeGateAtZero)
    expect(priorityOf(slots.winner(DETAIL)!)).toBeLessThan(0)
  })

  it('keys keyed cells by key and list cells by id', () => {
    const slots = new FakeSlotRegistry()
    slots.declare('sidebar.right.pane.tab', 'keyed')
    slots.register({ name: 'sidebar.right.pane.tab', key: 'a' }, 'a')
    expect(() => slots.register({ name: 'sidebar.right.pane.tab', key: 'a' }, 'duplicate a'))
      .toThrow(/already has an entry for key "a"/u)
    expect(() => slots.register({ name: 'sidebar.right.pane.tab' }, 'missing key'))
      .toThrow(/requires options\.key/u)
    slots.register({ name: 'sidebar.right.pane.tab', key: 'b' }, 'b')
    expect(slots.entriesOfSlot('sidebar.right.pane.tab')).toHaveLength(2)

    slots.declare('ui.probe.list', 'list')
    slots.register({ name: 'ui.probe.list', id: 'x', order: 1 }, 'x')
    expect(() => slots.register({ name: 'ui.probe.list', id: 'x' }, 'duplicate x'))
      .toThrow(/already has an entry with id "x"/u)
    expect(() => slots.register({ name: 'ui.probe.list' }, 'missing id')).toThrow(/requires options\.id/u)
  })

  it('refuses to register into an undeclared slot', () => {
    const slots = new FakeSlotRegistry()
    expect(() => slots.register({ name: DETAIL }, platformComponent)).toThrow(/is not declared/u)
  })
})

describe('approval detail: load order must not decide who crashes', () => {
  it('order A — write-gate first: the platform can still register at priority 0', () => {
    const slots = new FakeSlotRegistry()
    const { ctx } = createFakeContext({ slots })

    // The write-gate bundle applies before the approval card declares the slot.
    apply(ctx)
    expect(slots.isDeclared(DETAIL)).toBe(false)

    // The platform's approval card declares it, then ui-chat registers its own detail.
    slots.declare(DETAIL, 'single')
    expect(() => slots.register({ name: DETAIL }, platformComponent)).not.toThrow()

    expect(slots.entries(DETAIL)).toHaveLength(2)
    // The lowest priority renders: ours shadows the platform's plain command line.
    expect(slots.winner(DETAIL)?.component).not.toBe(platformComponent)
    expect(priorityOf(slots.winner(DETAIL)!)).toBe(APPROVAL_DETAIL_PRIORITY)
  })

  it('order B — platform first: write-gate shadows at a different priority without throwing', () => {
    const slots = new FakeSlotRegistry()
    slots.declare(DETAIL, 'single')
    slots.register({ name: DETAIL }, platformComponent)
    const { ctx } = createFakeContext({ slots })

    // The declaration already exists, so the injection runs synchronously during apply.
    expect(() => apply(ctx)).not.toThrow()

    expect(slots.entries(DETAIL)).toHaveLength(2)
    expect(slots.winner(DETAIL)?.component).not.toBe(platformComponent)
    expect(priorityOf(slots.winner(DETAIL)!)).toBe(APPROVAL_DETAIL_PRIORITY)
  })

  it('declares the approval-detail priority negative (below the platform built-in 0)', () => {
    const slots = new FakeSlotRegistry()
    slots.declare(DETAIL, 'single')
    slots.register({ name: DETAIL }, platformComponent)
    const { ctx } = createFakeContext({ slots })
    apply(ctx)

    const owned = ownedEntries(slots)
    expect(owned).toHaveLength(1)
    expect(owned[0]!.options.priority).toBe(APPROVAL_DETAIL_PRIORITY)
    expect(owned[0]!.options.priority).toBeLessThan(0)
    expect(APPROVAL_DETAIL_PRIORITY).toBeLessThan(0)
    // The platform's entry keeps its own priority; the two never share a cell value.
    expect(priorityOf(slots.entries(DETAIL).find((entry) => entry.options.priority === undefined)!)).toBe(0)
  })
})

describe('lifecycle: repeated apply and dispose', () => {
  it('a repeated apply replaces its registration instead of colliding', () => {
    const slots = new FakeSlotRegistry()
    slots.declare(DETAIL, 'single')
    slots.register({ name: DETAIL }, platformComponent)
    const { ctx, dispose } = createFakeContext({ slots })

    apply(ctx)
    apply(ctx) // HMR / reload re-applies on the same fiber

    expect(ownedEntries(slots)).toHaveLength(1)
    expect(slots.entries(DETAIL)).toHaveLength(2)
    dispose()
    // Our entry is gone; the platform's own occupant is the only one left and renders again.
    expect(ownedEntries(slots)).toHaveLength(0)
    expect(slots.entries(DETAIL)).toHaveLength(1)
    expect(slots.winner(DETAIL)?.component).toBe(platformComponent)
  })

  it('dispose before the declaration cancels the wait (no orphan registration)', () => {
    const slots = new FakeSlotRegistry()
    const { ctx, dispose } = createFakeContext({ slots })

    apply(ctx)
    dispose()
    // The approval card arrives after the plugin unloaded: nothing may register.
    slots.declare(DETAIL, 'single')
    expect(slots.entries(DETAIL)).toHaveLength(0)
  })

  it('contributeSlot returns a working disposer while the fiber owns it too', () => {
    const slots = new FakeSlotRegistry()
    slots.declare(DETAIL, 'single')
    const { ctx, dispose } = createFakeContext({ slots })

    const release = contributeSlot(ctx, slots, { name: DETAIL, priority: APPROVAL_DETAIL_PRIORITY }, writeGateAtZero)
    expect(slots.entries(DETAIL)).toHaveLength(1)
    release()
    expect(slots.entries(DETAIL)).toHaveLength(0)
    expect(() => release()).not.toThrow() // idempotent
    dispose()
    expect(slots.entries(DETAIL)).toHaveLength(0)
  })
})

describe('the keyed seats carry the same lifecycle discipline', () => {
  it('one entry per plugin-owned cell across applies, all removed on dispose', () => {
    const slots = new FakeSlotRegistry()
    slots.declare('sidebar.right.pane.tab', 'keyed')
    slots.declare('sidebar.right.pane.tab.title', 'keyed')
    slots.declare('plugins.row.config', 'keyed')
    const tabs = fakeSidebarTabs()
    const { ctx, dispose } = createFakeContext({
      slots,
      sidebarRightTabs: tabs,
      configForms: fakeConfigForms(),
    })

    apply(ctx)
    // The tab type registry throws on a duplicate id: a repeated apply must have disposed
    // the previous type, otherwise this second call would throw before the slot entries.
    apply(ctx)

    expect(slots.entries('sidebar.right.pane.tab')).toHaveLength(1)
    expect(slots.entries('sidebar.right.pane.tab.title')).toHaveLength(1)
    expect(slots.entries('plugins.row.config')).toHaveLength(1)
    expect(tabs.ids()).toEqual(['write-gate-audit'])
    expect(slots.winner('sidebar.right.pane.tab')?.options.key).toBe('write-gate-audit')
    expect(slots.winner('sidebar.right.pane.tab.title')?.options.key).toBe('write-gate-audit')
    expect(slots.winner('plugins.row.config')?.options.key).toBe(`${PACKAGE_NAME}#write-gate`)
    // These cells are keyed by our own ids: the explicit non-shadowing `0` states that they
    // neither replace a platform occupant nor guess at one.
    for (const name of ['sidebar.right.pane.tab', 'sidebar.right.pane.tab.title', 'plugins.row.config']) {
      expect(slots.winner(name)!.options.priority).toBe(OWN_CELL_PRIORITY)
      expect(priorityOf(slots.winner(name)!)).toBe(0)
    }

    dispose()
    for (const name of ['sidebar.right.pane.tab', 'sidebar.right.pane.tab.title', 'plugins.row.config']) {
      expect(slots.entries(name), name).toHaveLength(0)
    }
    expect(tabs.ids()).toEqual([])
  })
})

describe('owner packages are declared before apply, and missing owners do not block it', () => {
  it('lists the declaring package of every slot this plugin fills in dsh.client.inject', () => {
    const manifest = JSON.parse(readFileSync(resolve(process.cwd(), 'package.json'), 'utf8')) as {
      dsh: { client: { inject: string[] } }
    }
    const inject = manifest.dsh.client.inject
    // `conversation.approval.detail` children: @deepseek-ai/dsh-client-ui-approval
    // `plugins.row.config`: @deepseek-ai/dsh-client-ui-plugin-manager
    // `sidebar.right.pane.tab(.title)`: @deepseek-ai/dsh-client-ui-sidebar-right
    for (const owner of [
      '@deepseek-ai/dsh-client-ui-approval',
      '@deepseek-ai/dsh-client-ui-plugin-manager',
      '@deepseek-ai/dsh-client-ui-sidebar-right',
    ]) {
      expect(inject, owner).toContain(owner)
    }
    // No duplicates and no invented packages.
    expect(new Set(inject).size).toBe(inject.length)
  })

  it('still activates and registers its surfaces when the approval owner is absent', () => {
    // A minimal composition without the approval card never declares the slot and never
    // appears in the boot graph: the plugin must stay active (loading a missing inject row
    // is silently skipped by the client module system) and its sidebar surface must work.
    const slots = new FakeSlotRegistry()
    slots.declare('sidebar.right.pane.tab', 'keyed')
    const { ctx, dispose } = createFakeContext({ slots, sidebarRightTabs: fakeSidebarTabs() })
    expect(() => apply(ctx)).not.toThrow()
    expect(slots.entries('sidebar.right.pane.tab')).toHaveLength(1)
    expect(slots.isDeclared(DETAIL)).toBe(false)
    expect(slots.entries(DETAIL)).toHaveLength(0)
    dispose()
    expect(slots.entries('sidebar.right.pane.tab')).toHaveLength(0)
  })
})

describe('two live loads: a refused duplicate degrades instead of crashing', () => {
  it('the second load logs the collision and leaves the first load rendering', () => {
    const slots = new FakeSlotRegistry()
    slots.declare(DETAIL, 'single')
    slots.register({ name: DETAIL }, platformComponent)
    const first = createFakeContext({ slots })
    const second = createFakeContext({ slots })
    apply(first.ctx)
    expect(ownedEntries(slots)).toHaveLength(1)

    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    try {
      // A second copy of the plugin applied before the first one unloaded: same cell, same
      // negative priority. The platform registry throws; the guard must log and skip.
      expect(() => apply(second.ctx)).not.toThrow()
      expect(errors).toHaveBeenCalledWith(
        expect.stringContaining('slot contribution refused for "conversation.approval.detail"'),
        expect.anything(),
      )
    } finally {
      errors.mockRestore()
    }
    // No duplicate: only the first load's entry shadows the platform's, which still renders.
    expect(ownedEntries(slots)).toHaveLength(1)
    expect(slots.entries(DETAIL)).toHaveLength(2)
    expect(slots.winner(DETAIL)?.options.priority).toBe(APPROVAL_DETAIL_PRIORITY)
    second.dispose()
    first.dispose()
    expect(slots.entries(DETAIL)).toHaveLength(1) // platform only
  })

  it('a duplicate keyed tab/config registration is refused and logged, not thrown', () => {
    const slots = new FakeSlotRegistry()
    slots.declare('plugins.row.config', 'keyed')
    const first = createFakeContext({ slots, configForms: fakeConfigForms() })
    const second = createFakeContext({ slots, configForms: fakeConfigForms() })
    apply(first.ctx)
    expect(slots.entries('plugins.row.config')).toHaveLength(1)

    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    try {
      expect(() => apply(second.ctx)).not.toThrow()
      expect(errors.mock.calls.some(([message]) => String(message).includes('plugins.row.config'))).toBe(true)
    } finally {
      errors.mockRestore()
    }
    expect(slots.entries('plugins.row.config')).toHaveLength(1)
    second.dispose()
    first.dispose()
    expect(slots.entries('plugins.row.config')).toHaveLength(0)
  })

  it('a collision during a LATE declaration is contained inside the declaration callback', () => {
    // The platform runs declaration callbacks inside `SlotRegistry.inject`, whose failure
    // path is `queueMicrotask(() => { throw failure })` — an uncaught exception that takes
    // down web boot and that no apply-level try/catch can see. Catching the collision inside
    // our callback (returning a no-op entry) is what keeps a second live load from crashing.
    const slots = new FakeSlotRegistry()
    const first = createFakeContext({ slots })
    const second = createFakeContext({ slots })
    apply(first.ctx)
    apply(second.ctx)
    expect(slots.isDeclared(DETAIL)).toBe(false)

    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    try {
      // Both waiters run on this declaration; the second one collides at priority -1.
      expect(() => slots.declare(DETAIL, 'single')).not.toThrow()
      expect(errors.mock.calls.some(([message]) => String(message).includes('slot contribution refused'))).toBe(true)
    } finally {
      errors.mockRestore()
    }
    expect(ownedEntries(slots)).toHaveLength(1)
    second.dispose()
    first.dispose()
    expect(slots.entries(DETAIL)).toHaveLength(0)
  })
})
