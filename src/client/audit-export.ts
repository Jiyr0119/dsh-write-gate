/**
 * The JSON an audit export carries: the trail as shown, plus the captured previews.
 *
 * The Host keeps both in memory only, so the export is the sole durable record of what the
 * gate asked. An export that dropped the diffs would record that a change was proposed
 * without recording what changed — so previews travel with the entries they belong to.
 * Previews keep structured hunks when the Host captured them and fall back to flat text
 * otherwise, mirroring what the approval card and the audit tab actually display.
 *
 * Pure apart from the injected preview lookup, so it is unit tested without a DOM or Remote.
 *
 * @module @jiyr0119/dsh-write-gate/client/audit-export
 */
import type { AuditEntry, DiffHunk, PreviewDetail } from '../shared'

/** Format id embedded in the export so a reader can recognize the file. */
export const AUDIT_EXPORT_FORMAT = 'dsh-write-gate/audit'

/** Schema version of the export payload. */
export const AUDIT_EXPORT_VERSION = 1

/** One captured preview as the export carries it. */
export interface ExportedPreview {
  /** One-line card title the Host rendered for this call, when it was captured. */
  summary?: string
  /** Files the call touches, when the tool names them. */
  files?: readonly string[]
  /** Whether the captured preview was cut by the character budget. */
  truncated?: boolean
  /** Structured hunks, when the Host captured a diff. */
  hunks?: readonly DiffHunk[]
  /** Flat preview text, only when no structured hunks exist. */
  text?: string
}

/** The downloaded evidence file. */
export interface AuditExport {
  /** Format id: {@link AUDIT_EXPORT_FORMAT}. */
  format: string
  /** Schema version: {@link AUDIT_EXPORT_VERSION}. */
  version: number
  /** Session the trail belongs to. */
  sessionId: string
  /** ISO timestamp the export was taken. */
  exportedAt: string
  /** Audit entries, oldest first — the same order the Host keeps. */
  entries: readonly AuditEntry[]
  /** Captured previews keyed by tool call id; calls without one are simply absent. */
  previews: Record<string, ExportedPreview>
  /** Counts so a reader can tell at a glance how complete the evidence is. */
  stats: {
    /** Audit rows written. */
    readonly entries: number
    /** Distinct calls whose captured diff is in `previews`. */
    readonly previews: number
    /** Rows whose diff is *not* in the file (released, never captured, or no call id). */
    readonly entriesWithoutPreview: number
  }
}

/** Input of {@link buildAuditExport}. */
export interface AuditExportInput {
  /** Session the trail belongs to. */
  readonly sessionId: string
  /** Audit entries, oldest first. */
  readonly entries: readonly AuditEntry[]
  /** Captured previews keyed by call id; empty responses are omitted automatically. */
  readonly previews: Readonly<Record<string, PreviewDetail | undefined>>
  /** ISO timestamp of the export. */
  readonly exportedAt: string
}

/**
 * Project one captured preview into the export shape.
 * @param detail - preview as `writeGate.detail` returned it.
 * @returns the exported preview, or `null` when nothing was captured.
 */
export function toExportedPreview(detail: PreviewDetail | null | undefined): ExportedPreview | null {
  if (detail === null || detail === undefined) return null
  const hunks = detail.hunks ?? []
  // `text` is required by the type, but a Host built by another version can omit it; an
  // entry with neither hunks nor text carries no evidence and must not count as a preview.
  const text = detail.text ?? ''
  if (hunks.length === 0 && text === '') return null
  return {
    ...(detail.summary === undefined || detail.summary === '' ? {} : { summary: detail.summary }),
    ...(detail.files === undefined || detail.files.length === 0 ? {} : { files: [...detail.files] }),
    ...(detail.truncated === true ? { truncated: true } : {}),
    // A structured diff is the faithful copy of what the card showed; flat text is the
    // fallback for previews that never had hunks (an unreadable target, a no-change note).
    ...(hunks.length > 0 ? { hunks } : { text }),
  }
}

/**
 * Build the export payload for one session's audit trail.
 * @param input - session id, entries oldest first, previews by call id, and the timestamp.
 * @returns the payload to serialize; entries keep their order and previews their call ids.
 */
