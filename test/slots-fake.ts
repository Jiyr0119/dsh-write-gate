/**
 * A faithful stand-in for the platform's client slot registry.
 *
 * The real implementation is `SlotCore.register` / `SlotRegistry.inject` in
 * `@deepseek-ai/dsh-client-ui-slots` (and its Cordis `slots` service). The two rules the
 * write-gate boot crash turned on are reproduced exactly:
 *
 * - collision is per **cell at one priority**: `single` = the whole slot, `keyed` = one
 *   `key`, `list` = one `id`. A second registration in the same cell at the same priority
 *   (default `0`) throws with the platform's own message; a *different* priority shadows
 *   instead of colliding;
 * - the lowest live priority renders (`entriesOfSlot` picks the first entry per cell of the
 *   priority-ascending, registration-stable ledger).
 *
 * `inject` follows the declaration-wait contract too: a callback runs as soon as the slot
 * is declared (and again after a redeclaration), and the returned disposer cancels both the
 * wait and the live contribution. One deliberate difference: declaration callbacks run
 * synchronously and their errors surface to the caller, where the platform rethrows them on
 * a microtask. That makes a regression fail the test instead of escaping as an uncaught
 * exception — strictly more sensitive, not more permissive.
 *
 * @module test/slots-fake
 */

/** Slot cardinality, as the platform models it. */
export type SlotKind = 'single' | 'keyed' | 'list' | 'chain'

/** One registration's options (the platform's `BaseOptions`, loosely typed). */
export interface FakeRegisterOptions {
  name: string
  id?: string
  key?: string
  order?: number
  label?: string | (() => string)
  locale?: string
  priority?: number
  select?: unknown
}

/** One ledger entry. */
export interface FakeEntry {
  options: FakeRegisterOptions
  component: unknown
}

/** Per-slot ledger record. */
interface SlotRecord {
  spec: { kind: SlotKind } | undefined
  epoch: number
  entries: FakeEntry[]
  declarationListeners: Set<() => void>
}

/** One slot injection's teardown (its wait and its live entry). */
type Disposer = () => void

/** Effective priority of an entry (`priority ?? 0`, as the platform computes it). */
export function priorityOf(entry: FakeEntry): number {
  return entry.options.priority ?? 0
}

/** The registry double. */
export class FakeSlotRegistry {
  private readonly records = new Map<string, SlotRecord>()

  /** Declare a slot (the platform's `children` declaration / `registerFactory`). */
  declare(name: string, kind: SlotKind): void {
    const record = this.record(name)
    record.spec = { kind }
    record.epoch += 1
    // The platform notifies declaration subscribers synchronously, in subscription order.
    for (const listener of [...record.declarationListeners]) listener()
  }

  /** Whether a slot has been declared. */
  isDeclared(name: string): boolean {
    return this.record(name).spec !== undefined
  }

  /** The platform's `register`: validate the kind, reject cell+priority collisions, sort. */
  register(options: FakeRegisterOptions, component: unknown): Disposer {
    const record = this.record(options.name)
    const spec = record.spec
    if (spec === undefined) {
      throw new Error(`slot "${options.name}" is not declared (a parent entry's children table must declare it)`)
    }
    const priority = options.priority ?? 0
    const hint = `at priority ${String(priority)} — register at a different priority to shadow it (lowest renders)`
    switch (spec.kind) {
      case 'single': {
        if (record.entries.some((entry) => priorityOf(entry) === priority)) {
          throw new Error(`single slot "${options.name}" already has a registration ${hint}`)
        }
        break
      }
      case 'keyed': {
        if (options.key === undefined) throw new Error(`keyed slot "${options.name}" requires options.key`)
        if (record.entries.some((entry) => entry.options.key === options.key && priorityOf(entry) === priority)) {
          throw new Error(`keyed slot "${options.name}" already has an entry for key "${options.key}" ${hint}`)
        }
        break
      }
      case 'list': {
        if (options.id === undefined) throw new Error(`list slot "${options.name}" requires options.id`)
        if (record.entries.some((entry) => entry.options.id === options.id && priorityOf(entry) === priority)) {
          throw new Error(`list slot "${options.name}" already has an entry with id "${options.id}" ${hint}`)
        }
        break
      }
      case 'chain':
        break
    }
    const entry: FakeEntry = { options, component }
    record.entries = [...record.entries, entry]
    // Stable sort: priority ascending keeps registration order inside one priority
    // (list refines equal priorities by `order`, like the platform).
    record.entries.sort(spec.kind === 'list'
      ? (a, b) => (priorityOf(a) - priorityOf(b)) || ((a.options.order ?? 0) - (b.options.order ?? 0))
      : (a, b) => priorityOf(a) - priorityOf(b))
    let disposed = false
    return () => {
      if (disposed) return
      disposed = true
      record.entries = record.entries.filter((candidate) => candidate !== entry)
    }
  }

