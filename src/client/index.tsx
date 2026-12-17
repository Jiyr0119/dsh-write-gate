/**
 * dsh-write-gate — browser half.
 *
 * Registers the audit tab in the right sidebar and the diff detail inside the platform's
 * approval card, then mounts the `writeGate` Remote its components read from.
 *
 * Everything here is defensive: a deployment without the right sidebar, the approval card,
 * the locale service, or the Remote surface must leave the Host gate fully working.
 *
 * Every slot contribution goes through {@link contributeSlot}: priority decides shadowing
 * (see {@link APPROVAL_DETAIL_PRIORITY}), registration order must never decide who crashes,
 * and the entry's disposer belongs to this plugin's fiber.
 *
 * @module @jiyr0119/dsh-write-gate/client
 */
import { Component, type ReactNode } from 'react'
import { ApprovalDetail } from './approval-detail'
import { ConfigPanel } from './config-panel'
import { DICTS, LOCALE_IDS } from './locales'
import { Panel } from './panel'
import { GATE_CONTRIBUTION, setGateFace, type RemoteLike } from './remote'
import {
  APPROVAL_DETAIL_PRIORITY,
  OWN_CELL_PRIORITY,
  contributeOnce,
  contributeSlot,
  type SlotsLike,
} from './slot-registration'
import { injectStyles } from './ui'
import { PACKAGE_NAME } from '../shared'

/** Locale namespace: unique per plugin, never a built-in id. */
const NS = 'dsh-write-gate'

/** Tab identity, stable across renders. */
const TAB_ID = 'write-gate-audit'

/** Tab kind the sidebar opens; also the Host row id the settings namespace is keyed by. */
const TAB_KIND = 'write-gate'

/** Host plugin row id (`cordis.patch.yml`), which doubles as the settings namespace. */
const ROW_ID = 'write-gate'

interface LocaleLike {
  register(ns: string, locale: string, dict: Record<string, string>): () => void
  bind(ns: string): (key: string) => string
}

/** The slice of `configForms` this page uses. */
interface ConfigFormsLike {
  get(namespace: string): {
    getSnapshot(): { status: 'loading' | 'ready' | 'unavailable'; value: unknown; writable: boolean; revision: number | undefined }
    subscribe(listener: () => void): () => void
    set(field: string, value: unknown): Promise<boolean>
  }
  whileServed(namespaces: readonly string[], register: (served: ReadonlySet<string>) => () => void): () => void
}

interface TabDefinition {
  id: string
  kind: string
  priority: 'extension'
  keepMounted: boolean
  title: () => string
  guide: Array<{ id: string; order: number; title: () => string; description: () => string }>
}

interface SidebarRightTabsLike {
  register(definition: TabDefinition): () => void
}

interface CtxLike {
  get(name: string): unknown
  effect(fn: () => () => void): void
  inject(dependencies: string[], callback: (scope: unknown) => unknown): unknown
}

/** Locate the current session id from the client session registries. */
interface CurrentSessionLike {
  getSnapshot?(): { key?: string }
}

/** Services this plugin needs before `apply()` runs. */
export const inject = ['slots', 'locale']

let tr = (key: string): string => DICTS.en[key] ?? key

let currentSession: CurrentSessionLike | null = null

/** Render-error boundary: one broken surface must not unmount the DSH shell. */
class SafeBoundary extends Component<{ children?: ReactNode }, { failed: boolean }> {
  state = { failed: false }

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true }
  }

  componentDidCatch(error: unknown): void {
    console.error(`[${NS}] render error caught:`, error)
  }

  render(): ReactNode {
    return this.state.failed ? null : this.props.children
  }
}

/** Chip title for the tab strip. */
function TabTitle(props: { useTabInfo?: () => { tab: { title: string } } }): ReactNode {
  const title = props.useTabInfo?.().tab.title ?? tr('tab.title')
  return <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>{title}</span>
}

