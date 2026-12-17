/**
 * The session ledger: what the gate asked, how it was decided, and which grants the
 * session has already earned.
 *
 * Two consumers share one correlation table: the gate itself (to stop asking for a
 * `(tool, path)` the user already approved) and the audit surface (to show what happened).
 * The correlation is two-step, mirroring the platform's audit pair — the call id
 * identifies the ask we returned, the approval id identifies the outcome — and only
 * `allowed-once` becomes a grant.
 *
 * Pure state machine over `session/event` payloads, so it is unit tested without Cordis.
 *
 * @module @jiyr0119/dsh-write-gate/host/ledger
 */
import { AUDIT_ENTRY_CAP } from '../shared'
import type { AuditEntry, AuditOutcome, DegradedReason, PreviewDetail } from '../shared'

/**
 * Human-readable trail reason for a call the gate acted on without asking.
 * @param reason - why no prompt was possible.
 */
export function degradedReasonText(reason: DegradedReason): string {
  switch (reason) {
    case 'no-approval-seat':
      return 'allowed without a prompt: no approval service is mounted in this profile'
    case 'no-agent':
      return 'allowed without a prompt: the call has no agent/session to ask through'
    case 'policy-never':
      return 'allowed without a prompt: this session’s approval policy is "never"'
    case 'policy-error':
      return 'refused: the approval policy could not be read'
  }
}

/** The slice of a session log event this module folds. */
export interface AuditEvent {
  /** Event type, for example `approval/asked`. */
  readonly type: string
  /** Event payload. */
  readonly data?: unknown
}

/** One ask awaiting its audit pair. */
interface PendingAsk {
  /** Session the ask belongs to. */
  readonly session: object
  /** Session id used by the audit index, when the session exposes one. */
  readonly sessionId: string | undefined
  /** Grant key this ask would remember. */
  readonly key: string
  /** Audit entry to settle, when the call is being audited. */
  readonly entry: AuditEntry | undefined
}

/** What a caller knows about the call it is gating. */
export interface CallMeta {
  /** Tool name. */
  readonly tool: string
  /** Target path, when the tool has exactly one. */
  readonly path?: string
  /** Files the call touches when it names several (`apply_patch`). */
  readonly files?: readonly string[]
  /** Grant key, or `null` when this call can never be remembered. */
  readonly key: string | null
}

/** Bounds: a long session must not grow these maps without limit. */
const MAX_PENDING = 256

/** Session objects kept for grant lookups by id; the WeakMap would not be enumerable. */
const MAX_SESSIONS = 64

/**
 * Global cap on captured previews, across every session.
 *
 * One shared cache rather than one map per session: a profile can keep many sessions alive,
 * and `64 sessions × 200 previews` made the worst-case resident preview set 12,800 items
 * (hundreds of MiB at the maximum budgets). The per-session audit trail stays at
 * {@link AUDIT_ENTRY_CAP}; the diffs behind it are a shared, evictable cache.
 */
export const PREVIEW_CACHE_ENTRY_CAP = 512

/**
 * Global cap on the estimated resident size of captured previews.
 *
 * The estimate counts UTF-16 code units (two bytes each), which is close for the mostly
 * ASCII diff text and an upper bound for UTF-8 on disk. A soft bound is enough: previews are
 * individually small (the Host caps one at `detailChars`), and the point is to keep the
 * whole cache from growing without limit.
 */
export const PREVIEW_CACHE_BYTE_CAP = 8 * 1024 * 1024

/** One captured preview in the shared LRU cache. */
interface CachedPreview {
  /** Session that owns the preview; `undefined` when the session exposed no id. */
  readonly sessionId: string | undefined
  /** Structured (or flat) preview shown by the approval card and the audit tab. */
  readonly detail: PreviewDetail
  /** Approximate resident size in bytes, for {@link PREVIEW_CACHE_BYTE_CAP}. */
  readonly weight: number
}

/**
 * Estimated resident size of one captured preview.
 * @param detail - preview as it is stored.
 * @returns serialized size in bytes (UTF-16 code units, two bytes each).
 */
export function previewWeight(detail: PreviewDetail): number {
  try {
    return JSON.stringify(detail).length * 2
  } catch {
    // A preview is always plain data; should a hostile value slip through, charge it the
    // minimum rather than let an unserializable object sit outside the budget.
    return 0
  }
}

/** One remembered grant as the settings surface reports it. */
export interface GrantReport {
  /** Tool the grant covers (`write` / `edit`). */
  readonly tool: string
  /** Path the grant covers, exactly as the tool supplied it. */
  readonly path: string
}

