/**
 * The audit tab: what the gate asked in this session, how each ask ended, and why nothing
 * may be asking at all.
 *
 * The list refreshes itself while visible, an entry with a captured preview opens that diff
 * in place, and remembered grants can be revoked from here. Everything is in-memory on the
 * Host, so the JSON export is the only durable copy.
 *
 * @module @jiyr0119/dsh-write-gate/client/panel
 */
import { useCallback, useEffect, useState } from 'react'
import type { AuditEntry, StatusPayload } from '../shared'
import { ApprovalDetail } from './approval-detail'
import { gateFace } from './remote'

/** Colour per outcome, from the platform's semantic tokens. */
const OUTCOME_COLOR: Record<string, string> = {
  'asked': 'var(--dsw-alias-label-tertiary, #8a8f98)',
  'allowed-once': 'var(--dsw-alias-state-success, #2f9e44)',
  'rejected': 'var(--dsw-alias-state-error, #e03131)',
  'cancelled': 'var(--dsw-alias-state-warn, #b8860b)',
  'unavailable': 'var(--dsw-alias-label-tertiary, #8a8f98)',
  'remembered': 'var(--dsw-alias-label-secondary, #1c7ed6)',
}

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

/**
 * One-line answer to "why is nothing asking?", derived from the Host's own resolution.
 * @param status - gate state for the session.
 * @param t - locale lookup.
 */
