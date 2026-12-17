/**
 * The audit tab's error state, kept per source.
 *
 * A single `error` string was cleared at the start of every two-second poll, so an export
 * failure vanished before the user could read it. Reads and exports now own separate slots:
 * a background trail read clears only the read slot, while the export failure survives
 * until the next export attempt (or a successful one). Pure, so the polling/export
 * interaction is unit tested without a DOM.
 *
 * @module @jiyr0119/dsh-write-gate/client/panel-errors
 */

/** Where an error message came from. */
export type PanelErrorSource = 'load' | 'export' | 'action'

/** One slot per source; `null` means that source currently has nothing to report. */
export interface PanelErrors {
  /** Trail/status read or revoke failure. Cleared when the next read starts. */
  readonly load: string | null
  /** Export failure. Only the export action clears it, never a poll. */
  readonly export: string | null
  /** Revoke failure. Only the next revoke attempt clears it, never a poll. */
  readonly action: string | null
}

/** No error shown for either source. */
export const PANEL_ERRORS_NONE: PanelErrors = { load: null, export: null, action: null }

/**
 * Record one source's failure without disturbing the other source.
 * @param current - the current error pair.
 * @param source - which action failed.
 * @param message - user-facing message to show.
 */
export function reportError(current: PanelErrors, source: PanelErrorSource, message: string): PanelErrors {
  return current[source] === message ? current : { ...current, [source]: message }
}

/**
 * Clear one source's failure.
 * @param current - the current error pair.
 * @param source - the source being cleared; a poll clears `load`, never `export`.
 */
export function clearError(current: PanelErrors, source: PanelErrorSource): PanelErrors {
  return current[source] === null ? current : { ...current, [source]: null }
}
