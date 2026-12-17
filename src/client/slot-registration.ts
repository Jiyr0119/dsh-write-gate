/**
 * The one place this plugin talks to the platform's client slot registry.
 *
 * Two platform rules drive everything here, and both are load-bearing:
 *
 * 1. **Priority decides shadowing, not registration order.** A `single`/`keyed`/`list`
 *    slot lets entries share one cell only at *different* priorities; a second
 *    registration in the same cell at the same priority (default `0`) throws. The
 *    lowest live priority renders. So a contribution that is meant to replace a
 *    built-in occupant MUST declare a priority *below* it — with the same `0` the
 *    winner would be whoever loaded first, and the loser crashes the boot.
 * 2. **A registration is only ours until something disposes it.** `slots.inject`
 *    returns the disposer for both the declaration wait and the live entry; it must
 *    be owned by the plugin's fiber through `ctx.effect`, or a reload leaves a stale
 *    entry behind that the next `apply` collides with.
 *
 * `contributeSlot` wraps both rules in one call: it drops any contribution of the
 * same cell left by a previous `apply` on the same context, installs the new one, and
 * ties its disposer to the caller's `ctx.effect`.
 *
 * @module @jiyr0119/dsh-write-gate/client/slot-registration
 */
import type { ReactNode } from 'react'

/**
 * Priority of this plugin's `conversation.approval.detail` contribution.
 *
 * MUST stay below the platform's built-in registration (`@deepseek-ai/dsh-client-ui-chat`
 * registers `ApprovalCommand` at the default priority `0`): the slot is `single`, so a
 * same-priority second registration throws and crashes web boot whenever this plugin
 * happens to load first, while a *lower* priority shadows it in every load order (the
 * lowest priority renders, and different priorities coexist). Negative on purpose — `0`
 * is the platform's seat, not a neutral value.
 */
export const APPROVAL_DETAIL_PRIORITY = -1

/**
 * Priority of a contribution whose cell is this plugin's own (`keyed` slots keyed by our tab
 * id or row id, `plugins.row.config` keyed by `<package name>#<row id>`).
 *
 * Spelled out rather than left to the default: the platform's own occupants sit at `0`, so
 * an explicit `0` states that this entry neither shadows anything nor is sandwiched between
 * platform priorities. It is *not* negative — `-1` is reserved for replacing a shipped
 * occupant (see {@link APPROVAL_DETAIL_PRIORITY}).
 */
export const OWN_CELL_PRIORITY = 0

/** One registration's options, matching the platform's `SlotsService.register` shape. */
export interface SlotRegisterOptions {
  /** Target slot key. */
  name: string
  /** List-slot cell id (list slots only). */
  id?: string
  /** Keyed-slot cell key (keyed slots only; also carried harmlessly on single slots). */
  key?: string
  /** List display order. */
  order?: number
  /** List label: display text where the owner projects one. */
  label?: string | (() => string)
  /** Dictionary namespace, which puts the platform's `t` seat on the component. */
  locale?: string
  /**
   * Shadowing rank: ascending, default `0`, lowest renders. A second registration in
   * the same cell at the same priority throws; another priority shadows instead.
   */
  priority?: number
}

/** The slice of the platform `slots` service this plugin uses. */
export interface SlotsLike {
  /** Wait for a slot declaration, then install (and return the disposer of) its effect. */
  inject(name: string, callback: () => (() => void) | Iterable<() => void>): () => void
  /** Register a component into a declared slot; returns the entry's disposer. */
  register(options: SlotRegisterOptions, component: (props: never) => ReactNode): () => void
}

/** The slice of a Cordis context the helper needs (the plugin's own fiber). */
export interface SlotOwnerContext {
  /** Install an effect on the caller's fiber; the callback returns its disposer. */
  effect(fn: () => () => void): void
}

/**
 * Live contributions by owner context and cell.
 *
 * One entry per `(slot name, key/id)` cell, so a repeated `apply` on the same client
 * context disposes the previous registration *before* installing the next one — two
 * same-priority registrations in one cell are impossible even without a reload in
 * between (which is exactly what would throw).
 */
const liveContributions = new WeakMap<object, Map<string, () => void>>()

/** Identity of the cell one registration occupies (single slots occupy the unnamed one). */
function cellOf(options: SlotRegisterOptions): string {
  return `${options.name}\u0000${options.key ?? options.id ?? ''}`
}

