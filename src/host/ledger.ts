/**
 * The session ledger: what the gate asked, how it was decided, and which grants the
 * session has already earned.
 *
 * Two consumers share one correlation table: the gate itself (to stop asking for a
 * `(tool, path)` the user already explicitly allowed and remembered) and the audit surface
 * (to show what happened). The correlation is two-step, mirroring the platform's audit
 * pair — the call id identifies the ask we returned, the approval id identifies the
 * outcome.
 *
 * **`allowed-once` is not a session grant.** The platform's tool-approval card only ever
 * returns `allowed-once`; this ledger promotes it only when the user explicitly ticked the
 * card's “Remember” option for that call (via {@link SessionLedger.setRemember}) and the
 * live `rememberApprovals` setting is enabled. A grant key also carries the cwd digest and
 * target file identity (see {@link GrantBinding}), and a session working-directory change
 * clears the session's grants.
 *
 * Pure state machine over `session/event` payloads, so it is unit tested without Cordis.
 *
 * @module @jiyr0119/dsh-write-gate/host/ledger
 */
import { AUDIT_ENTRY_CAP } from '../shared'
import type { AuditEntry, AuditOutcome, DegradedReason, PreviewDetail, RememberState } from '../shared'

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
  /** Tool call id, when the ask has one; the handle the card's remember toggle uses. */
  readonly callId: string | undefined
  /** Grant key this ask would remember. */
  key: string
  /** Whether the user explicitly opted this call in to being remembered. */
  remember: boolean
  /** Audit entry to settle, when the call is being audited. */
  readonly entry: AuditEntry | undefined
}

/** A recently settled ask kept so a late remember toggle can still opt in. */
interface RecentAsk {
  /** Session the ask belonged to. */
  readonly session: object
  /** Session id for the audit index, when the session exposes one. */
  readonly sessionId: string | undefined
  /** Grant key this ask would remember. */
  readonly key: string
  /** Closed outcome; only `allowed-once` can be opted into after the fact. */
  readonly outcome: AuditOutcome
}