function statusLine(status: StatusPayload | null, t: (key: string) => string): { text: string; tone: string } {
  if (status === null) return { text: t('status.unknown'), tone: 'var(--dsw-alias-label-tertiary, #8a8f98)' }
  if (!status.enabled) return { text: t('status.disabled'), tone: 'var(--dsw-alias-state-warn, #b8860b)' }
  if (status.policy === 'never') return { text: t('status.never'), tone: 'var(--dsw-alias-state-warn, #b8860b)' }
  if (!status.canPrompt) return { text: t('status.idle'), tone: 'var(--dsw-alias-label-tertiary, #8a8f98)' }
  return { text: t('status.ready'), tone: 'var(--dsw-alias-state-success, #2f9e44)' }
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
    setTimeout(() => { URL.revokeObjectURL(url) }, 1000)
  }

  const line = statusLine(status, t)
  const grants = status?.grants ?? []

  const header = (
    <div style={{ padding: '8px 12px' }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
        <strong style={{ fontSize: 13 }}>{t('tab.title')}</strong>
        <span style={{ display: 'flex', gap: 6 }}>
          <button
            type="button"
            onClick={exportTrail}
            disabled={entries === null || entries.length === 0}
            style={{ fontSize: 12, padding: '2px 8px', borderRadius: 6, border: '1px solid currentColor', background: 'transparent', color: 'inherit', cursor: 'pointer', opacity: entries === null || entries.length === 0 ? 0.5 : 1 }}
          >
            {t('tab.export')}
          </button>
          <button
            type="button"
            onClick={load}
            style={{ fontSize: 12, padding: '2px 8px', borderRadius: 6, border: '1px solid currentColor', background: 'transparent', color: 'inherit', cursor: 'pointer' }}
          >
            {t('tab.refresh')}
          </button>
        </span>
      </div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 4, fontSize: 12, color: line.tone }}>
        <span aria-hidden="true">●</span>
        <span>{line.text}</span>
      </div>
    </div>
  )

  const grantBlock = grants.length === 0 ? null : (
    <div style={{ padding: '0 12px 6px', fontSize: 12 }}>
      <div style={{ opacity: 0.7, marginBottom: 2 }}>{t('tab.grants').replace('{n}', String(grants.length))}</div>
      {grants.map((grant) => (
        <div key={`${grant.tool}\u0000${grant.path}`} style={{ display: 'flex', alignItems: 'baseline', gap: 8, padding: '2px 0' }}>
          <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            <span style={{ opacity: 0.75 }}>{grant.tool}</span> {grant.path}
          </span>
          <button
            type="button"
            onClick={() => { revoke(grant) }}
            style={{ fontSize: 12, padding: '1px 6px', borderRadius: 6, border: '1px solid currentColor', background: 'transparent', color: 'inherit', cursor: 'pointer' }}
          >
            {t('tab.revoke')}
          </button>
        </div>
      ))}
    </div>
  )

  if (error !== null) {
    return (
      <div>
        {header}
        <p style={{ padding: '0 12px 12px', fontSize: 12, opacity: 0.75 }}>{error}</p>
      </div>
    )
  }
  if (entries === null) {
    return (
      <div>
        {header}
        <p style={{ padding: '0 12px 12px', fontSize: 12, opacity: 0.6 }}>…</p>
      </div>
    )
  }
  if (entries.length === 0) {
    return (
      <div>
        {header}
        {grantBlock}
        <p style={{ padding: '0 12px 12px', fontSize: 12, opacity: 0.6 }}>{t('tab.empty')}</p>
      </div>
    )
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', minHeight: 0, height: '100%' }}>
      {header}
      {grantBlock}
      {entries.length >= ENTRY_CAP ? (
        <p style={{ margin: 0, padding: '0 12px 6px', fontSize: 11, opacity: 0.6 }}>{t('tab.cap')}</p>
      ) : null}
      <ul style={{ listStyle: 'none', margin: 0, padding: '0 8px 12px', overflow: 'auto', fontSize: 12 }}>
        {[...entries].reverse().map((entry, index) => {
          const key = `${String(entry.at)}-${entry.callId ?? String(index)}`
          const expandable = entry.callId !== undefined && entry.callId !== ''
          const expanded = expandable && open === entry.callId
          const label = entry.files === undefined || entry.files.length === 0 ? entry.path : entry.files.join(', ')
          return (
            <li key={key} style={{ borderBottom: '1px solid var(--dsw-alias-border-l3, rgba(128,128,128,0.15))' }}>
              <div
                role={expandable ? 'button' : undefined}
                tabIndex={expandable ? 0 : undefined}
                aria-expanded={expandable ? expanded : undefined}
                {...(expandable ? { 'aria-controls': `audit-detail-${key}` } : {})}
                onClick={expandable ? () => setOpen(expanded ? null : (entry.callId as string)) : undefined}
                onKeyDown={expandable
                  ? (event) => {
                      if (event.key === 'Enter' || event.key === ' ') {
                        event.preventDefault()
                        setOpen(expanded ? null : (entry.callId as string))
                      }
                    }
                  : undefined}
                style={{
                  display: 'grid',
                  gridTemplateColumns: '58px 1fr auto',
                  gap: 8,
                  alignItems: 'baseline',
                  padding: '4px 4px',
                  cursor: expandable ? 'pointer' : 'default',
                }}
                title={expandable ? t(expanded ? 'tab.collapse' : 'tab.expand') : undefined}
              >
                <span style={{ opacity: 0.6, fontVariantNumeric: 'tabular-nums' }}>{clock(entry.at)}</span>
                <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  <span aria-hidden="true" style={{ opacity: expandable ? 0.7 : 0, marginRight: 4 }}>{expanded ? '▾' : '▸'}</span>
                  <span style={{ opacity: 0.75 }}>{entry.tool}</span>
                  {label === undefined ? null : <span style={{ opacity: 0.55 }}> {label}</span>}
                </span>
                <span style={{ color: OUTCOME_COLOR[entry.outcome] ?? 'inherit', whiteSpace: 'nowrap' }}>{t(`outcome.${entry.outcome}`)}</span>
              </div>
              {expanded && entry.callId !== undefined ? (
                <div id={`audit-detail-${key}`} role="region" style={{ padding: '0 4px 8px' }}>
                  <ApprovalDetail callId={entry.callId} t={t} />
                </div>
              ) : null}
            </li>
          )
        })}
      </ul>
    </div>
  )
}