/** No-op disposer, for a contribution that was refused. */
const NOOP = (): void => undefined

/**
 * Report a refused contribution instead of letting it escape.
 *
 * A same-cell/same-priority collision is thrown by the platform registry. Uncaught, it
 * either aborts the rest of `apply()` (sync path) or becomes an uncaught microtask during a
 * late declaration (`SlotRegistry.inject` rethrows declaration callback failures with
 * `queueMicrotask`) — the latter is exactly what crashed web boot. Skipping with a loud log
 * keeps every other surface alive and names the slot that lost.
 * @param subject - slot/registration name for the log line.
 * @param error - the platform's collision error.
 */
function reportRefused(subject: string, error: unknown): void {
  console.error(
    `[dsh-write-gate] slot contribution refused for "${subject}" (an occupant already holds this cell at this priority):`,
    error,
  )
}

/**
 * Own a contribution: dispose the previous one for the same ledger key made on this context,
 * install the new one, tie its disposer to the fiber, and never throw on a refused install.
 * @param ctx - the plugin's context.
 * @param ledgerKey - dedupe key inside this context (slot cell, or a caller-chosen identity).
 * @param subject - log subject.
 * @param install - performs the registration and returns its disposer.
 * @returns idempotent disposer (a no-op when the install was refused).
 */
function own(ctx: SlotOwnerContext, ledgerKey: string, subject: string, install: () => () => void): () => void {
  let ledger = liveContributions.get(ctx)
  if (ledger === undefined) {
    ledger = new Map()
    liveContributions.set(ctx, ledger)
  }
  const previous = ledger.get(ledgerKey)
  if (previous !== undefined) {
    ledger.delete(ledgerKey)
    try {
      previous()
    } catch {
      // Already reclaimed by its own fiber's unload cascade.
    }
  }
  let off: () => void
  try {
    off = install()
  } catch (error) {
    reportRefused(subject, error)
    return NOOP
  }
  ledger.set(ledgerKey, off)
  let released = false
  const release = (): void => {
    if (released) return
    released = true
    if (ledger.get(ledgerKey) === off) ledger.delete(ledgerKey)
    off()
  }
  ctx.effect(() => release)
  return release
}

/**
 * Contribute one component to one slot cell, with lifecycle and reload safety.
 *
 * Disposes any previous contribution of the same cell made through this helper on the
 * same context first, so the platform may load in any order and a repeated `apply`
 * cannot register twice at one priority. The entry's disposer is owned by `ctx.effect`
 * (fiber unload removes it) and also returned, for callers whose own scope ends earlier
 * — `configForms.whileServed` requires the registration's disposer.
 *
 * @param ctx - the plugin's context; owns the registration's lifetime.
 * @param slots - the platform `slots` service.
 * @param options - target slot and registration options (priority included).
 * @param component - the slot component.
 * @returns idempotent disposer removing the entry and its declaration wait.
 */
export function contributeSlot(
  ctx: SlotOwnerContext,
  slots: SlotsLike,
  options: SlotRegisterOptions,
  component: (props: never) => ReactNode,
): () => void {
  return own(ctx, `slot:${cellOf(options)}`, options.name, () => slots.inject(options.name, () => {
    try {
      return slots.register(options, component)
    } catch (error) {
      // Collision inside the declaration callback: catching it here is what keeps the
      // platform's `queueMicrotask` rethrow from taking down the whole web boot.
      reportRefused(options.name, error)
      return NOOP
    }
  }))
}

/**
 * Register a non-slot contribution exactly once per context (e.g. the right-sidebar tab
 * type, whose registry throws on a duplicate id).
 *
 * The tab type registry is not the slot registry, but it fails the same way on a repeated
 * apply: a second `register` throws before any slot contribution runs. Owning it here makes
 * a reload dispose the old type first and install the new one, so the slot body/title
 * contributions after it are never skipped.
 * @param ctx - the plugin's context.
 * @param key - stable identity of this contribution inside the context.
 * @param register - performs the registration and returns its disposer.
 * @returns idempotent disposer (a no-op when the install was refused).
 */
export function contributeOnce(ctx: SlotOwnerContext, key: string, register: () => () => void): () => void {
  return own(ctx, `once:${key}`, key, register)
}
