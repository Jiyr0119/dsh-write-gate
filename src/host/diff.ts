/**
 * Unified-diff computation for the approval preview.
 *
 * The preview budget is a few hundred characters, so this is deliberately a best-effort
 * line diff: trim the common prefix and suffix, run an LCS over the remaining middle when
 * it is small enough, and fall back to one coarse replacement block otherwise. That keeps
 * every call bounded and never worse than a plain "first lines of the new content".
 *
 * Two renderings share one computation: structured hunks for the approval-card detail and
 * plain text for the approval card title.
 *
 * Pure and import-free, so it is unit tested without Cordis, an agent, or a filesystem.
 *
 * @module @jiyr0119/dsh-write-gate/host/diff
 */
import type { DiffHunk, DiffLine } from '../shared'

/** One line-level edit operation. */
interface Op {
  /** `same` keeps the line in both sides, `del` removes it, `add` inserts it. */
  readonly kind: 'same' | 'del' | 'add'
  /** Line text without its terminator. */
  readonly text: string
}

/** Rendering limits; all optional fields have defaults. */
export interface DiffOptions {
  /** Character budget for the rendered text (the body, not the approval header). */
  readonly budget: number
  /** Context lines kept on each side of a change. */
  readonly context?: number
}

/** A bounded set of hunks plus whether the budget cut them short. */
export interface HunkSet {
  /** Rendered hunks in order. */
  readonly hunks: readonly DiffHunk[]
  /** True when later lines were dropped for the budget. */
  readonly truncated: boolean
}

/** A line window is diffed precisely only while it stays under this many DP cells. */
const MAX_DP_CELLS = 120_000

/** One side longer than this is diffed as a single coarse replacement block. */
const MAX_PRECISE_LINES = 600

/** Default context lines around each change. */
const DEFAULT_CONTEXT = 2

/** Split text into lines the way editors count them: no phantom line after a final `\n`. */
function splitLines(text: string): string[] {
  const normalized = text.replace(/\r\n/gu, '\n')
  if (normalized === '') return []
  const lines = normalized.split('\n')
  if (lines[lines.length - 1] === '') lines.pop()
  return lines
}

/** The coarse fallback: the whole middle removed, then the whole middle added. */
function coarseOps(before: string[], after: string[]): Op[] {
  return [
    ...before.map((text): Op => ({ kind: 'del', text })),
    ...after.map((text): Op => ({ kind: 'add', text })),
  ]
}

/** Longest-common-subsequence ops for a small middle section. */
function preciseOps(before: string[], after: string[]): Op[] {
  const rows = before.length
  const columns = after.length
  const width = columns + 1
  const lcs = new Uint32Array((rows + 1) * width)
  for (let row = rows - 1; row >= 0; row -= 1) {
    for (let column = columns - 1; column >= 0; column -= 1) {
      lcs[row * width + column] =
        before[row] === after[column]
          ? lcs[(row + 1) * width + column + 1] + 1
          : Math.max(lcs[(row + 1) * width + column], lcs[row * width + column + 1])
    }
  }
  const ops: Op[] = []
  let row = 0
  let column = 0
  while (row < rows && column < columns) {
    if (before[row] === after[column]) {
      ops.push({ kind: 'same', text: before[row] })
      row += 1
      column += 1
    } else if (lcs[(row + 1) * width + column] >= lcs[row * width + column + 1]) {
      ops.push({ kind: 'del', text: before[row] })
      row += 1
    } else {
      ops.push({ kind: 'add', text: after[column] })
      column += 1
    }
  }
  while (row < rows) {
    ops.push({ kind: 'del', text: before[row] })
    row += 1
  }
  while (column < columns) {
    ops.push({ kind: 'add', text: after[column] })
    column += 1
  }
  return ops
}

/**
 * Diff two line arrays.
 * @param before - original lines.
 * @param after - intended lines.
 * @returns the edit operations, or a single coarse block when the change is huge.
 */
export function diffLines(before: readonly string[], after: readonly string[]): Op[] {
  let prefix = 0
  while (prefix < before.length && prefix < after.length && before[prefix] === after[prefix]) prefix += 1
  let suffix = 0
  while (
    suffix < before.length - prefix &&
    suffix < after.length - prefix &&
    before[before.length - 1 - suffix] === after[after.length - 1 - suffix]
  ) {
    suffix += 1
  }
  const head = before.slice(0, prefix).map((text): Op => ({ kind: 'same', text }))
  const tail = before.slice(before.length - suffix).map((text): Op => ({ kind: 'same', text }))
  const beforeMiddle = before.slice(prefix, before.length - suffix)
  const afterMiddle = after.slice(prefix, after.length - suffix)
  const middle =
    beforeMiddle.length * afterMiddle.length > MAX_DP_CELLS ||
    beforeMiddle.length > MAX_PRECISE_LINES ||
    afterMiddle.length > MAX_PRECISE_LINES
      ? coarseOps(beforeMiddle, afterMiddle)
      : preciseOps(beforeMiddle, afterMiddle)
  return [...head, ...middle, ...tail]
}

