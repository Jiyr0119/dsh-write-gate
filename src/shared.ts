/**
 * Shared constants and wire types. Import-free on purpose: the policy module is unit
 * tested without the platform packages.
 */

/** Must equal `package.json` `name` and `ID` in `tsdown.config.ts`. */
export const PACKAGE_NAME = '@jiyr0119/dsh-write-gate'

/** Tools gated by default: the three model-facing file writers. */
export const DEFAULT_TOOLS: readonly string[] = ['write', 'edit', 'apply_patch']

/** Default preview budget inside the approval reason. */
export const DEFAULT_PREVIEW_CHARS = 400

/**
 * Default budget for the structured detail slot. Decoupled from the title budget: the card
 * title is one line, and the detail slot is where the diff is actually read.
 */
export const DEFAULT_DETAIL_CHARS = 4000

/**
 * Audit entries kept per session.
 *
 * The captured diffs are a separate, globally bounded LRU cache (see `PREVIEW_CACHE_*` in
 * `host/ledger.ts`): a row can outlive its diff when the cache is under pressure, which is
 * why an export reports `stats.entriesWithoutPreview`. Keeping one cap for both was the
 * earlier design; a per-session cache multiplied by many live sessions was unbounded.
 */
export const AUDIT_ENTRY_CAP = 200

/** Remote namespace the audit surface is mounted under. */
export const GATE_NAMESPACE = 'writeGate'

/** How one gated call ended, as the audit surface presents it. */
export type AuditOutcome =
  | 'asked'
  | 'allowed-once'
  | 'allowed-degraded'
  | 'rejected'
  | 'cancelled'
  | 'unavailable'
  | 'remembered'

/**
 * Why the approval seat cannot prompt, when that is structural or a runtime failure.
 *
 * `no-approval-seat` / `no-agent` / `policy-never` are structural: the write is allowed but
 * the trail records that nobody was asked. `policy-error` is a runtime failure: the policy
 * could not be read, so the gate refuses the write instead.
 */
export type DegradedReason = 'no-approval-seat' | 'no-agent' | 'policy-never' | 'policy-error'

/** One audited decision. */
export interface AuditEntry {
  /** Wall-clock time the entry was created or settled. */
  at: number
  /** Tool that was gated. */
  tool: string
  /** Target path, when the tool has exactly one. */
  path?: string
  /** Latest known outcome; `asked` while the user still has to decide. */
  outcome: AuditOutcome
  /** Tool call id, so the entry can be joined with its captured preview. */
  callId?: string
  /** Files the call touches when the tool names several (`apply_patch`). */
  files?: readonly string[]
  /** Why the gate acted without a user decision (degraded allow / fail-closed refusal). */
  reason?: string
}

/** Request of the `writeGate.audit` Remote method. */
export interface AuditRequest {
  /** Session whose trail is requested. */
  readonly sessionId: string
}

/** Result of the `writeGate.audit` Remote method. */
export interface AuditPayload {
  /** Oldest first. */
  readonly entries: readonly AuditEntry[]
}

/** Kind of one rendered diff line. */
export type DiffLineKind = 'context' | 'add' | 'del'

/** One line of a unified hunk, with the line numbers it occupies on each side. */
export interface DiffLine {
  /** `context` keeps the line, `add` inserts it, `del` removes it. */
  kind: DiffLineKind
  /** Line text without its terminator. */
  text: string
  /** 1-based line number on the old side; absent for an inserted line. */
  oldLine?: number
  /** 1-based line number on the new side; absent for a removed line. */
  newLine?: number
}

/** One unified-diff hunk. */
export interface DiffHunk {
  /** Rendered header, for example `@@ -12,7 +12,9 @@`. */
  header: string
  /** File this hunk belongs to; present per-hunk for `apply_patch`, absent on old Hosts. */
  path?: string
  /** First old-side line covered, 0 for a pure insertion. */
  oldStart: number
  /** Old-side line count. */
  oldCount: number
  /** First new-side line covered, 0 for a pure deletion. */
  newStart: number
  /** New-side line count. */
  newCount: number
  /** Body lines in order. */
  lines: readonly DiffLine[]
}

/** Structured preview captured for one tool call. */
export interface PreviewDetail {
  /** Plain-text preview; the flat fallback, no longer the approval card title. */
  text: string
  /** One-line summary the approval card title shows when structured hunks exist. */
  summary?: string
  /** Structured hunks when the preview could be expressed as a diff. */
  hunks?: readonly DiffHunk[]
  /** Files the call touches, when the tool names them. */
  files?: readonly string[]
  /** Whether the preview was cut by the character budget. */
  truncated?: boolean
}

