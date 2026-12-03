/**
 * Enrich the approval preview with a real diff.
 *
 * The Host adapter supplies a `PreviewReader` over `ctx.fs`; this module decides what is
 * worth reading, applies the intended change, and renders a bounded unified diff. Every
 * failure path returns `null` so the caller keeps the cheap preview: an unreadable,
 * oversized, binary, or slow file must never turn a write into a failed approval.
 *
 * Pure apart from the injected reader, so it is unit tested with a fake port.
 *
 * @module @jiyr0119/dsh-write-gate/host/enrich
 */
import type { PreviewDetail } from '../shared'
import { diffHunks, renderHunks } from './diff'
import { parsePatchStructure, patchText, renderPatchPreview } from './patch'

/** Read one session-relative file; `undefined` when it cannot supply content. */
export interface PreviewReader {
  /**
   * @param path - path exactly as the tool supplied it.
   * @param signal - cancels the read; a cancellation is treated as "no content".
   * @returns the file text; `null` when the file does not exist (a `write` may create it),
   * `undefined` when it exists but cannot be read (binary, too large, failed, aborted).
   */
  read(path: string, signal: AbortSignal): Promise<string | null | undefined>
}

/** One tool call whose approval text should be enriched. */
export interface PreviewInput {
  /** Tool name, already known to be gated. */
  readonly tool: string
  /** Frozen tool arguments. */
  readonly args: Readonly<Record<string, unknown>>
  /** Target path for `write` / `edit`; absent for `apply_patch`. */
  readonly path?: string
  /** Character budget for the plain-text preview body. */
  readonly budget: number
  /** Character budget for the structured hunks; defaults to `budget`. */
  readonly detailBudget?: number
  /** Tool execution signal; a cancelled call falls back to the cheap preview. */
  readonly signal?: AbortSignal
}

/** Collaborators; the reader is optional so a profile without `ctx.fs` just degrades. */
export interface PreviewDeps {
  /** File reader over `ctx.fs`. */
  readonly reader?: PreviewReader
  /** Upper bound on one read, in milliseconds. */
  readonly timeoutMs?: number
}

/** A read that outlives this budget is abandoned and the cheap preview is used. */
export const DEFAULT_READ_TIMEOUT_MS = 1500

/** Line count the way `wc -l` reports it. */
function lineCount(text: string): number {
  if (text === '') return 0
  const parts = text.split('\n').length
  return text.endsWith('\n') ? parts - 1 : parts
}

/**
 * Apply a literal edit the way the tool will, or `null` when the preview cannot predict it.
 * @param before - current file content.
 * @param args - `edit` arguments.
 * @returns the intended content, or `null` for an empty or ambiguous replacement.
 */
export function applyEdit(before: string, args: Readonly<Record<string, unknown>>): string | null {
  const oldString = typeof args.old_string === 'string' ? args.old_string : undefined
  const newString = typeof args.new_string === 'string' ? args.new_string : undefined
  if (oldString === undefined || newString === undefined || oldString === '') return null
  const replaceAll = args.replace_all === true
  const starts: number[] = []
  let from = 0
  for (;;) {
    const at = before.indexOf(oldString, from)
    if (at < 0) break
    starts.push(at)
    from = at + oldString.length
  }
  if (starts.length === 0) return null
  if (starts.length > 1 && !replaceAll) return null
  let after = ''
  let cursor = 0
  for (const at of starts) {
    after += before.slice(cursor, at) + newString
    cursor = at + oldString.length
  }
  return after + before.slice(cursor)
}

/** Cut text at a line boundary so a budget never splits a diff line in half. */
function clipLines(text: string, budget: number): string {
  if (text.length <= budget) return text
  const kept: string[] = []
  let used = 0
  for (const line of text.split('\n')) {
    if (used + line.length + 1 > budget) break
    used += line.length + 1
    kept.push(line)
  }
  return `${kept.join('\n')}\n…`
}

/** Header line plus a bounded diff body, or a "no change" sentence. */
function diffPreview(path: string, before: string, after: string, budget: number, hunkBudget: number): PreviewDetail {
  if (before === after) return { text: `no change: ${path} already has this content`, files: [path] }
  const header = `~ ${path}: ${String(lineCount(before))} → ${String(lineCount(after))} lines`
  const set = diffHunks(before, after, { budget: hunkBudget })
  if (set.hunks.length === 0) return { text: `no change: ${path} already has this content`, files: [path] }
  const hunks = set.hunks.map((hunk) => ({ ...hunk, path }))
  return {
    text: clipLines(`${header}\n${renderHunks(set)}`, budget),
    hunks,
    files: [path],
    truncated: set.truncated,
  }
}

/**
 * Read with a hard time bound. A timeout, an abort, or a throwing reader all mean
 * "no content" — the caller then keeps the cheap preview.
 */
async function readWithTimeout(
  reader: PreviewReader,
  path: string,
  timeoutMs: number,
  outer: AbortSignal | undefined,
): Promise<string | null | undefined> {
  const controller = new AbortController()
  const timer = setTimeout(() => {
    controller.abort()
  }, timeoutMs)
  const signal = outer === undefined ? controller.signal : AbortSignal.any([outer, controller.signal])
  if (signal.aborted) {
    clearTimeout(timer)
    return undefined
  }
  // Race rather than trust the reader: a backend that ignores the signal must not stall
  // the approval prompt, so the timeout resolves the race on its own.
  const aborted = new Promise<undefined>((resolve) => {
    signal.addEventListener('abort', () => resolve(undefined), { once: true })
  })
  try {
    const reading = reader.read(path, signal).catch(() => undefined)
    return await Promise.race([reading, aborted])
  } finally {
    clearTimeout(timer)
  }
}

/**
 * Build the enriched preview for one gated call.
 * @param input - tool, arguments, target path, budget, and the execution signal.
 * @param deps - file reader and read timeout.
 * @returns the structured preview, or `null` when the cheap preview should stand.
 */
export async function enrichPreview(input: PreviewInput, deps: PreviewDeps = {}): Promise<PreviewDetail | null> {
  if (input.tool === 'apply_patch') {
    const text = patchText(input.args)
    if (text === undefined) return null
    const structure = parsePatchStructure(text, Math.max(400, input.detailBudget ?? input.budget))
    return {
      text: renderPatchPreview(text, input.budget),
      hunks: structure.hunks,
      files: structure.files,
      truncated: structure.truncated,
    }
  }
  const { path } = input
  const { reader } = deps
  if (path === undefined || reader === undefined) return null
  const hunkBudget = Math.max(400, input.detailBudget ?? input.budget)

  const before = await readWithTimeout(reader, path, deps.timeoutMs ?? DEFAULT_READ_TIMEOUT_MS, input.signal)
  if (before === undefined) return null
  // A missing target is the common "create a new file" write: diff against empty content so
  // the card still gets a full insertion hunk instead of falling back to plain text.
  const existing = before === null ? '' : before

  if (input.tool === 'write') {
    const after = typeof input.args.content === 'string' ? input.args.content : undefined
    return after === undefined ? null : diffPreview(path, existing, after, input.budget, hunkBudget)
  }
  if (input.tool === 'edit') {
    const after = applyEdit(existing, input.args)
    return after === null ? null : diffPreview(path, existing, after, input.budget, hunkBudget)
  }
  return null
}