/** Tab body: the audit list for the session in view. */
function TabBody(props: { sessionId?: string }): ReactNode {
  const sessionId = props.sessionId ?? currentSession?.getSnapshot?.()?.key
  return <SafeBoundary><Panel sessionId={sessionId} t={tr} /></SafeBoundary>
}

/**
 * Mount the plugin into a client context.
 * @param ctx - plugin context from the loader.
 */
export function apply(ctx: CtxLike): void {
  try {
    applyImpl(ctx)
  } catch (error) {
    console.error(`[${NS}] apply failed (plugin degraded, DSH unaffected):`, error)
  }
}

/** Register the dictionaries and bind the translator. */
function registerLocale(ctx: CtxLike, locale: LocaleLike): void {
  try {
    ctx.effect(() => {
      const disposers = LOCALE_IDS.map((id) => locale.register(NS, id, DICTS[id]))
      return () => {
        for (const dispose of disposers) {
          try {
            dispose()
          } catch {
            // Owned by the locale service.
          }
        }
      }
    })
    const bound = locale.bind(NS)
    tr = (key: string): string => {
      const value = bound(key)
      return value === key ? (DICTS.en[key] ?? DICTS.zh[key] ?? key) : value
    }
  } catch (error) {
    console.warn(`[${NS}] locale init failed, falling back to en:`, String(error))
  }
}

/** Register the Remote namespace and adopt its face. */
function registerRemote(ctx: CtxLike): void {
  try {
    ctx.inject(['remote'], (scope) => {
      const scoped = scope as unknown as { remote?: RemoteLike; effect(fn: () => () => void): void }
      const remote = scoped.remote
      if (remote === undefined || typeof remote.$mount !== 'function') return
      let disposed = false
      let release: (() => Promise<void>) | null = null
      void remote.$mount(GATE_CONTRIBUTION).then((dispose) => {
        if (disposed) {
          void dispose()
          return
        }
        release = dispose
      }).catch((error: unknown) => {
        console.warn(`[${NS}] remote mount failed`, String((error as Error)?.message ?? error))
      })
      scoped.effect(() => () => {
        disposed = true
        const dispose = release
        release = null
        if (dispose !== null) void dispose()
      })
    })
    ctx.inject(['remote', 'remote.writeGate'], (scope) => {
      const scoped = scope as unknown as { remote?: RemoteLike; effect(fn: () => () => void): void }
      const face = scoped.remote?.writeGate
      if (face === undefined) return
      setGateFace(face)
      scoped.effect(() => () => setGateFace(null))
    })
  } catch {
    // No Remote surface: the components report `noRemote` instead of throwing.
  }
}

