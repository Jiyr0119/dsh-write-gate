/**
 * The audit tab: what the gate asked in this session, how each ask ended, and why nothing
 * may be asking at all.
 *
 * Layout is a fixed header (title, refresh, export), a one-line status, the session's
 * remembered grants, and the trail itself — newest first, each row expandable to the same
 * diff the approval card showed. Everything is in-memory on the Host, so the JSON export is
 * the only durable copy.
 *
 * @module @jiyr0119/dsh-write-gate/client/panel
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import type { KeyboardEvent as ReactKeyboardEvent } from 'react'
import { AUDIT_ENTRY_CAP } from '../shared'
import type { AuditEntry, DegradedReason, GrantView, StatusPayload } from '../shared'
import { ApprovalDetail } from './approval-detail'
import { auditExportName, buildAuditExport, collectPreviews } from './audit-export'
import { PANEL_ERRORS_NONE, clearError, reportError } from './panel-errors'
import type { PanelErrors } from './panel-errors'
import { gateFace } from './remote'
import { entryKey, fill, outcomeTone } from './ui'

/** How often the open tab re-reads the trail; the Host keeps it in memory only. */
const REFRESH_MS = 2000

/** Format one timestamp as a short wall clock. */
function clock(at: number): string {
  const date = new Date(at)
  const pad = (value: number): string => String(value).padStart(2, '0')
  return `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
}

/** Hand one JSON payload to the browser's download path. */
function downloadJson(name: string, payload: unknown): void {
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = name
  link.click()
  setTimeout(() => {
    URL.revokeObjectURL(url)
  }, 1000)
}

/** Props handed in by the tab body slot. */
export interface PanelProps {
  /** Session being shown. */
  sessionId?: string
  /** Locale lookup. */
  t: (key: string) => string
}

/** Title, explanation and tone of the status block. */
export interface StatusLine {
  readonly tone: 'ready' | 'warn' | 'off' | 'degraded'
  readonly title: string
  readonly note: string
}

/** Locale key per degraded reason, so the banner never falls back to the idle copy. */
const DEGRADED_NOTES: Readonly<Record<DegradedReason, string>> = {
  'no-approval-seat': 'status.degradedNoSeatNote',
  'no-agent': 'status.degradedNoAgentNote',
  'policy-never': 'status.degradedNeverNote',
  'policy-error': 'status.degradedErrorNote',
}

/**
 * One-line answer to "why is nothing asking?", derived from the Host's own resolution.
 * @param status - gate state for the session.
 * @param t - locale lookup.
 */
export function statusLine(status: StatusPayload | null, t: (key: string) => string): StatusLine {
  if (status === null) return { tone: 'off', title: t('status.unknownTitle'), note: '' }
  if (!status.enabled) return { tone: 'off', title: t('status.disabledTitle'), note: t('status.disabledNote') }
  // Degraded is its own state: the gate is on, but this session cannot show a prompt. It must
  // never borrow the idle copy ("state is confirmed on the next write").
  if (status.degraded) {
    const key = status.degradedReason === undefined ? 'status.degradedNoSeatNote' : DEGRADED_NOTES[status.degradedReason]
    return { tone: 'degraded', title: t('status.degradedTitle'), note: t(key) }
  }
  if (status.policy === 'never') return { tone: 'warn', title: t('status.neverTitle'), note: t('status.neverNote') }
  if (!status.canPrompt) return { tone: 'off', title: t('status.idleTitle'), note: t('status.idleNote') }
  return { tone: 'ready', title: t('status.readyTitle'), note: t('status.readyNote') }
}

/**
 * The one-line status block. Exported so the degraded state's rendered DOM (a distinct
 * `wg-tone-degraded` block, not the idle copy) can be asserted without a browser.
 * @param props - the line computed by {@link statusLine}.
 */
export function StatusBlock({ line }: { readonly line: StatusLine }) {
  return (
    <div className={`wg-status wg-tone-${line.tone}`} role="status">
      <span className="wg-dot" aria-hidden="true" />
      <div>
        <div className="wg-status-title">{line.title}</div>
        {line.note === '' ? null : <div className="wg-status-note">{line.note}</div>}
      </div>
    </div>
  )
}

/**
 * The empty-trail state: the first thing a user sees before any gated write, and what a
 * loading trail becomes. Carries `role="status"` so the switch from “Reading the trail…”
 * to “No gated writes yet” is announced instead of silently swapping one node for another.
 * @param props - locale lookup.
 */
export function EmptyState({ t }: { readonly t: (key: string) => string }) {
  return (
    <div className="wg-empty" role="status" aria-live="polite">
      <div className="wg-empty-title">{t('tab.emptyTitle')}</div>
      <div className="wg-empty-note">{t('tab.emptyNote')}</div>
    </div>
  )
}

/** Minimal keydown surface needed by {@link collapseRowOnEscape}; keeps the rule testable. */
export interface RowEscapeEvent {
  /** `KeyboardEvent.key`. */
  readonly key: string
  /** Cancel the default action. */
  preventDefault(): void
  /** Stop the platform's global Escape handling. */
  stopPropagation(): void
  /** The row element that received the bubbling keydown. */
  readonly currentTarget: { querySelector(selector: string): unknown }
}

/**
 * Collapse an expanded audit row on Escape and return focus to its row button.
 *
 * The handler sits on the `<li>` so Escape works from the row button, the diff region or a
 * fold header inside it; focus is restored to the row button before the detail unmounts.
 * @param event - the bubbling keydown event.
 * @param expanded - whether this row is currently open.
 * @param collapse - close the row.
 * @returns whether Escape was handled.
 */
export function collapseRowOnEscape(event: RowEscapeEvent, expanded: boolean, collapse: () => void): boolean {
  if (event.key !== 'Escape' || !expanded) return false
  event.preventDefault()
  event.stopPropagation()
  const row = event.currentTarget.querySelector('.wg-row') as { focus?: () => void } | null
  row?.focus?.()
  collapse()
  return true
}

/** Props of {@link GrantList}. */
export interface GrantListProps {
  /** Grants the session currently holds. */
  readonly grants: readonly GrantView[]
  /** Locale lookup. */
  readonly t: (key: string) => string
  /** Drop one grant. */
  readonly onRevoke: (grant: GrantView) => void
}

/**
 * The session's remembered grants, each with a revoke control.
 *
 * The revoke button is icon-free text, so it carries the tool and path in its accessible
 * name: several rows otherwise expose the same "Revoke" label.
 * @param props - grants, locale lookup and the revoke callback.
 */
export function GrantList({ grants, t, onRevoke }: GrantListProps) {
  if (grants.length === 0) return null
  return (
    <div className="wg-grants">
      <div className="wg-label">
        <span>{t('tab.grants')}</span>
        <span className="wg-label-count">{grants.length}</span>
      </div>
      {grants.map((grant) => (
        <div key={`${grant.tool}\u0000${grant.path}`} className="wg-grant">
          <span className="wg-tool">{grant.tool}</span>
          <span className="wg-path" title={grant.path}>
            {grant.path}
          </span>
          <button
            type="button"
            className="wg-ghost"
            aria-label={`${t('tab.revoke')} ${grant.tool} ${grant.path}`}
            onClick={() => { onRevoke(grant) }}
          >
            {t('tab.revoke')}
          </button>
        </div>
      ))}
    </div>
  )
}

/** Refresh icon. */
function RefreshIcon() {
  return (
    <svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
      <path d="M13 8a5 5 0 1 1-1.6-3.7" />
      <path d="M13 2.6V5.4h-2.8" />
    </svg>
  )
}

/** Download icon. */
function DownloadIcon() {
  return (
    <svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
      <path d="M8 2.5v7.2" />
      <path d="M5.2 7.1 8 9.9l2.8-2.8" />
      <path d="M3 12.5h10" />
    </svg>
  )
}

/** Props of the message strip under the header. */
export interface PanelMessagesProps {
  /** Failures, split by source so a poll cannot wipe an export failure. */
  readonly errors: PanelErrors
  /** Whether an export is running. */
  readonly exporting: boolean
  /** Unique calls fetched / total while an export runs; `null` before the first response. */
  readonly progress: { readonly done: number; readonly total: number } | null
  /** Last successful export summary. */
  readonly notice: string | null
  /** Locale lookup. */
  readonly t: (key: string) => string
  /** Abort the running export. */
  readonly onCancel?: () => void
  /** True when a previous audit snapshot is still on screen behind the failure. */
  readonly stale?: boolean
}

/**
 * The tab's message strip: read/export failures as alerts, then export progress or result.
 *
 * Kept as a pure component so the rendered output — in particular that an export failure is
 * its own alert, outside the polled read state — can be asserted without a browser. The live
 * region is always mounted, so screen readers hear text *updates* rather than a newly
 * inserted node being missed.
 * @param props - error slots, export state, progress and locale lookup.
 */
export function PanelMessages({ errors, exporting, progress, notice, t, onCancel, stale = false }: PanelMessagesProps) {
  const liveText = exporting
    ? progress === null ? t('tab.exporting') : fill(t('tab.exportProgress'), { done: progress.done, total: progress.total })
    : notice ?? ''
  return (
    <>
      <div className="wg-sr-only" role="status" aria-live="polite">
        {liveText}
      </div>
      {errors.load === null ? null : (
        <p className="wg-msg wg-msg-bad" role="alert">
          {stale ? `${t('tab.stale')} · ${errors.load}` : errors.load}
        </p>
      )}
      {errors.export === null ? null : (
        <p className="wg-msg wg-msg-bad" role="alert">
          {errors.export}
        </p>
      )}
      {errors.action === null ? null : (
        <p className="wg-msg wg-msg-bad" role="alert">
          {errors.action}
        </p>
      )}
      {exporting ? (
        <p className="wg-msg wg-exporting">
          <span>{liveText}</span>
          {onCancel === undefined ? null : (
            <button type="button" className="wg-ghost" onClick={onCancel}>
              {t('tab.cancelExport')}
            </button>
          )}
        </p>
      ) : notice === null ? null : <p className="wg-msg">{notice}</p>}
    </>
  )
}

/**
 * Render the audit trail for one session.
 * @param props - session id and locale lookup.
 */
export function Panel({ sessionId, t }: PanelProps) {
  const [entries, setEntries] = useState<readonly AuditEntry[] | null>(null)
  const [status, setStatus] = useState<StatusPayload | null>(null)
  const [errors, setErrors] = useState<PanelErrors>(PANEL_ERRORS_NONE)
  const [open, setOpen] = useState<string | null>(null)
  const [exporting, setExporting] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null)
  /** Aborts the running export; a cancelled export downloads nothing and reports no error. */
  const exportAbort = useRef<AbortController | null>(null)

  const load = useCallback(() => {
    const api = gateFace()
    if (api === null) {
      setErrors((current) => reportError(current, 'load', t('tab.noRemote')))
      return
    }
    if (sessionId === undefined || sessionId === '') {
      setErrors((current) => reportError(current, 'load', t('tab.noSession')))
      return
    }
    // Only the read slot: a poll must never hide an export failure the user has not seen.
    setErrors((current) => clearError(current, 'load'))
    void api.audit({ sessionId }).then(
      (result) => {
        if (result.ok) setEntries(result.value.entries)
        else setErrors((current) => reportError(current, 'load', result.error?.message ?? t('tab.error')))
      },
      (failure: unknown) => setErrors((current) => reportError(current, 'load', String((failure as Error)?.message ?? failure))),
    )
    void api.status({ sessionId }).then(
      (result) => {
        if (result.ok) setStatus(result.value)
      },
      () => undefined,
    )
  }, [sessionId, t])

  useEffect(() => {
    load()
    // The tab is kept mounted in the sidebar, so a one-shot load would freeze on the
    // `asked` row forever; poll while it is visible instead of requiring a manual refresh.
    const tick = (): void => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return
      load()
    }
    const timer = setInterval(tick, REFRESH_MS)
    return () => {
      clearInterval(timer)
    }
  }, [load])

  // Switching sessions must not carry the previous session's export result, failure or open
  // row into the new trail. Only a session change resets them; the 2s poll never does.
  useEffect(() => {
    setNotice(null)
    setOpen(null)
    setProgress(null)
    setErrors((current) => ({ ...PANEL_ERRORS_NONE, load: current.load }))
  }, [sessionId])

  /** Drop one remembered grant, then adopt the Host's remaining list. */
  const revoke = (grant: { tool: string; path: string }): void => {
    const api = gateFace()
    if (api === null || sessionId === undefined) return
    // A revoke failure gets its own slot: the poll must not clear what the user just did.
    setErrors((current) => clearError(current, 'action'))
    void api.revoke({ sessionId, tool: grant.tool, path: grant.path }).then(
      (result) => {
        if (!result.ok) {
          setErrors((current) => reportError(current, 'action', result.error?.message ?? t('tab.actionFailed')))
          return
        }
        setStatus((current) => (current === null ? current : { ...current, grants: result.value.grants }))
      },
      (failure: unknown) =>
        setErrors((current) => reportError(current, 'action', String((failure as Error)?.message ?? failure))),
    )
  }

  /** Stop the running export; the collected previews are discarded. */
  const cancelExport = (): void => {
    exportAbort.current?.abort()
  }

  /**
   * Download the trail: memory is all the Host keeps, so this is the only durable copy.
   * The captured diffs travel with it — an evidence file that says "this path was written"
   * but not "this is what changed" is not evidence. Previews are fetched a few at a time;
   * one that cannot be read leaves its entry in the export instead of failing the file.
   */
  const exportTrail = (): void => {
    // `aria-disabled` keeps the button focusable, so the guard has to hold for real: an empty
    // trail must not export an empty evidence file.
    if (entries === null || entries.length === 0 || typeof document === 'undefined' || exporting) return
    const api = gateFace()
    if (api === null) {
      setErrors((current) => reportError(current, 'export', t('tab.noRemote')))
      return
    }
    if (sessionId === undefined || sessionId === '') {
      setErrors((current) => reportError(current, 'export', t('tab.noSession')))
      return
    }
    setExporting(true)
    setNotice(null)
    setProgress(null)
    const controller = new AbortController()
    exportAbort.current = controller
    // Starting a new export is what clears the previous failure; polling never does.
    setErrors((current) => clearError(current, 'export'))
    void collectPreviews(entries, async (callId) => {
      const result = await api.detail({ callId })
      return result.ok ? result.value : null
    }, 4, {
      signal: controller.signal,
      onProgress: (done, total) => setProgress({ done, total }),
    })
      .then((previews) => {
        if (controller.signal.aborted) {
          setNotice(t('tab.exportCancelled'))
          return
        }
        const at = new Date()
        const payload = buildAuditExport({ sessionId, entries, previews, exportedAt: at.toISOString() })
        downloadJson(auditExportName(sessionId, at), payload)
        setNotice(fill(t('tab.exported'), { entries: payload.stats.entries, previews: payload.stats.previews }))
      })
      .catch(() => {
        if (!controller.signal.aborted) setErrors((current) => reportError(current, 'export', t('tab.exportFailed')))
      })
      .finally(() => {
        if (exportAbort.current === controller) exportAbort.current = null
        setProgress(null)
        setExporting(false)
      })
  }

  const line = statusLine(status, t)
  const grants = status?.grants ?? []
  const empty = entries !== null && entries.length === 0
  const newestFirst = entries === null ? [] : [...entries].reverse()
  const exportUnavailable = entries === null || entries.length === 0 || exporting
  const exportHint = exporting
    ? t('tab.exporting')
    : entries === null
      ? t('tab.export')
      : fill(t('tab.exportHint'), { entries: entries.length })

  return (
    <div className="wg-panel">
      <header className="wg-head">
        <h2 className="wg-title">{t('tab.auditHeading')}</h2>
        <div className="wg-actions">
          <button type="button" className="wg-icon" onClick={load} title={t('tab.refresh')} aria-label={t('tab.refresh')}>
            <RefreshIcon />
          </button>
          <button
            type="button"
            className="wg-icon"
            onClick={exportTrail}
            aria-disabled={exportUnavailable}
            title={exportHint}
            aria-label={exportHint}
            aria-busy={exporting}
          >
            <DownloadIcon />
          </button>
        </div>
      </header>

      <StatusBlock line={line} />

      <GrantList grants={grants} t={t} onRevoke={revoke} />

      <PanelMessages errors={errors} exporting={exporting} progress={progress} notice={notice} t={t} onCancel={cancelExport} stale={entries !== null} />

      {entries === null && errors.load === null ? (
        <p className="wg-msg" role="status">
          {t('tab.loading')}
        </p>
      ) : null}

      {empty && errors.load === null ? (
        <EmptyState t={t} />
      ) : null}

      {newestFirst.length === 0 ? null : (
        <>
          <div className="wg-label">
            <span>{t('tab.activity')}</span>
            <span className="wg-label-count">{entries?.length ?? 0}</span>
          </div>
          <ul className="wg-list">
            {newestFirst.map((entry, index) => {
              // Keyed by call id, not by `at`: settling an ask rewrites the time and must
              // not remount the row (which would drop focus from an open row).
              const key = entryKey(entry, index)
              const expandable = entry.callId !== undefined && entry.callId !== ''
              const expanded = expandable && open === entry.callId
              const detailId = entry.callId === undefined ? undefined : `wg-detail-${entry.callId}`
              const label = entry.files === undefined || entry.files.length === 0 ? entry.path : entry.files.join(', ')
              const body = (
                <>
                  <span className="wg-time">{clock(entry.at)}</span>
                  <span className="wg-body">
                    <span className="wg-tool">{entry.tool}</span>
                    {label === undefined ? null : (
                      <span className="wg-path" title={label}>
                        {label}
                      </span>
                    )}
                  </span>
                  <span className={`wg-outcome wg-out-${outcomeTone(entry.outcome)}`}>{t(`outcome.${entry.outcome}`)}</span>
                </>
              )
              return (
                <li
                  key={key}
                  className="wg-item"
                  // Escape anywhere in an expanded row (the row button, the diff region or a
                  // folding header) collapses it and returns focus to the row button.
                  onKeyDown={(event: ReactKeyboardEvent<HTMLLIElement>) => {
                    collapseRowOnEscape(event, expanded, () => setOpen(null))
                  }}
                >
                  {expandable ? (
                    <button
                      type="button"
                      className={`wg-row is-openable${expanded ? ' is-open' : ''}`}
                      aria-expanded={expanded}
                      aria-controls={detailId}
                      title={t(expanded ? 'tab.collapse' : 'tab.expand')}
                      onClick={() => {
                        setOpen(expanded ? null : (entry.callId as string))
                      }}
                    >
                      {body}
                      <span className={`wg-chev wg-row-chev${expanded ? '' : ' is-closed'}`} aria-hidden="true">
                        ▾
                      </span>
                    </button>
                  ) : (
                    <div className="wg-row">{body}</div>
                  )}
                  {expandable && detailId !== undefined ? (
                    <div className="wg-detail" id={detailId} role="region" aria-label={t('detail.title')} hidden={!expanded}>
                      {expanded && entry.reason !== undefined ? <p className="wg-msg">{entry.reason}</p> : null}
                      {expanded && entry.callId !== undefined ? <ApprovalDetail callId={entry.callId} t={t} /> : null}
                    </div>
                  ) : null}
                </li>
              )
            })}
          </ul>
        </>
      )}

      {entries !== null && entries.length >= AUDIT_ENTRY_CAP ? <div className="wg-foot">{t('tab.cap')}</div> : null}
    </div>
  )
}