/** Split a grant key back into its tool and path. */
function splitKey(key: string): GrantReport | undefined {
  const at = key.indexOf('\u0000')
  if (at <= 0) return undefined
  return { tool: key.slice(0, at), path: key.slice(at + 1) }
}

/** Read a string field from an unknown payload. */
function text(data: unknown, key: string): string | undefined {
  if (data === null || typeof data !== 'object') return undefined
  const value = (data as Record<string, unknown>)[key]
  return typeof value === 'string' && value !== '' ? value : undefined
}

/** The id a session exposes, when it exposes one. */
function idOf(session: object): string | undefined {
  const id = (session as { readonly id?: unknown }).id
  return typeof id === 'string' && id !== '' ? id : undefined
}

/** Memory of asks, outcomes and grants. */
export class SessionLedger {
  /** Our asks, keyed by the call id the audit event carries. */
  private readonly byCall = new Map<string, PendingAsk>()
  /** Our asks, keyed by the approval request id once `approval/asked` arrives. */
  private readonly byRequest = new Map<string, PendingAsk>()
  /** Grants per session; the `WeakMap` lets a finished session be collected. */
  private readonly granted = new WeakMap<object, Set<string>>()
  /** The same grants keyed by session id, so the settings surface can list and revoke them. */
  private readonly grantedById = new Map<string, Set<string>>()
  /** Session objects by id, so a revoke can also clear the gate's own view. */
  private readonly sessionsById = new Map<string, object>()
  /** Audit trail per session id, oldest first. */
  private readonly audit = new Map<string, AuditEntry[]>()
  /**
   * Captured previews, keyed by call id and ordered least-recently-used first.
   *
   * Global rather than per-session on purpose: the cache is bounded by
   * {@link PREVIEW_CACHE_ENTRY_CAP} and {@link PREVIEW_CACHE_BYTE_CAP}, and reading or
   * rewriting a preview moves it to the recent end. A preview is dropped when its audit row
   * leaves the trail, when its session is disposed, or when the cache needs room.
   */
  private readonly details = new Map<string, CachedPreview>()
  /** Running sum of {@link CachedPreview.weight}, so the byte budget is O(1) to check. */
  private detailBytes = 0

  /**
   * Park the ask about to be returned so its outcome can be attributed to this key.
   * @param callId - tool call id the audit pair will carry.
   * @param session - session the call belongs to.
   * @param meta - tool, path and grant key.
   */
  noteAsk(callId: string | undefined, session: object, meta: CallMeta): void {
    if (callId === undefined) return
    const entry = this.append(session, meta.tool, meta.path, 'asked', callId, meta.files)
    if (this.byCall.size >= MAX_PENDING) this.byCall.delete(this.byCall.keys().next().value as string)
    this.byCall.set(callId, { session, sessionId: idOf(session), key: meta.key ?? '', entry })
  }

  /**
   * Record a call that was answered from a session grant instead of a prompt.
   * @param session - session the call belongs to.
   * @param meta - tool and path.
   */
  noteRemembered(session: object, meta: CallMeta): void {
    this.append(session, meta.tool, meta.path, 'remembered', undefined, meta.files)
  }

  /**
   * Record a gated write the gate let through because no prompt could reach the user.
   *
   * Structural absence of the approval seat must stay visible: without this row the trail
   * looks identical to "the gate is off", which is exactly the silent-failure problem.
   * @param session - session the call belongs to (no row can be written without one).
   * @param meta - tool, path and files.
   * @param reason - why no prompt was possible.
   * @param callId - tool call id, so the row can be correlated with the call.
   */
  noteDegraded(session: object, meta: CallMeta, reason: DegradedReason, callId?: string): void {
    this.append(session, meta.tool, meta.path, 'allowed-degraded', callId, meta.files, degradedReasonText(reason))
  }

  /**
   * Record a gated write the gate refused because the approval policy could not be read.
   * @param session - session the call belongs to.
   * @param meta - tool, path and files.
   * @param reason - the runtime failure that caused the refusal.
   * @param callId - tool call id, so the row can be correlated with the call.
   */
  noteBlocked(session: object, meta: CallMeta, reason: DegradedReason, callId?: string): void {
    this.append(session, meta.tool, meta.path, 'unavailable', callId, meta.files, degradedReasonText(reason))
  }

