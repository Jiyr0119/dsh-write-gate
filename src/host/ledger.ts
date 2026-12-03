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
import type { AuditEntry, AuditOutcome, PreviewDetail } from '../shared'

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

/** Entries kept per session in the audit index. */
const MAX_ENTRIES = 200

/** Diffs kept for the approval-card detail slot. */
const MAX_DETAILS = 40

/** Session objects kept for grant lookups by id; the WeakMap would not be enumerable. */
const MAX_SESSIONS = 64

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
  /** Last captured preview per call id, for the approval-card detail slot. */
  private readonly details = new Map<string, { at: number; detail: PreviewDetail }>()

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
   * Keep the preview so the approval card's detail slot can render it.
   * @param callId - tool call id.
   * @param detail - structured preview.
   */
  noteDetail(callId: string | undefined, detail: PreviewDetail): void {
    if (callId === undefined) return
    if (this.details.size >= MAX_DETAILS) this.details.delete(this.details.keys().next().value as string)
    this.details.set(callId, { at: Date.now(), detail })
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
    return this.details.get(callId)?.detail
  }

  /** Append one entry to a session's trail. */
  private append(
    session: object,
    tool: string,
    path: string | undefined,
    outcome: AuditOutcome = 'asked',
    callId?: string,
    files?: readonly string[],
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
    }
    const trail = this.audit.get(sessionId) ?? []
    trail.push(entry)
    if (trail.length > MAX_ENTRIES) trail.splice(0, trail.length - MAX_ENTRIES)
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