/** One remembered grant, as the settings surface reports it. */
export interface GrantView {
  /** Tool the grant covers. */
  readonly tool: string
  /** Path the grant covers, exactly as the tool supplied it. */
  readonly path: string
}

/** Request of the `writeGate.status` Remote method. */
export interface StatusRequest {
  /** Session whose gate state is requested. */
  readonly sessionId: string
}

/** Why the gate may stay silent, and what it currently remembers. */
export interface StatusPayload {
  /** Master switch. */
  readonly enabled: boolean
  /** Gated tool names. */
  readonly tools: readonly string[]
  /** Path globs that never ask. */
  readonly allowPaths: readonly string[]
  /** Plain-text fallback budget. */
  readonly previewChars: number
  /** Structured detail budget. */
  readonly detailChars: number
  /** Whether a granted call is remembered for the session. */
  readonly rememberApprovals: boolean
  /** Effective approval policy of that session. */
  readonly policy: 'ask' | 'never'
  /** Whether a prompt could actually reach a human right now. */
  readonly canPrompt: boolean
  /** Grants the session currently holds. */
  readonly grants: readonly GrantView[]
  /** True when the approval seat cannot prompt in this session (see `degradedReason`). */
  readonly degraded: boolean
  /** Why the gate cannot ask; absent when it can. */
  readonly degradedReason?: DegradedReason
}

/** Request of the `writeGate.revoke` Remote method. */
export interface RevokeRequest {
  /** Session the grant belongs to. */
  readonly sessionId: string
  /** Tool the grant covers. */
  readonly tool: string
  /** Path the grant covers. */
  readonly path: string
}

/** Result of `writeGate.revoke`. */
export interface RevokePayload {
  /** Whether the grant existed and was removed. */
  readonly removed: boolean
  /** Grants the session still holds. */
  readonly grants: readonly GrantView[]
}

/** Request of the `writeGate.detail` Remote method. */
export interface DetailRequest {
  /** Tool call whose captured preview is requested. */
  readonly callId: string
}

/** Result of the `writeGate.detail` Remote method; empty when nothing was captured. */
export interface DetailPayload extends PreviewDetail {
  /**
   * Whether this call's approval can be remembered for the session, and whether the user
   * has explicitly opted in on the card. Absent on older Hosts, which means "not offered".
   */
  readonly remember?: RememberState
}

/**
 * The explicit “Remember this tool and file for this session” opt-in shown on the card.
 *
 * The platform's tool-approval card only ever grants `allowed-once`; this gate never promotes
 * that one-shot into a session grant on its own. A grant is created only when the user ticks
 * this explicit option and `rememberApprovals` is enabled.
 */
export interface RememberState {
  /** True while the call is pending and this call has a rememberable target + config on. */
  readonly available: boolean
  /** True when the user explicitly checked the remember option for this call. */
  readonly requested: boolean
}

/** Request of the `writeGate.remember` Remote method. */
export interface RememberRequest {
  /** Pending (or just allowed) tool call whose remember opt-in is being set. */
  readonly callId: string
  /** Whether the user checked the remember option. */
  readonly remember: boolean
}

/** Result of the `writeGate.remember` Remote method. */
export interface RememberPayload extends RememberState {}

/** Resolved gate policy. */
export interface GatePolicy {
  /** Master switch; off by default so installing cannot block a session. */
  readonly enabled: boolean
  /** Tool names that require approval. */
  readonly tools: readonly string[]
  /** Path globs that are allowed without asking. */
  readonly allowPaths: readonly string[]
  /** Character budget for the plain-text preview embedded in the approval reason. */
  readonly previewChars: number
  /** Character budget for the structured detail slot (hunks). */
  readonly detailChars: number
  /** Remember a granted call for the rest of its session (the platform grants one-shot only). */
  readonly rememberApprovals: boolean
}

/** What the listener should do with one call. */
export interface GatePlan {
  /** Tool name. */
  readonly tool: string
  /** Target path when the tool input carries `file_path`. */
  readonly path?: string
  /** Files this call touches: the target path, or every path an `apply_patch` names. */
  readonly files?: readonly string[]
  /** Short machine-readable reason (also logged and shown in the approval strip). */
  readonly reason: string
  /**
   * User-facing text: reason plus the bounded preview. Plain text on purpose — the Host
   * adapter wraps it into the approval seam's localized-text shape.
   */
  readonly displayReason: string
  /** Set when the call would be gated but no prompt can reach the user (structural). */
  readonly degraded?: DegradedReason
}
