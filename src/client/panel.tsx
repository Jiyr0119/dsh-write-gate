/**
 * The audit tab: what the gate asked in this session and how each ask ended.
 * @module @jiyr0119/dsh-write-gate/client/panel
 */
import { useCallback, useEffect, useState } from 'react'
import type { AuditEntry } from '../shared'
import { gateFace } from './remote'

/** Colour per outcome, so a rejected write stands out in the list. */
const OUTCOME_COLOR: Record<string, string> = {
  'asked': '#8a8f98',
  'allowed-once': '#2f9e44',
  'rejected': '#e03131',
  'cancelled': '#b8860b',
  'unavailable': '#8a8f98',
  'remembered': '#1c7ed6',
}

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
 * Render the audit trail for one session.
 * @param props - session id and locale lookup.
 */
export function Panel({ sessionId, t }: PanelProps) {
  const [entries, setEntries] = useState<readonly AuditEntry[] | null>(null)
  const [error, setError] = useState<string | null>(null)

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
  }, [sessionId, t])

  useEffect(() => {
    load()
  }, [load])

  const header = (
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '8px 12px' }}>
      <strong style={{ fontSize: 13 }}>{t('tab.title')}</strong>
      <button
        type="button"
        onClick={load}
        style={{ fontSize: 12, padding: '2px 8px', borderRadius: 6, border: '1px solid currentColor', background: 'transparent', color: 'inherit', cursor: 'pointer' }}
      >
        {t('tab.refresh')}
      </button>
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
        <p style={{ padding: '0 12px 12px', fontSize: 12, opacity: 0.6 }}>{t('tab.empty')}</p>
      </div>
    )
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', minHeight: 0, height: '100%' }}>
      {header}
      <ul style={{ listStyle: 'none', margin: 0, padding: '0 8px 12px', overflow: 'auto', fontSize: 12 }}>
        {[...entries].reverse().map((entry, index) => (
          <li
            key={`${String(entry.at)}-${String(index)}`}
            style={{ display: 'grid', gridTemplateColumns: '58px 1fr auto', gap: 8, alignItems: 'baseline', padding: '4px 4px', borderBottom: '1px solid rgba(128,128,128,0.15)' }}
          >
            <span style={{ opacity: 0.6, fontVariantNumeric: 'tabular-nums' }}>{clock(entry.at)}</span>
            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              <span style={{ opacity: 0.75 }}>{entry.tool}</span>
              {entry.path === undefined ? null : <span style={{ opacity: 0.55 }}> {entry.path}</span>}
            </span>
            <span style={{ color: OUTCOME_COLOR[entry.outcome] ?? 'inherit', whiteSpace: 'nowrap' }}>{t(`outcome.${entry.outcome}`)}</span>
          </li>
        ))}
      </ul>
    </div>
  )
}
