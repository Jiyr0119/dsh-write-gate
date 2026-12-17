/**
 * The decision core: given one tool call and the policy, should the platform ask the
 * user before the tool body runs?
 *
 * Everything here is pure and imports nothing, so the policy (tool filter, path
 * allowlist, preview budget) is unit tested without Cordis, an agent, or a filesystem.
 *
 * @module @jiyr0119/dsh-write-gate/host/gate
 */
import { DEFAULT_DETAIL_CHARS, DEFAULT_PREVIEW_CHARS, DEFAULT_TOOLS } from '../shared'
import type { DegradedReason, GatePlan, GatePolicy } from '../shared'
import { parsePatchPaths, patchText } from './patch'

/** Input of one policy evaluation. */
export interface PlanGateInput {
  /** Tool being executed. */
  readonly tool: string
  /** Frozen tool arguments (`exec.arguments`). */
  readonly args: unknown
  /** Current policy. */
  readonly policy: GatePolicy
  /** Whether an approval channel and an agent exist to route the question to. */
  readonly canAsk: boolean
  /**
   * Why a prompt cannot reach the user, when that is known. Set together with
   * `canAsk: false` so a gated call returns a plan marked `degraded` instead of silently
   * vanishing; the caller then records the trail row and still allows the call.
   */
  readonly degraded?: DegradedReason
}

/** One settings-like value that may arrive as a plain value or a live getter. */
type Live<T> = T | { get(): T }

/** The plugin's resolved settings shape. */
export interface GateConfig {
  readonly enabled?: Live<boolean>
  readonly tools?: Live<readonly string[]>
  readonly allowPaths?: Live<readonly string[]>
  readonly previewChars?: Live<number>
  readonly detailChars?: Live<number>
  readonly rememberApprovals?: Live<boolean>
}

/** Normalize a settings field, falling back when the value is unusable. */
export function readSetting<T>(value: unknown, fallback: T, guard: (candidate: unknown) => candidate is T): T {
  let current: unknown = value
  if (current !== null && typeof current === 'object' && typeof (current as { get?: unknown }).get === 'function') {
    try {
      current = (current as { get(): unknown }).get()
    } catch {
      return fallback
    }
  }
  return guard(current) ? current : fallback
}

/** Resolve the full policy from a settings object. */
export function resolvePolicy(config: GateConfig): GatePolicy {
  return {
    enabled: readSetting(config.enabled, false, (value): value is boolean => typeof value === 'boolean'),
    tools: readSetting(config.tools, DEFAULT_TOOLS, (value): value is readonly string[] => Array.isArray(value) && value.every((entry) => typeof entry === 'string')),
    allowPaths: readSetting(config.allowPaths, [], (value): value is readonly string[] => Array.isArray(value) && value.every((entry) => typeof entry === 'string')),
    previewChars: readSetting(config.previewChars, DEFAULT_PREVIEW_CHARS, (value): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 80),
    detailChars: readSetting(config.detailChars, DEFAULT_DETAIL_CHARS, (value): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 400),
    rememberApprovals: readSetting(config.rememberApprovals, false, (value): value is boolean => typeof value === 'boolean'),
  }
}

/** Character budget for one preview body, clamped to a readable floor. */
export function previewBudget(policy: GatePolicy): number {
  return Math.max(80, Math.floor(policy.previewChars))
}

/** Character budget for the structured detail slot, clamped above the title budget. */
export function detailBudget(policy: GatePolicy): number {
  return Math.max(400, Math.floor(policy.detailChars))
}

/** Assert an object payload. */
function asRecord(value: unknown): Record<string, unknown> | null {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return null
  return value as Record<string, unknown>
}

/** Read a string field. */
function field(record: Record<string, unknown>, key: string): string | undefined {
  const value = record[key]
  return typeof value === 'string' && value !== '' ? value : undefined
}

/**
 * Convert a small glob (`**`, `*`, `?`) to an anchored RegExp.
 * @param pattern - glob pattern.
 */
export function globToRegExp(pattern: string): RegExp {
  let source = ''
  for (let index = 0; index < pattern.length; index += 1) {
    const char = pattern[index]
    if (char === '*') {
      if (pattern[index + 1] === '*') {
        index += 1
        // `**/` matches zero or more whole directories; it must not swallow a partial
        // segment, so `a/**/b` matches `a/b` and `a/x/b` but not `a/xb`.
        if (pattern[index + 1] === '/') {
          source += '(?:.*/)?'
          index += 1
        } else {
          source += '.*'
        }
      } else {
        source += '[^/]*'
      }
      continue
    }
    if (char === '?') {
      source += '[^/]'
      continue
    }
    source += char.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')
  }
  return new RegExp(`^${source}$`, 'u')
}

/**
 * Match a tool-supplied path against one allowlist pattern.
 *
 * Matching is suffix-friendly: `docs/**` matches `docs/a.md`, `./docs/a.md` and
 * `/repo/docs/a.md`, because the model may pass either a relative or an absolute path.
 * @param path - path from the tool input.
 * @param pattern - allowlist glob.
 */