  /** The platform's `inject`: run the callback per declaration lifetime. */
  inject(name: string, callback: () => Disposer): Disposer {
    const record = this.record(name)
    let active: Disposer | undefined
    let activeEpoch: number | undefined
    let stopped = false
    const reconcile = (): void => {
      if (stopped) return
      if (active !== undefined && activeEpoch === record.epoch) return
      const previous = active
      active = undefined
      activeEpoch = undefined
      previous?.()
      if (record.spec === undefined) return
      const off = callback()
      active = off
      activeEpoch = record.epoch
    }
    record.declarationListeners.add(reconcile)
    try {
      reconcile()
    } catch (error) {
      record.declarationListeners.delete(reconcile)
      throw error
    }
    return () => {
      if (stopped) return
      stopped = true
      record.declarationListeners.delete(reconcile)
      const off = active
      active = undefined
      activeEpoch = undefined
      off?.()
    }
  }

  /** The raw ledger for one slot, priority ascending (the platform's `entries`). */
  entries(name: string): readonly FakeEntry[] {
    return this.record(name).entries
  }

  /**
   * The rendered projection of one slot: the lowest live entry per cell (the platform's
   * `entriesOfSlot`). `key` picks one keyed cell.
   */
  entriesOfSlot(name: string, key?: string): readonly FakeEntry[] {
    const record = this.record(name)
    const kind = record.spec?.kind
    if (kind === 'chain') return record.entries
    const seen = new Set<string | undefined>()
    const heads: FakeEntry[] = []
    for (const entry of record.entries) {
      const cell = kind === 'keyed' ? entry.options.key : kind === 'list' ? entry.options.id : undefined
      if (key !== undefined && cell !== key) continue
      if (seen.has(cell)) continue
      seen.add(cell)
      heads.push(entry)
    }
    return heads
  }

  /** The rendered winner of one slot (or one keyed cell). */
  winner(name: string, key?: string): FakeEntry | undefined {
    return this.entriesOfSlot(name, key)[0]
  }

  private record(name: string): SlotRecord {
    const existing = this.records.get(name)
    if (existing !== undefined) return existing
    const created: SlotRecord = { spec: undefined, epoch: 0, entries: [], declarationListeners: new Set() }
    this.records.set(name, created)
    return created
  }
}

/** The Cordis context surface `apply()` uses. */
export interface FakeContextLike {
  get(name: string): unknown
  effect(fn: () => () => void): void
  inject(dependencies: string[], callback: (scope: Record<string, unknown>) => unknown): unknown
}

/** A fake context plus the disposer that simulates plugin unload. */
export interface FakeContext {
  ctx: FakeContextLike
  /** Run every effect's disposer, newest first (the platform's unload cascade). */
  dispose(): void
}

/**
 * A Cordis-style context over a service table.
 * @param services - the available services, keyed by their Cordis name.
 * @returns the context and its unload disposer.
 */
export function createFakeContext(services: Record<string, unknown>): FakeContext {
  const disposers: Array<() => void> = []
  let disposed = false
  const ctx: FakeContextLike = {
    get: (name) => services[name],
    effect(fn) {
      const off = fn()
      if (typeof off === 'function') disposers.push(off)
    },
    inject(dependencies, callback) {
      // Cordis resolves an injection only once every listed service exists.
      if (dependencies.some((dependency) => services[dependency] === undefined)) return undefined
      const scope: Record<string, unknown> = {}
      for (const dependency of dependencies) scope[dependency] = services[dependency]
      scope.effect = ctx.effect
      return callback(scope)
    },
  }
  return {
    ctx,
    dispose() {
      if (disposed) return
      disposed = true
      for (const off of disposers.reverse()) off()
    },
  }
}

/**
 * A `sidebarRightTabs` stand-in that keeps the real service's fail-loud duplicate-id rule
 * (`sidebarRight: tab type id "…" is already registered`). A repeated apply must dispose the
 * previous type before registering, or this throws and skips the tab slot contributions.
 */
export function fakeSidebarTabs(): { register(definition: unknown): Disposer; ids(): string[] } {
  const live = new Map<string, unknown>()
  return {
    register(definition) {
      const id = (definition as { id?: unknown }).id
      if (typeof id !== 'string') throw new Error('sidebarRight: tab definition needs a string id')
      if (live.has(id)) throw new Error(`sidebarRight: tab type id "${id}" is already registered`)
      live.set(id, definition)
      return () => {
        live.delete(id)
      }
    },
    ids: () => [...live.keys()],
  }
}

/** A `configForms` stand-in whose `whileServed` mirrors the real service's contract. */
export function fakeConfigForms() {
  return {
    get: () => ({
      getSnapshot: () => ({
        status: 'ready',
        value: { enabled: false, rememberApprovals: false, previewChars: 400, detailChars: 4000 },
        writable: true,
        revision: 1,
      }),
      subscribe: () => () => undefined,
      set: async () => true,
    }),
    whileServed: (
      namespaces: readonly string[],
      register: (served: ReadonlySet<string>) => () => void,
    ): (() => void) => {
      const off = register(new Set(namespaces))
      return () => off()
    },
  }
}
