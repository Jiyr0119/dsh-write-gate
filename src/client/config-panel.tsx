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
  if (snapshot.status === 'loading') return <p className="wg-msg">…</p>
  if (snapshot.status === 'unavailable' || form === undefined) return <p className="wg-msg">{t('config.unavailable')}</p>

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
    <div className="wg-field">
      <label className="wg-check">
        <input
          type="checkbox"
          className="wg-check-input"
          checked={value}
          disabled={disabled}
          onChange={(event) => {
            write(name, event.target.checked)
          }}
        />
        <span>
          <span className="wg-field-title">{label}</span>
          <span className="wg-field-hint">{hint}</span>
        </span>
      </label>
    </div>
  )

  const number = (name: string, label: string, hint: string, value: number, min: number, max: number) => (
    <div className="wg-field">
      <label>
        <span className="wg-field-title">{label}</span>
        <span className="wg-number-row">
          <input
            type="number"
            className="wg-input"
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
          />
        </span>
        <span className="wg-field-hint">{hint}</span>
      </label>
    </div>
  )

  return (
    <div className="wg-form">
      <p className="wg-note" style={{ marginTop: 0 }}>{t('config.autosave')}</p>
      {checkbox('enabled', t('config.enabled'), t('config.enabledHint'), field(snapshot, 'enabled') === true)}
      {checkbox('rememberApprovals', t('config.remember'), t('config.rememberHint'), field(snapshot, 'rememberApprovals') === true)}
      {number('previewChars', t('config.previewChars'), t('config.previewCharsHint'), Number(field(snapshot, 'previewChars') ?? 400), 80, 4000)}
      {number('detailChars', t('config.detailChars'), t('config.detailCharsHint'), Number(field(snapshot, 'detailChars') ?? 4000), 400, 20000)}
      <p className="wg-note">{t('config.note')}</p>
      {disabled ? <p className="wg-note">{t('config.readonly')}</p> : null}
      {failure === null ? null : <p className="wg-msg wg-msg-bad">{failure}</p>}
    </div>
  )
}