/** Merge overlapping context windows around the changed operations. */
function hunkRanges(ops: readonly Op[], context: number): Array<{ start: number; end: number }> {
  const ranges: Array<{ start: number; end: number }> = []
  for (let index = 0; index < ops.length; index += 1) {
    if (ops[index].kind === 'same') continue
    const start = Math.max(0, index - context)
    const end = Math.min(ops.length - 1, index + context)
    const last = ranges[ranges.length - 1]
    if (last !== undefined && start <= last.end + 1) {
      last.end = Math.max(last.end, end)
    } else {
      ranges.push({ start, end })
    }
  }
  return ranges
}

/** Line counts before one operation index, for unified-diff headers. */
function offsets(ops: readonly Op[], end: number): { old: number; current: number } {
  let old = 0
  let current = 0
  for (let index = 0; index < end; index += 1) {
    if (ops[index].kind !== 'add') old += 1
    if (ops[index].kind !== 'del') current += 1
  }
  return { old, current }
}

/** Map an operation to the wire line kind. */
function lineKind(op: Op): DiffLine['kind'] {
  return op.kind === 'same' ? 'context' : op.kind
}

/**
 * Compute bounded unified hunks between two texts.
 *
 * Returns no hunks when the texts are equal, so a caller can say "no change" instead of
 * showing an empty hunk.
 * @param before - current file content.
 * @param after - content the tool is about to write.
 * @param options - character budget and context width.
 * @returns structured hunks plus the truncation flag.
 */
export function diffHunks(before: string, after: string, options: DiffOptions): HunkSet {
  if (before === after) return { hunks: [], truncated: false }
  const context = Math.max(0, options.context ?? DEFAULT_CONTEXT)
  const budget = Math.max(0, options.budget)
  const ops = diffLines(splitLines(before), splitLines(after))
  const ranges = hunkRanges(ops, context)
  const hunks: DiffHunk[] = []
  let used = 0
  for (const range of ranges) {
    const base = offsets(ops, range.start)
    const lines: DiffLine[] = []
    let oldCount = 0
    let currentCount = 0
    for (let index = range.start; index <= range.end; index += 1) {
      const op = ops[index]
      const oldLine = op.kind === 'add' ? undefined : base.old + oldCount + 1
      const newLine = op.kind === 'del' ? undefined : base.current + currentCount + 1
      if (op.kind !== 'add') oldCount += 1
      if (op.kind !== 'del') currentCount += 1
      lines.push({
        kind: lineKind(op),
        text: op.text,
        ...(oldLine === undefined ? {} : { oldLine }),
        ...(newLine === undefined ? {} : { newLine }),
      })
    }
    const header = headerOf(base, oldCount, currentCount)
    const oldStart = oldCount === 0 ? base.old : base.old + 1
    const newStart = currentCount === 0 ? base.current : base.current + 1
    if (used + header.length + 1 > budget) return { hunks, truncated: true }
    used += header.length + 1
    const visible: DiffLine[] = []
    for (const line of lines) {
      const cost = line.text.length + 2
      if (used + cost > budget) {
        hunks.push({ header, oldStart, oldCount, newStart, newCount: currentCount, lines: visible })
        return { hunks, truncated: true }
      }
      used += cost
      visible.push(line)
    }
    hunks.push({ header, oldStart, oldCount, newStart, newCount: currentCount, lines: visible })
  }
  return { hunks, truncated: false }
}

/** Unified-diff header for one hunk. */
function headerOf(base: { old: number; current: number }, oldCount: number, currentCount: number): string {
  const oldStart = oldCount === 0 ? base.old : base.old + 1
  const currentStart = currentCount === 0 ? base.current : base.current + 1
  return `@@ -${String(oldStart)},${String(oldCount)} +${String(currentStart)},${String(currentCount)} @@`
}

/**
 * Render hunks as plain text, marking a truncated set.
 * @param set - hunks from {@link diffHunks}.
 */
export function renderHunks(set: HunkSet): string {
  const output: string[] = []
  for (const hunk of set.hunks) {
    output.push(hunk.header)
    for (const line of hunk.lines) {
      const prefix = line.kind === 'context' ? ' ' : line.kind === 'add' ? '+' : '-'
      output.push(`${prefix}${line.text}`)
    }
  }
  const text = output.join('\n')
  return set.truncated ? `${text}\n…` : text
}

/**
 * Render a bounded unified diff between two texts.
 * @param before - current file content.
 * @param after - content the tool is about to write.
 * @param options - character budget and context width.
 * @returns unified-diff text within the budget, or `''` when nothing changes.
 */
export function renderUnifiedDiff(before: string, after: string, options: DiffOptions): string {
  return renderHunks(diffHunks(before, after, options))
}