export function buildAuditExport(input: AuditExportInput): AuditExport {
  // Null-prototype accumulator: a call id such as `__proto__`, `constructor` or `toString`
  // is ordinary event data, not a hook into Object.prototype. On a plain `{}` those keys
  // either fail the membership check or mutate the prototype and silently drop the preview.
  const previews = Object.create(null) as Record<string, ExportedPreview>
  for (const entry of input.entries) {
    const callId = entry.callId
    if (callId === undefined || callId === '' || Object.hasOwn(previews, callId)) continue
    const captured = Object.hasOwn(input.previews, callId) ? input.previews[callId] : undefined
    const preview = toExportedPreview(captured)
    if (preview !== null) previews[callId] = preview
  }
  // Rows whose evidence did not make it into the file — the marker the UX review asked for,
  // since the shared LRU preview cache can release a diff its audit row still references.
  let entriesWithoutPreview = 0
  for (const entry of input.entries) {
    const callId = entry.callId
    if (callId === undefined || callId === '' || !Object.hasOwn(previews, callId)) entriesWithoutPreview += 1
  }
  return {
    format: AUDIT_EXPORT_FORMAT,
    version: AUDIT_EXPORT_VERSION,
    sessionId: input.sessionId,
    exportedAt: input.exportedAt,
    entries: [...input.entries],
    // `Object.fromEntries` defines own data properties, so even a `__proto__` key survives as
    // a serializable key instead of setting the result's prototype.
    previews: Object.fromEntries(Object.entries(previews)) as Record<string, ExportedPreview>,
    stats: {
      entries: input.entries.length,
      previews: Object.keys(previews).length,
      entriesWithoutPreview,
    },
  }
}

/** Look up the preview for one call; `null`/`undefined` mean "none captured". */
export type PreviewLookup = (callId: string) => Promise<PreviewDetail | null | undefined>

/** Optional controls for {@link collectPreviews}. */
export interface CollectPreviewsOptions {
  /** Stops scheduling further lookups once aborted; in-flight ones finish and are dropped. */
  readonly signal?: AbortSignal
  /** Called after each call resolves, with unique calls done and the total. */
  readonly onProgress?: (done: number, total: number) => void
}

/**
 * Fetch the captured preview for every call in the trail, a few at a time.
 *
 * A preview that cannot be read is left out rather than failing the whole export: the
 * entries are the evidence, the diff is the detail that makes it useful. Call ids are
 * de-duplicated so one call is fetched once even if it appears twice in the trail.
 * @param entries - audit entries to collect previews for.
 * @param lookup - fetches one call's preview, typically over `writeGate.detail`.
 * @param concurrency - maximum calls in flight; defaults to 4.
 * @param options - optional abort signal and progress callback.
 * @returns previews keyed by call id; failed or empty ones are absent.
 */
export async function collectPreviews(
  entries: readonly AuditEntry[],
  lookup: PreviewLookup,
  concurrency = 4,
  options: CollectPreviewsOptions = {},
): Promise<Record<string, PreviewDetail>> {
  const ids: string[] = []
  const seen = new Set<string>()
  for (const entry of entries) {
    const callId = entry.callId
    if (callId === undefined || callId === '' || seen.has(callId)) continue
    seen.add(callId)
    ids.push(callId)
  }
  // Null-prototype accumulator for the same reason as in `buildAuditExport`: `__proto__` is
  // a valid call id and must become an own key, not a prototype assignment.
  const previews = Object.create(null) as Record<string, PreviewDetail>
  let next = 0
  let done = 0
  const worker = async (): Promise<void> => {
    for (;;) {
      if (options.signal?.aborted === true) return
      const callId = ids[next]
      next += 1
      if (callId === undefined) return
      try {
        const detail = await lookup(callId)
        if (detail !== null && detail !== undefined) previews[callId] = detail
      } catch {
        // One unreadable preview must not sink the export; its entry still ships.
      }
      done += 1
      options.onProgress?.(done, ids.length)
    }
  }
  const lanes = Math.max(1, Math.min(concurrency, ids.length))
  await Promise.all(Array.from({ length: lanes }, () => worker()))
  return previews
}

/**
 * File name for one export: session prefix plus a local timestamp, so two exports from
 * the same tab are told apart and sorted chronologically.
 * @param sessionId - session the trail belongs to.
 * @param at - time the export is taken.
 * @returns a safe `.json` file name.
 */
export function auditExportName(sessionId: string | undefined, at: Date): string {
  const raw = (sessionId ?? '').replace(/[^A-Za-z0-9_-]/gu, '').slice(0, 8)
  const prefix = raw === '' ? 'session' : raw
  const pad = (value: number): string => String(value).padStart(2, '0')
  const stamp = [
    String(at.getFullYear()),
    pad(at.getMonth() + 1),
    pad(at.getDate()),
    '-',
    pad(at.getHours()),
    pad(at.getMinutes()),
    pad(at.getSeconds()),
  ].join('')
  return `write-gate-audit-${prefix}-${stamp}.json`
}