  /**
   * Keep the preview so the approval card's detail slot can render it.
   * @param callId - tool call id.
   * @param detail - structured preview.
   * @param session - session the call belongs to, so the preview is bounded with its trail.
   */
  noteDetail(callId: string | undefined, detail: PreviewDetail, session?: object): void {
    if (callId === undefined) return
    const sessionId = session === undefined ? undefined : idOf(session)
    // Re-capturing the same call replaces its preview, not duplicates its weight.
    this.dropDetail(callId)
    const weight = previewWeight(detail)
    this.details.set(callId, { sessionId, detail, weight })
    this.detailBytes += weight
    this.trimDetails(callId)
  }

  /**
   * Fold one appended session event.
   * @param session - session the event belongs to.
   * @param event - the recorded event.
   */
  observe(session: object, event: AuditEvent): void {
    const { data } = event
    if (event.type === 'approval/asked') {
      const callId = text(data, 'callId')
      const id = text(data, 'id')
      if (callId === undefined || id === undefined) return
      const ask = this.byCall.get(callId)
      if (ask === undefined) return
      this.byCall.delete(callId)
      if (this.byRequest.size >= MAX_PENDING) this.byRequest.delete(this.byRequest.keys().next().value as string)
      this.byRequest.set(id, ask)
      return
    }
    if (event.type !== 'approval/decided') return
    const id = text(data, 'id')
    if (id === undefined) return
    const ask = this.byRequest.get(id)
    if (ask === undefined) return
    this.byRequest.delete(id)
    const outcome = text(data, 'outcome')
    if (ask.entry !== undefined && outcome !== undefined) {
      ask.entry.outcome = outcome === 'allowed-once' ? 'allowed-once' : outcome === 'rejected' ? 'rejected' : outcome === 'cancelled' ? 'cancelled' : 'unavailable'
      ask.entry.at = Date.now()
    }
    if (outcome !== 'allowed-once') return
    const owned = this.granted.get(ask.session) ?? new Set<string>()
    owned.add(ask.key)
    this.granted.set(ask.session, owned)
    if (ask.sessionId !== undefined) {
      const byId = this.grantedById.get(ask.sessionId) ?? new Set<string>()
      byId.add(ask.key)
      this.grantedById.set(ask.sessionId, byId)
      this.rememberSession(ask.sessionId, ask.session)
    }
    void session
  }

  /**
   * Has this session already granted the key?
   * @param session - the session the call belongs to.
   * @param key - grant key from {@link grantKey}.
   */
  allows(session: object, key: string): boolean {
    return this.granted.get(session)?.has(key) ?? false
  }

  /**
   * How many keys this session has granted.
   * @param session - the session to count.
   */
  count(session: object): number {
    return this.granted.get(session)?.size ?? 0
  }

  /**
   * Grants this session currently holds, for the settings surface.
   * @param sessionId - session id as the client knows it.
   */
  grantsOf(sessionId: string): readonly GrantReport[] {
    const keys = this.grantedById.get(sessionId)
    if (keys === undefined) return []
    const reports: GrantReport[] = []
    for (const key of keys) {
      const report = splitKey(key)
      if (report !== undefined) reports.push(report)
    }
    return reports
  }

  /**
   * The session object behind an id, when this ledger has seen it.
   * @param sessionId - session id as the client knows it.
   */
  sessionOf(sessionId: string): object | undefined {
    return this.sessionsById.get(sessionId)
  }

  /**
   * Drop one grant so the next matching call asks again.
   * @param sessionId - session id as the client knows it.
   * @param tool - tool the grant covers.
   * @param path - path the grant covers.
   * @returns whether a grant was removed.
   */
  revoke(sessionId: string, tool: string, path: string): boolean {
    const key = `${tool}\u0000${path}`
    const byId = this.grantedById.get(sessionId)
    if (byId === undefined || !byId.delete(key)) return false
    if (byId.size === 0) this.grantedById.delete(sessionId)
    const session = this.sessionsById.get(sessionId)
    if (session !== undefined) this.granted.get(session)?.delete(key)
    return true
  }

  /** Keep a bounded id → session mapping for revokes. */
  private rememberSession(sessionId: string, session: object): void {
    if (this.sessionsById.has(sessionId)) return
    if (this.sessionsById.size >= MAX_SESSIONS) {
      const oldest = this.sessionsById.keys().next().value as string | undefined
      if (oldest !== undefined) this.sessionsById.delete(oldest)
    }
    this.sessionsById.set(sessionId, session)
  }

