/**
 * The row's own configuration page: the only place a user can flip `enabled` without
 * editing the profile patch by hand.
 *
 * Values are read and written through the platform's `configForms` service, which persists
 * volatile fields into the profile's Cordis patch. Every write is revision-fenced by the
 * platform, so a concurrent edit is refused rather than clobbered.
 *
 * @module @jiyr0119/dsh-write-gate/client/config-panel
 */

import { useEffect, useState } from 'react'

/** Sync state of one settings namespace, as `configForms` reports it. */
export interface ConfigSnapshot {
  /** `loading` until the first accepted section, `ready` once it stands, `unavailable` if not served. */
  readonly status: 'loading' | 'ready' | 'unavailable'
  /** Last accepted, schema-resolved section. */
  readonly value: unknown
  /** Whether the Host accepts writes. */
  readonly writable: boolean
  /** Namespace revision fencing the next write. */
  readonly revision: number | undefined
}

/** The slice of the platform's `ConfigForm` this page uses. */
export interface ConfigFormFace {
  getSnapshot(): ConfigSnapshot
  subscribe(listener: () => void): () => void
  set(field: string, value: unknown): Promise<boolean>
}

/** Props handed in by the Plugins page. */
export interface ConfigPanelProps {
  /** Locale lookup. */
  t: (key: string) => string
  /** `summary` renders the row's one-liner, `page` the form. */
  view?: 'page' | 'summary'
  /** The namespace form, when the Host serves one. */
  form?: ConfigFormFace
}

/** Read one field out of a section snapshot. */
function field(snapshot: ConfigSnapshot, name: string): unknown {
  const value = snapshot.value
  return value !== null && typeof value === 'object' ? (value as Record<string, unknown>)[name] : undefined
}

/** Subscribe to a form snapshot. */
function useConfig(snapshot: ConfigSnapshot, form: ConfigFormFace | undefined): ConfigSnapshot {
  const [current, setCurrent] = useState(snapshot)
  useEffect(() => {
    if (form === undefined) return
    setCurrent(form.getSnapshot())
    return form.subscribe(() => {
      setCurrent(form.getSnapshot())
    })
  }, [form])
  return current
}

/**
 * Render the row's settings.
 * @param props - locale lookup, requested view, and the namespace form.
 */
export function ConfigPanel({ t, view, form }: ConfigPanelProps) {
  const initial = form === undefined
    ? { status: 'unavailable' as const, value: undefined, writable: false, revision: undefined }
    : form.getSnapshot()
  const snapshot = useConfig(initial, form)
  const [failure, setFailure] = useState<string | null>(null)

  if (view === 'summary') return <span>{t('config.summary')}</span>
  if (snapshot.status === 'loading') return <p style={{ font: 'inherit', opacity: 0.7 }}>…</p>
  if (snapshot.status === 'unavailable' || form === undefined) {
    return <p style={{ font: 'inherit', opacity: 0.75 }}>{t('config.unavailable')}</p>
  }

  const disabled = !snapshot.writable
  const write = (name: string, value: unknown): void => {
    setFailure(null)
    void form.set(name, value).then(
      (accepted) => {
        if (!accepted) setFailure(t('config.failed'))
      },
      (error: unknown) => setFailure(String((error as Error)?.message ?? error)),
    )
  }

  const checkbox = (name: string, label: string, hint: string, value: boolean) => (
    <label style={{ display: 'flex', gap: 8, alignItems: 'flex-start', padding: '6px 0', cursor: disabled ? 'default' : 'pointer' }}>
      <input
        type="checkbox"
        checked={value}
        disabled={disabled}
        onChange={(event) => {
          write(name, event.target.checked)
        }}
        style={{ marginTop: 3 }}
      />
      <span>
        <span style={{ display: 'block' }}>{label}</span>
        <span style={{ display: 'block', fontSize: 12, color: 'var(--dsw-alias-label-tertiary, inherit)' }}>{hint}</span>
      </span>
    </label>
  )

  const number = (name: string, label: string, hint: string, value: number, min: number, max: number) => (
    <label style={{ display: 'flex', flexDirection: 'column', gap: 4, padding: '6px 0' }}>
      <span>{label}</span>
      <input
        type="number"
        defaultValue={value}
        min={min}
        max={max}
        disabled={disabled}
        onBlur={(event) => {
          const next = Number(event.target.value)
          if (!Number.isFinite(next) || next < min || next > max) {
            setFailure(t('config.invalid'))
            return
          }
          if (next !== value) write(name, next)
        }}
        style={{ width: 120, padding: '4px 6px', borderRadius: 4, border: '1px solid var(--dsw-alias-border-l3, rgba(128,128,128,0.4))', background: 'transparent', color: 'inherit' }}
      />
      <span style={{ fontSize: 12, color: 'var(--dsw-alias-label-tertiary, inherit)' }}>{hint}</span>
    </label>
  )

  return (
    <div style={{ display: 'flex', flexDirection: 'column', maxWidth: 560, fontSize: 13 }}>
      {checkbox('enabled', t('config.enabled'), t('config.enabledHint'), field(snapshot, 'enabled') === true)}
      {checkbox('rememberApprovals', t('config.remember'), t('config.rememberHint'), field(snapshot, 'rememberApprovals') === true)}
      {number('previewChars', t('config.previewChars'), t('config.previewCharsHint'), Number(field(snapshot, 'previewChars') ?? 400), 80, 4000)}
      {number('detailChars', t('config.detailChars'), t('config.detailCharsHint'), Number(field(snapshot, 'detailChars') ?? 4000), 400, 20000)}
      <p style={{ margin: '8px 0 0', fontSize: 12, color: 'var(--dsw-alias-label-tertiary, inherit)' }}>{t('config.note')}</p>
      {disabled ? <p style={{ margin: '6px 0 0', fontSize: 12 }}>{t('config.readonly')}</p> : null}
      {failure === null ? null : <p style={{ margin: '6px 0 0', fontSize: 12, color: 'var(--dsw-alias-state-error, #e03131)' }}>{failure}</p>}
    </div>
  )
}