/** What one remembered grant is bound to besides its tool and path. */
export interface GrantBinding {
  /** Short digest of the session's canonical working directory. */
  readonly cwdHash: string
  /** Target identity: `file:<stat fingerprint>` (dev, ino, size, mtimeNs, ctimeNs), or `absent:<parent stat fingerprint>` for a new file. */
  readonly identity: string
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

/** Recently settled asks kept for a late remember opt-in; bounded like the pending map. */
const MAX_RECENT = 64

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

/** Split a grant key (`tool\0path\0cwdHash\0identity`) back into its tool and path. */
function splitKey(key: string): GrantReport | undefined {
  const parts = key.split('\u0000')
  if (parts.length !== 4) return undefined
  const [tool, path, cwdHash, identity] = parts
  if (tool === '' || path === '' || cwdHash === '' || identity === '') return undefined
  return { tool, path }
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
  /** Live “remember” opt-in gate: false when `rememberApprovals` is off. */
  private readonly rememberEnabled: () => boolean
  /** Our asks, keyed by the call id the audit event carries. */
  private readonly byCall = new Map<string, PendingAsk>()
  /** Pending asks keyed by call id, independent of whether `approval/asked` arrived yet. */
  private readonly pending = new Map<string, PendingAsk>()
  /** Recently allowed-once asks, so a remember toggle that loses the race still opts in. */
  private readonly recent = new Map<string, RecentAsk>()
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
   * @param options - live remember gate; defaults to enabled so pure-state unit tests can
   *   opt in explicitly. `installGate` wires the real `rememberApprovals` setting here.
   */
  constructor(options: { readonly rememberEnabled?: () => boolean } = {}) {
    this.rememberEnabled = options.rememberEnabled ?? (() => true)
  }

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
    const ask: PendingAsk = { session, sessionId: idOf(session), callId, key: meta.key ?? '', remember: false, entry }
    this.byCall.set(callId, ask)
    if (this.pending.size >= MAX_PENDING) this.pending.delete(this.pending.keys().next().value as string)
    this.pending.set(callId, ask)
    this.recent.delete(callId)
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
    // A session that moves its working directory invalidates every grant it held: the
    // grants were approved for targets resolved from the old directory. The key check
    // would miss anyway (the cwd digest is part of the key); clearing also empties the
    // user-visible list and drops pending “remember” intent for a now-stale target.
    if (event.type === 'working-directory/change' || event.type === 'workspace-root/change') {
      this.clearGrants(session)
      return
    }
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
    this.pending.delete(ask.callId ?? '')
    if (outcome !== 'allowed-once') return
    // `allowed-once` is the platform's only grant, and the card's Allow button always
    // returns it. Promote it to a session grant ONLY when the user explicitly ticked the
    // card's remember opt-in for this call and the setting is still enabled.
    if (ask.key !== '' && ask.remember && this.rememberEnabled()) {
      this.addGrant(ask.session, ask.sessionId, ask.key)
    }
    // Keep the settled ask briefly: a remember RPC that raced the Allow click can still
    // apply to this allowed-once call (it was an explicit opt-in either way).
    if (ask.key !== '') this.rememberRecent(ask)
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
   * Explicit “remember this call” opt-in from the approval card.
   *
   * Only a pending call (or an `allowed-once` call that settled moments ago) can opt in;
   * without an explicit opt-in an `allowed-once` outcome never becomes a session grant.
   * @param callId - tool call id the card is showing.
   * @param remember - whether the user checked the remember option.
   * @returns the resulting state; `available: false` when remembering is off or the call
   *   cannot be remembered (for example `apply_patch`).
   */
  setRemember(callId: string, remember: boolean): RememberState {
    if (!this.rememberEnabled()) return { available: false, requested: false }
    const ask = this.pending.get(callId)
    if (ask !== undefined) {
      if (ask.key === '') return { available: false, requested: false }
      ask.remember = remember
      return { available: true, requested: remember }
    }
    const recent = this.recent.get(callId)
    if (recent !== undefined) {
      if (remember) this.addGrant(recent.session, recent.sessionId, recent.key)
      return { available: true, requested: remember || this.granted.get(recent.session)?.has(recent.key) === true }
    }
    return { available: false, requested: false }
  }

  /**
   * Remember state for one call, as the card's detail payload reports it.
   * @param callId - tool call id the card is showing.
   */
  rememberState(callId: string): RememberState {
    if (!this.rememberEnabled()) return { available: false, requested: false }
    const ask = this.pending.get(callId)
    if (ask !== undefined) {
      return ask.key === '' ? { available: false, requested: false } : { available: true, requested: ask.remember }
    }
    const recent = this.recent.get(callId)
    if (recent !== undefined) {
      return { available: true, requested: this.granted.get(recent.session)?.has(recent.key) === true }
    }
    return { available: false, requested: false }
  }

  /**
   * Drop every grant and pending remember opt-in of a session (cwd change, or the setting
   * being turned off). Grants never outlive the scope they were approved in.
   * @param sessionOrId - session object, or its id as the client knows it.
   */
  clearGrants(sessionOrId: object | string): void {
    const sessionId = typeof sessionOrId === 'string' ? sessionOrId : idOf(sessionOrId)
    if (typeof sessionOrId === 'string') {
      this.grantedById.delete(sessionOrId)
      const known = this.sessionsById.get(sessionOrId)
      if (known !== undefined) this.granted.delete(known)
    } else {
      this.granted.delete(sessionOrId)
      if (sessionId !== undefined) this.grantedById.delete(sessionId)
    }
    const matches = (candidate: PendingAsk | RecentAsk): boolean =>
      typeof sessionOrId === 'string'
        ? candidate.sessionId === sessionOrId
        : candidate.session === sessionOrId || (sessionId !== undefined && candidate.sessionId === sessionId)
    for (const ask of this.pending.values()) {
      if (!matches(ask)) continue
      ask.remember = false
      // The target this pending ask was bound to is no longer the scope in force.
      ask.key = ''
    }
    for (const [callId, recent] of this.recent) if (matches(recent)) this.recent.delete(callId)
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
    const seen = new Set<string>()
    for (const key of keys) {
      const report = splitKey(key)
      if (report === undefined) continue
      // A session can hold grants for the same path under different cwds/identities; the
      // settings surface lists one revocable row per tool + path.
      const row = `${report.tool}\u0000${report.path}`
      if (seen.has(row)) continue
      seen.add(row)
      reports.push(report)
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
    // Grants are keyed by tool + path + cwd digest + target identity; revoking a displayed
    // `(tool, path)` row drops every binding of that pair in this session.
    if (tool === '' || path === '' || tool.includes('\u0000') || path.includes('\u0000')) return false
    const prefix = `${tool}\u0000${path}\u0000`
    const byId = this.grantedById.get(sessionId)
    if (byId === undefined) return false
    let removed = false
    for (const key of [...byId]) {
      if (key.startsWith(prefix)) {
        byId.delete(key)
        removed = true
      }
    }
    if (!removed) return false
    if (byId.size === 0) this.grantedById.delete(sessionId)
    const session = this.sessionsById.get(sessionId)
    if (session !== undefined) {
      const owned = this.granted.get(session)
      if (owned !== undefined) for (const key of [...owned]) if (key.startsWith(prefix)) owned.delete(key)
    }
    // A revoked binding must not be re-added by a late remember toggle for the same call.
    for (const [callId, recent] of this.recent) {
      if (recent.sessionId === sessionId && recent.key.startsWith(prefix)) this.recent.delete(callId)
    }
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
    for (const [callId, ask] of this.pending) if (ownedBy(ask)) this.pending.delete(callId)
    for (const [callId, recent] of this.recent) {
      if (recent.session === session || (sessionId !== undefined && recent.sessionId === sessionId)) this.recent.delete(callId)
    }
  }

  /** Add one grant to both views of the session. */
  private addGrant(session: object, sessionId: string | undefined, key: string): void {
    if (key === '') return
    let owned = this.granted.get(session)
    if (owned === undefined) {
      owned = new Set()
      this.granted.set(session, owned)
    }
    owned.add(key)
    if (sessionId !== undefined) {
      let byId = this.grantedById.get(sessionId)
      if (byId === undefined) {
        byId = new Set()
        this.grantedById.set(sessionId, byId)
      }
      byId.add(key)
      this.rememberSession(sessionId, session)
    }
  }

  /** Remember one settled allowed-once ask for a late remember opt-in. */
  private rememberRecent(ask: PendingAsk): void {
    const callId = ask.callId
    if (callId === undefined || ask.key === '') return
    if (this.recent.size >= MAX_RECENT) {
      const oldest = this.recent.keys().next().value as string | undefined
      if (oldest !== undefined) this.recent.delete(oldest)
    }
    this.recent.set(callId, { session: ask.session, sessionId: ask.sessionId, key: ask.key, outcome: 'allowed-once' })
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
 * Grant key for one call, or `null` when this call cannot be remembered.
 *
 * The key binds the tool and the path exactly as the tool supplied it to the session's
 * canonical cwd digest and the target's stat fingerprint (`dev`, `ino`, `size`, `mtimeNs`,
 * `ctimeNs`): moving the working directory, deleting and recreating the target (even when
 * the filesystem reuses the inode), changing its size or timestamps, or turning it into a
 * symlink all produce a different key, so a stale grant can never be reused for another
 * file. `apply_patch` (several files) and calls without a target are never rememberable.
 * @param tool - tool name.
 * @param path - target path, when the tool has exactly one.
 * @param binding - cwd digest + target identity from {@link resolveGrantBinding}.
 */
export function grantKey(tool: string, path: string | undefined, binding: GrantBinding | undefined): string | null {
  if (path === undefined || path === '' || !REMEMBERED_TOOLS.has(tool)) return null
  if (binding === undefined || binding.cwdHash === '' || binding.identity === '') return null
  if (
    tool.includes('\u0000') || path.includes('\u0000')
    || binding.cwdHash.includes('\u0000') || binding.identity.includes('\u0000')
  ) return null
  return `${tool}\u0000${path}\u0000${binding.cwdHash}\u0000${binding.identity}`
}
