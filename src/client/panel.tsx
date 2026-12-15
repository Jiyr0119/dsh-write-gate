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
import { useCallback, useEffect, useState } from 'react'
import type { AuditEntry, StatusPayload } from '../shared'
import { ApprovalDetail } from './approval-detail'
import { gateFace } from './remote'
import { outcomeTone } from './ui'

/** How often the open tab re-reads the trail; the Host keeps it in memory only. */
const REFRESH_MS = 2000

/** Entries kept per session by the Host; the tab says so when it is looking at a full page. */
const ENTRY_CAP = 200

/** Format one timestamp as a short wall clock. */
function clock(at: number): string {
  const date = new Date(at)
  const pad = (value: number): string => String(value).padStart(2, '0')
  return `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
}

/** Props handed in by the tab body slot. */
export interface PanelProps {
  /** Session being shown. */
  sessionId?: string
  /** Locale lookup. */
  t: (key: string) => string
}

/** Title, explanation and tone of the status block. */
interface StatusLine {
  readonly tone: 'ready' | 'warn' | 'off'
  readonly title: string
  readonly note: string
}

/**
 * One-line answer to "why is nothing asking?", derived from the Host's own resolution.
 * @param status - gate state for the session.
 * @param t - locale lookup.
 */
function statusLine(status: StatusPayload | null, t: (key: string) => string): StatusLine {
  if (status === null) return { tone: 'off', title: t('status.unknownTitle'), note: '' }
  if (!status.enabled) return { tone: 'off', title: t('status.disabledTitle'), note: t('status.disabledNote') }
  if (status.policy === 'never') return { tone: 'warn', title: t('status.neverTitle'), note: t('status.neverNote') }
  if (!status.canPrompt) return { tone: 'off', title: t('status.idleTitle'), note: t('status.idleNote') }
  return { tone: 'ready', title: t('status.readyTitle'), note: t('status.readyNote') }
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

/**
 * Render the audit trail for one session.
 * @param props - session id and locale lookup.
 */
export function Panel({ sessionId, t }: PanelProps) {
  const [entries, setEntries] = useState<readonly AuditEntry[] | null>(null)
  const [status, setStatus] = useState<StatusPayload | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [open, setOpen] = useState<string | null>(null)

  const load = useCallback(() => {
    const api = gateFace()
    if (api === null) {
      setError(t('tab.noRemote'))
      return
    }
    if (sessionId === undefined || sessionId === '') {
      setError(t('tab.noSession'))
      return
    }
    setError(null)
    void api.audit({ sessionId }).then(
      (result) => {
        if (result.ok) setEntries(result.value.entries)
        else setError(result.error?.message ?? t('tab.error'))
      },
      (failure: unknown) => setError(String((failure as Error)?.message ?? failure)),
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

  /** Drop one remembered grant, then adopt the Host's remaining list. */
  const revoke = (grant: { tool: string; path: string }): void => {
    const api = gateFace()
    if (api === null || sessionId === undefined) return
    void api.revoke({ sessionId, tool: grant.tool, path: grant.path }).then(
      (result) => {
        if (!result.ok) {
          setError(result.error?.message ?? t('tab.error'))
          return
        }
        setStatus((current) => (current === null ? current : { ...current, grants: result.value.grants }))
      },
      (failure: unknown) => setError(String((failure as Error)?.message ?? failure)),
    )
  }

  /** Download the trail: memory is all the Host keeps, so this is the only durable copy. */
  const exportTrail = (): void => {
    if (entries === null || typeof document === 'undefined') return
    const payload = {
      sessionId,
      exportedAt: new Date().toISOString(),
      entries: [...entries].reverse(),
    }
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = `write-gate-audit-${String(sessionId ?? 'session').slice(0, 8)}.json`
    link.click()
    setTimeout(() => {
      URL.revokeObjectURL(url)
    }, 1000)
  }

  const line = statusLine(status, t)
  const grants = status?.grants ?? []
  const empty = entries !== null && entries.length === 0
  const newestFirst = entries === null ? [] : [...entries].reverse()

  return (
    <div className="wg-panel">
      <header className="wg-head">
        <h2 className="wg-title">{t('tab.title')}</h2>
        <div className="wg-actions">
          <button type="button" className="wg-icon" onClick={load} title={t('tab.refresh')} aria-label={t('tab.refresh')}>
            <RefreshIcon />
          </button>
          <button
            type="button"
            className="wg-icon"
            onClick={exportTrail}
            disabled={entries === null || entries.length === 0}
            title={t('tab.export')}
            aria-label={t('tab.export')}
          >
            <DownloadIcon />
          </button>
        </div>
      </header>

      <div className={`wg-status wg-tone-${line.tone}`} role="status">
        <span className="wg-dot" aria-hidden="true" />
        <div>
          <div className="wg-status-title">{line.title}</div>
          {line.note === '' ? null : <div className="wg-status-note">{line.note}</div>}
        </div>
      </div>

      {grants.length === 0 ? null : (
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
              <button type="button" className="wg-ghost" onClick={() => { revoke(grant) }}>
                {t('tab.revoke')}
              </button>
            </div>
          ))}
        </div>
      )}

      {error !== null ? <p className="wg-msg wg-msg-bad">{error}</p> : null}

      {entries === null && error === null ? <p className="wg-msg">…</p> : null}

      {empty && error === null ? (
        <div className="wg-empty">
          <div className="wg-empty-title">{t('tab.emptyTitle')}</div>
          <div className="wg-empty-note">{t('tab.emptyNote')}</div>
        </div>
      ) : null}

      {newestFirst.length === 0 ? null : (
        <>
          <div className="wg-label">
            <span>{t('tab.activity')}</span>
            <span className="wg-label-count">{entries?.length ?? 0}</span>
          </div>
          <ul className="wg-list">
            {newestFirst.map((entry, index) => {
              const key = `${String(entry.at)}-${entry.callId ?? String(index)}`
              const expandable = entry.callId !== undefined && entry.callId !== ''
              const expanded = expandable && open === entry.callId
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
                <li key={key} className="wg-item">
                  {expandable ? (
                    <button
                      type="button"
                      className={`wg-row is-openable${expanded ? ' is-open' : ''}`}
                      aria-expanded={expanded}
                      aria-controls={`wg-detail-${key}`}
                      title={t(expanded ? 'tab.collapse' : 'tab.expand')}
                      onClick={() => {
                        setOpen(expanded ? null : (entry.callId as string))
                      }}
                    >
                      {body}
                    </button>
                  ) : (
                    <div className="wg-row">{body}</div>
                  )}
                  {expanded && entry.callId !== undefined ? (
                    <div className="wg-detail" id={`wg-detail-${key}`} role="region">
                      <ApprovalDetail callId={entry.callId} t={t} />
                    </div>
                  ) : null}
                </li>
              )
            })}
          </ul>
        </>
      )}

      {entries !== null && entries.length >= ENTRY_CAP ? <div className="wg-foot">{t('tab.cap')}</div> : null}
    </div>
  )
}