  /**
   * Audit trail for one session, newest last.
   * @param sessionId - session id as the client knows it.
   */
  entries(sessionId: string): readonly AuditEntry[] {
    return [...(this.audit.get(sessionId) ?? [])]
  }

  /**
   * Preview captured for one tool call.
   * @param callId - tool call id.
   */
  detail(callId: string): PreviewDetail | undefined {
    const hit = this.details.get(callId)
    if (hit === undefined) return undefined
    // LRU: a diff the user just opened is the last one that should be evicted.
    this.details.delete(callId)
    this.details.set(callId, hit)
    return hit.detail
  }

  /**
   * Forget everything a finished session left behind.
   *
   * The platform emits `session/disposed` when a session leaves the store; the ledger listens
   * so a closed session does not keep its trail, its previews, its grants or its pending asks
   * resident for the life of the process.
   * @param session - the session that is no longer live.
   */
  forgetSession(session: object): void {
    const sessionId = idOf(session)
    this.granted.delete(session)
    if (sessionId !== undefined) {
      this.audit.delete(sessionId)
      this.grantedById.delete(sessionId)
      this.sessionsById.delete(sessionId)
      for (const [callId, cached] of this.details) {
        if (cached.sessionId === sessionId) this.dropDetail(callId)
      }
    }
    // Pending asks cannot settle after disposal; drop them so the bounded maps do not hold
    // a dead session until unrelated traffic pushes them out.
    const ownedBy = (ask: PendingAsk): boolean =>
      ask.session === session || (sessionId !== undefined && ask.sessionId === sessionId)
    for (const [callId, ask] of this.byCall) if (ownedBy(ask)) this.byCall.delete(callId)
    for (const [requestId, ask] of this.byRequest) if (ownedBy(ask)) this.byRequest.delete(requestId)
  }

  /** Drop one cached preview and keep the byte total in sync. */
  private dropDetail(callId: string): void {
    const cached = this.details.get(callId)
    if (cached === undefined) return
    this.details.delete(callId)
    this.detailBytes -= cached.weight
  }

  /**
   * Evict least-recently-used previews until both global budgets hold.
   * @param keep - the preview just written; never evicted as the last remaining entry, so
   *   even a preview larger than the whole byte budget is still readable once.
   */
  private trimDetails(keep: string): void {
    while (this.details.size > PREVIEW_CACHE_ENTRY_CAP || this.detailBytes > PREVIEW_CACHE_BYTE_CAP) {
      const oldest = this.details.keys().next().value as string | undefined
      if (oldest === undefined) return
      if (oldest === keep && this.details.size === 1) return
      this.dropDetail(oldest)
    }
  }

  /** Append one entry to a session's trail. */
  private append(
    session: object,
    tool: string,
    path: string | undefined,
    outcome: AuditOutcome = 'asked',
    callId?: string,
    files?: readonly string[],
    reason?: string,
  ): AuditEntry | undefined {
    const sessionId = idOf(session)
    if (sessionId === undefined) return undefined
    const entry: AuditEntry = {
      at: Date.now(),
      tool,
      ...(path === undefined ? {} : { path }),
      outcome,
      ...(callId === undefined ? {} : { callId }),
      ...(files === undefined || files.length === 0 ? {} : { files: [...files] }),
      ...(reason === undefined ? {} : { reason }),
    }
    // Status resolves the live session by id; any gated call is enough to remember it, not
    // only a grant. Without this the panel could never report a degraded live session.
    this.rememberSession(sessionId, session)
    const trail = this.audit.get(sessionId) ?? []
    trail.push(entry)
    if (trail.length > AUDIT_ENTRY_CAP) {
      // The preview lives as long as the trail row that opens it: releasing the entry and
      // keeping the diff would leak memory, keeping the entry without the diff would make
      // the audit tab promise a diff it cannot show.
      const evicted = trail.splice(0, trail.length - AUDIT_ENTRY_CAP)
      for (const dropped of evicted) {
        if (dropped.callId !== undefined) this.dropDetail(dropped.callId)
      }
    }
    this.audit.set(sessionId, trail)
    return entry
  }
}

/** Tools whose single target path can be remembered; `apply_patch` names many files. */
const REMEMBERED_TOOLS = new Set(['write', 'edit'])

/**
 * Grant key for one call, or `null` when this call must always be asked.
 * @param tool - tool name.
 * @param path - target path, when the tool has exactly one.
 */
export function grantKey(tool: string, path: string | undefined): string | null {
  if (path === undefined || !REMEMBERED_TOOLS.has(tool)) return null
  return `${tool}\u0000${path}`
}