export function matchPath(path: string, pattern: string): boolean {
  const normalized = path.replace(/\\/gu, '/').replace(/^\.\//u, '')
  // A traversing path may land outside the allowlisted subtree (`docs/../.env`), so it
  // never matches: the allowlist promises a directory, not a prefix of a longer path.
  if (normalized.split('/').includes('..')) return false
  const segments = normalized.split('/')
  const regex = globToRegExp(pattern)
  for (let index = 0; index < segments.length; index += 1) {
    if (regex.test(segments.slice(index).join('/'))) return true
  }
  return false
}

/** Line count the way `wc -l` reports it: a trailing newline does not add a line. */
function lineCount(text: string): number {
  if (text === '') return 0
  const parts = text.split('\n').length
  return text.endsWith('\n') ? parts - 1 : parts
}

/** Bytes of a UTF-8 string. */
function byteSize(text: string): number {
  return Buffer.byteLength(text, 'utf8')
}

/** Cut text to the preview budget, marking the cut. */
export function clip(text: string, budget: number): string {
  if (text.length <= budget) return text
  let cut = Math.max(0, budget - 1)
  // Never split a surrogate pair: half an emoji renders as a replacement character.
  if (cut > 0 && /[\uD800-\uDBFF]/u.test(text[cut - 1] ?? '')) cut -= 1
  return `${text.slice(0, cut)}…`
}

/** First lines of `text`, prefixed, within the character budget. */
function excerpt(text: string, prefix: string, budget: number): string {
  const lines = text.split('\n')
  const shown: string[] = []
  let used = 0
  for (const line of lines) {
    const rendered = `${prefix}${line}`
    if (used + rendered.length + 1 > budget) {
      shown.push('…')
      break
    }
    shown.push(rendered)
    used += rendered.length + 1
  }
  return shown.join('\n')
}

/** Build the bounded preview for one tool call. */
export function buildPreview(tool: string, args: Record<string, unknown>, budget: number): string {
  if (tool === 'write') {
    const content = typeof args.content === 'string' ? args.content : ''
    const lines = lineCount(content)
    return `+ content: ${String(lines)} lines, ${String(byteSize(content))} B\n${excerpt(content, '+ ', budget)}`
  }
  if (tool === 'edit') {
    const oldText = typeof args.old_string === 'string' ? args.old_string : ''
    const newText = typeof args.new_string === 'string' ? args.new_string : ''
    return `- ${String(lineCount(oldText))} lines → + ${String(lineCount(newText))} lines\n${excerpt(oldText, '- ', budget / 2)}\n${excerpt(newText, '+ ', budget / 2)}`
  }
  // `dsh-tool-fs` declares `apply_patch`'s patch text as `input`; `patch` stays accepted for
  // a plain host that still sends the older shape.
  const patch = patchText(args)
  if (patch !== undefined && patch !== '') return `patch: ${String(patch.split('\n').length)} lines\n${excerpt(patch, '', budget)}`
  return clip(JSON.stringify(args), budget)
}

/**
 * Decide whether this call needs the user's approval.
 * @param input - tool, arguments, policy and whether asking is possible.
 * @returns the plan to hand to the approval seam, or `null` to stand aside.
 */
export function planGate(input: PlanGateInput): GatePlan | null {
  const { tool, args, policy, canAsk, degraded } = input
  if (!policy.enabled) return null
  if (!policy.tools.includes(tool)) return null

  const record = asRecord(args) ?? {}
  const path = field(record, 'file_path')
  if (path !== undefined && policy.allowPaths.some((pattern) => matchPath(path, pattern))) return null

  // `apply_patch` carries no `file_path`; every path its headers name must be allowlisted.
  const patch = tool === 'apply_patch' ? patchText(record) : undefined
  const patchPaths = patch === undefined ? [] : parsePatchPaths(patch)
  if (
    patchPaths.length > 0 &&
    patchPaths.every((entry) => policy.allowPaths.some((pattern) => matchPath(entry, pattern)))
  ) {
    return null
  }

  // A structural "nobody can be asked" still yields a plan (marked degraded) when a degraded
  // reason is supplied; without one this keeps the historical "stand aside" behaviour.
  const unavailable = !canAsk
  if (unavailable && degraded === undefined) return null

  const budget = previewBudget(policy)
  const preview = buildPreview(tool, record, budget)
  const target = path === undefined ? '' : ` ${path}`
  const reason = `write-gate: ${tool}${target}`
  const files = patchPaths.length > 0 ? patchPaths : path === undefined ? undefined : [path]
  return {
    tool,
    ...(path === undefined ? {} : { path }),
    ...(files === undefined ? {} : { files }),
    reason,
    displayReason: `${reason}\n\n${preview}`,
    ...(unavailable && degraded !== undefined ? { degraded } : {}),
  }
}
