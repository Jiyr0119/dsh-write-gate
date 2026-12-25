/**
 * The row's own configuration page: the only place a user can flip `enabled` without
 * editing the profile patch by hand.
 *
 * Values are read and written through the platform's `configForms` service, which persists
 * volatile fields into the profile's Cordis patch. Every write is revision-fenced by the
 * platform, so a concurrent edit is refused rather than clobbered.
 *
 * The form is split into a pure `ConfigPanelView` (so loading/error/invalid markup can be
 * asserted without a browser) and the stateful wrapper that talks to `configForms`.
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

/**
 * Whether a value is really a `configForms` face.
 *
 * The Plugins page also passes a `form` in its owner props (`ConfigPageForm`, a different
 * shape), so a wiring mistake can hand this component something that looks like a form but
 * has no `getSnapshot`. Rendering a read-only fallback beats throwing `getSnapshot is not a
 * function` and blanking the page.
 * @param value - candidate form face.
 * @returns true only for an object exposing all three methods this page calls.
 */
export function isConfigFormFace(value: unknown): value is ConfigFormFace {
  if (value === null || typeof value !== 'object') return false
  const face = value as Partial<Record<keyof ConfigFormFace, unknown>>
  return typeof face.getSnapshot === 'function'
    && typeof face.subscribe === 'function'
    && typeof face.set === 'function'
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

/** Numeric ranges the form accepts; mirrors the Host schema. */
const RANGES: Readonly<Record<string, readonly [number, number]>> = {
  previewChars: [80, 4000],
  detailChars: [400, 20000],
}

/** DOM id for one field's hint. */
function hintId(name: string): string {
  return `wg-${name}-hint`
}

/** DOM id for one field's validation error. */
function errorId(name: string): string {
  return `wg-${name}-error`
}

/** This plugin's GitHub repository, the destination of the Star CTA. */
const STAR_REPO_URL = 'https://github.com/Jiyr0119/dsh-write-gate'

/**
 * The standalone "give a Star" prompt at the bottom of the settings page.
 *
 * A plain external link: clicking it sends no request, writes no file and reaches no
 * Remote. It is rendered outside the form so the form's width and gap do not box it in,
 * and stays available in loading, unavailable and read-only states.
 * @param props - locale lookup.
 */
function StarSection({ t }: { readonly t: (key: string) => string }) {
  return (
    <div className="wg-star-section">
      <div className="wg-star-row">
        <span className="wg-star-label">{t('star.ask')}</span>
        <a
          className="wg-star-link"
          href={STAR_REPO_URL}
          target="_blank"
          rel="noreferrer"
        >
          {t('star.cta')}
        </a>
      </div>
    </div>
  )
}

/** Props of the pure settings form. */
export interface ConfigPanelViewProps {
  /** Current namespace snapshot. */
  readonly snapshot: ConfigSnapshot
  /** Locale lookup. */
  readonly t: (key: string) => string
  /** Last write failure, or `null`. */
  readonly failure: string | null
  /** Last save confirmation for the polite live region. */
  readonly notice: string | null
  /** Per-field validation message, keyed by field name. */
  readonly invalid: Readonly<Record<string, string | null>>
  /** Toggle one checkbox. */
  readonly onToggle: (name: string, value: boolean) => void
  /** Commit one numeric field from its raw input value. */
  readonly onNumber: (name: string, raw: string) => void
}

/**
 * Render the settings form from a snapshot plus its error/validation state.
 *
 * Accessibility contract: loading is a `role="status"` region, a failed write is a
 * `role="alert"`, an out-of-range number carries `aria-invalid` + `aria-describedby` pointing
 * at its hint and error text, and the save confirmation is announced politely. The
 * standalone Star prompt follows the form (or the status message when there is no form),
 * so it is never inside the save/error flow.
 * @param props - snapshot, messages, per-field errors and write callbacks.
 */
export function ConfigPanelView({ snapshot, t, failure, notice, invalid, onToggle, onNumber }: ConfigPanelViewProps) {
  if (snapshot.status === 'loading') {
    return (
      <>
        <p className="wg-msg" role="status" aria-live="polite">
          {t('config.loading')}
        </p>
        <StarSection t={t} />
      </>
    )
  }
  if (snapshot.status === 'unavailable') {
    return (
      <>
        <p className="wg-msg">{t('config.unavailable')}</p>
        <StarSection t={t} />
      </>
    )
  }

  const disabled = !snapshot.writable

  const checkbox = (name: string, label: string, hint: string, value: boolean) => (
    <div className="wg-field">
      <label className="wg-check">
        <input
          type="checkbox"
          className="wg-check-input"
          checked={value}
          disabled={disabled}
          onChange={(event) => {
            onToggle(name, event.target.checked)
          }}
        />
        <span>
          <span className="wg-field-title">{label}</span>
          <span className="wg-field-hint">{hint}</span>
        </span>
      </label>
    </div>
  )

  const number = (name: string, label: string, hint: string, value: number, min: number, max: number) => {
    const message = invalid[name] ?? null
    return (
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
              aria-invalid={message === null ? undefined : true}
              aria-describedby={message === null ? hintId(name) : `${hintId(name)} ${errorId(name)}`}
              onBlur={(event) => {
                onNumber(name, event.target.value)
              }}
            />
          </span>
          <span className="wg-field-hint" id={hintId(name)}>
            {hint}
          </span>
          {message === null ? null : (
            <span className="wg-field-error" id={errorId(name)} role="alert">
              {message}
            </span>
          )}
        </label>
      </div>
    )
  }

  return (
    <>
      <div className="wg-form">
        <p className="wg-note" style={{ marginTop: 0 }}>
          {t('config.autosave')}
        </p>
        {checkbox('enabled', t('config.enabled'), t('config.enabledHint'), field(snapshot, 'enabled') === true)}
        {checkbox('rememberApprovals', t('config.remember'), t('config.rememberHint'), field(snapshot, 'rememberApprovals') === true)}
        {number('previewChars', t('config.previewChars'), t('config.previewCharsHint'), Number(field(snapshot, 'previewChars') ?? 400), 80, 4000)}
        {number('detailChars', t('config.detailChars'), t('config.detailCharsHint'), Number(field(snapshot, 'detailChars') ?? 4000), 400, 20000)}
        <p className="wg-note">{t('config.note')}</p>
        {disabled ? <p className="wg-note">{t('config.readonly')}</p> : null}
        {/* Always mounted: a live region must exist before its text changes to be announced. */}
        <div className="wg-sr-only" role="status" aria-live="polite">
          {notice ?? ''}
        </div>
        {failure === null ? null : (
          <p className="wg-msg wg-msg-bad" role="alert">
            {failure}
          </p>
        )}
      </div>
      <StarSection t={t} />
    </>
  )
}

/**
 * Render the row's settings.
 * @param props - locale lookup, requested view, and the namespace form.
 */
export function ConfigPanel({ t, view, form }: ConfigPanelProps) {
  // The owner props also carry a `form` (`ConfigPageForm`) in some compositions; never call
  // into a value that only looks like our `configForms` face.
  const face = isConfigFormFace(form) ? form : undefined
  const initial = face === undefined
    ? { status: 'unavailable' as const, value: undefined, writable: false, revision: undefined }
    : face.getSnapshot()
  const snapshot = useConfig(initial, face)
  const [failure, setFailure] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [invalid, setInvalid] = useState<Readonly<Record<string, string | null>>>({})

  if (view === 'summary') return <span>{t('config.summary')}</span>
  // Read-only degradation: no writable form to drive, so say the namespace is not served
  // instead of throwing out of the render (which would blank the Plugins page).
  if (face === undefined) {
    return (
      <>
        <p className="wg-msg">{t('config.unavailable')}</p>
        <StarSection t={t} />
      </>
    )
  }

  const write = (name: string, value: unknown): void => {
    setFailure(null)
    setNotice(null)
    void face.set(name, value).then(
      (accepted) => {
        if (accepted) {
          setInvalid((current) => ({ ...current, [name]: null }))
          setNotice(t('config.saved'))
          return
        }
        setFailure(t('config.failed'))
      },
      (error: unknown) => {
        setFailure(String((error as Error)?.message ?? error))
      },
    )
  }

  const onToggle = (name: string, value: boolean): void => {
    setInvalid((current) => ({ ...current, [name]: null }))
    write(name, value)
  }

  const onNumber = (name: string, raw: string): void => {
    const bounds = RANGES[name] ?? [0, Number.POSITIVE_INFINITY]
    const next = Number(raw)
    if (!Number.isFinite(next) || next < bounds[0] || next > bounds[1]) {
      setInvalid((current) => ({ ...current, [name]: t('config.invalid') }))
      return
    }
    write(name, next)
  }

  return (
    <ConfigPanelView
      snapshot={snapshot}
      t={t}
      failure={failure}
      notice={notice}
      invalid={invalid}
      onToggle={onToggle}
      onNumber={onNumber}
    />
  )
}