function applyImpl(ctx: CtxLike): void {
  // One stylesheet per page, before any surface can render unstyled.
  injectStyles()

  const slots = ctx.get('slots') as SlotsLike | undefined
  if (slots === undefined) return

  const locale = ctx.get('locale') as LocaleLike | undefined
  if (locale !== undefined) registerLocale(ctx, locale)

  try {
    ctx.inject(['uiSession'], (scope) => {
      const uiSession = (scope as unknown as { uiSession?: { adapter?: { current?: CurrentSessionLike } } }).uiSession
      const current = uiSession?.adapter?.current
      if (current === undefined) return
      currentSession = current
      return () => {
        if (currentSession === current) currentSession = null
      }
    })
  } catch {
    // No session registry: the tab falls back to the body prop.
  }

  // Native right-sidebar tab.
  try {
    ctx.inject(['sidebarRightTabs'], (scope) => {
      const tabs = (scope as unknown as { sidebarRightTabs?: SidebarRightTabsLike }).sidebarRightTabs
      if (tabs === undefined) return
      // The tab type registry throws on a duplicate id, so a repeated apply must dispose the
      // old type before registering the new one — otherwise the throw would skip both slot
      // contributions below and leave the tab body/title stale.
      contributeOnce(ctx, `sidebarRightTabs:${TAB_ID}`, () => tabs.register({
        id: TAB_ID,
        kind: TAB_KIND,
        priority: 'extension',
        keepMounted: true,
        title: () => tr('tab.title'),
        guide: [{ id: 'write-gate', order: 40, title: () => tr('guide.title'), description: () => tr('guide.description') }],
      }))
      // Both seats are `keyed` and dispatched by our own tab id, so the platform never
      // occupies these cells: the cell is ours, hence the explicit (non-shadowing) `0`;
      // the risk is a stale entry after a reload, which `contributeSlot` removes first.
      contributeSlot(ctx, slots,
        { name: 'sidebar.right.pane.tab', key: TAB_ID, priority: OWN_CELL_PRIORITY },
        (props: never) => <SafeBoundary><TabBody {...(props as unknown as { sessionId?: string })} /></SafeBoundary>,
      )
      contributeSlot(ctx, slots,
        { name: 'sidebar.right.pane.tab.title', key: TAB_ID, priority: OWN_CELL_PRIORITY },
        (props: never) => <SafeBoundary><TabTitle {...(props as unknown as { useTabInfo?: () => { tab: { title: string } } })} /></SafeBoundary>,
      )
    })
  } catch (error) {
    // Older composition without the right sidebar: degrade, but never silently.
    console.error(`[${NS}] right-sidebar tab unavailable (the audit surface is hidden):`, error)
  }

  // Row configuration page: the only in-product way to flip `enabled`. Registered through
  // `configForms.whileServed`, so a composition without the settings service shows nothing.
  try {
    ctx.inject(['configForms'], (scope) => {
      const scoped = scope as unknown as { configForms?: ConfigFormsLike; effect(fn: () => () => void): void }
      const forms = scoped.configForms
      if (forms === undefined || typeof forms.whileServed !== 'function') return
      const form = forms.get(ROW_ID)
      // `plugins.row.config` is `keyed` by `<package name>#<row id>`: our own cell, hence the
      // explicit non-shadowing `0`. `whileServed` needs the returned disposer to withdraw the
      // page when the Host stops serving the row, and `contributeSlot` returns it.
      const off = forms.whileServed([ROW_ID], () => contributeSlot(ctx, slots,
        { name: 'plugins.row.config', key: `${PACKAGE_NAME}#${ROW_ID}`, locale: NS, priority: OWN_CELL_PRIORITY },
        // `form` MUST come after the owner props spread: the slot owner passes its own
        // `form` (a `ConfigPageForm`) and spreading it last would replace our
        // `configForms` face → `getSnapshot is not a function`. `view` is genuinely the
        // owner's (page vs summary), so it stays part of the spread.
        (props: never) => <SafeBoundary><ConfigPanel t={tr} {...(props as unknown as { view?: 'page' | 'summary' })} form={form} /></SafeBoundary>,
      ))
      scoped.effect(() => off)
    })
  } catch (error) {
    // No settings service in this composition: the profile patch remains the only switch.
    console.error(`[${NS}] row configuration page unavailable (edit the profile patch instead):`, error)
  }

  // Diff detail inside the platform approval card. `single` slot shadowed at a negative
  // priority: the platform registers its own occupant at 0, and the lowest priority wins,
  // so this is the only value that works in every bundle order (see the constant's doc).
  try {
    contributeSlot(ctx, slots,
      // No `key`: a `single` slot ignores it, and carrying one here reads as if the cell
      // were keyed/shadowable by key. The priority is what shadows the platform's occupant.
      { name: 'conversation.approval.detail', priority: APPROVAL_DETAIL_PRIORITY },
      (props: never) => <SafeBoundary><ApprovalDetail {...(props as unknown as { callId?: string })} t={tr} /></SafeBoundary>,
    )
  } catch (error) {
    // No approval card in this composition.
    console.error(`[${NS}] approval-card detail unavailable (the card keeps its plain text):`, error)
  }

  registerRemote(ctx)
}
