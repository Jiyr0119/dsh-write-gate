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

/** Resolved gate policy. */
export interface GatePolicy {
  /** Master switch; off by default so installing cannot block a session. */
  readonly enabled: boolean
  /** Tool names that require approval. */
  readonly tools: readonly string[]
  /** Path globs that are allowed without asking. */
  readonly allowPaths: readonly string[]
  /** Character budget for the preview embedded in the approval reason. */
  readonly previewChars: number
}

/** What the listener should do with one call. */
export interface GatePlan {
  /** Tool name. */
  readonly tool: string
  /** Target path when the tool input carries `file_path`. */
  readonly path?: string
  /** Short machine-readable reason (also logged and shown in the approval strip). */
  readonly reason: string
  /** User-facing text: reason plus the bounded preview. */
  readonly displayReason: string
}
