/**
 * `apply_patch` helpers.
 *
 * The patch text carries its own file headers, so the gate can list the touched paths and
 * gate them against the allowlist without touching the filesystem.
 *
 * Pure and import-free; unit tested without Cordis.
 *
 * @module @jiyr0119/dsh-write-gate/host/patch
 */
import type { DiffHunk, DiffLine } from '../shared'

/** One `*** Update File: path` style header; `Move to` names the destination. */
const HEADER = /^\*\*\* (?:Update File|Add File|Delete File|Move to):[ \t]*(.+?)[ \t]*$/u

/** Patch framing lines that carry no information for a reviewer. */
const FRAMING = new Set(['*** Begin Patch', '*** End Patch', '*** End of File'])

/**
 * The patch text inside `apply_patch` arguments. The platform's field is `input`; `patch`
 * is accepted for hosts that still send the older shape.
 * @param args - `apply_patch` arguments.
 * @returns the patch text, or `undefined` when the call carries none.
 */
export function patchText(args: Readonly<Record<string, unknown>>): string | undefined {
  if (typeof args.input === 'string') return args.input
  if (typeof args.patch === 'string') return args.patch
  return undefined
}

/**
 * Paths one patch touches, in file order and without duplicates.
 * @param text - the `apply_patch` input.
 * @returns moved/updated/added/deleted paths; empty when the patch has no headers.
 */
export function parsePatchPaths(text: string): string[] {
  const paths: string[] = []
  for (const line of text.split('\n')) {
    const match = HEADER.exec(line)
    const path = match?.[1]
    if (path !== undefined && path !== '' && !paths.includes(path)) paths.push(path)
  }
  return paths
}

/** Join paths for the header line, capping the list so it cannot eat the budget. */
function fileList(paths: readonly string[], limit = 5): string {
  if (paths.length === 0) return ''
  const shown = paths.slice(0, limit)
  const rest = paths.length - shown.length
  return rest > 0 ? `${shown.join(', ')} … +${String(rest)}` : shown.join(', ')
}

/** A patch hunk header; the platform format also allows a bare `@@` with trailing context. */
const HUNK_HEADER = /^@@ -([0-9]+)(?:,([0-9]+))? \+([0-9]+)(?:,([0-9]+))? @@/u

/** One parsed patch hunk, with the file it belongs to. */
export interface PatchHunk extends DiffHunk {
  /** File the hunk applies to. */
  readonly path: string
}

/** Structured view of one patch. */
export interface PatchStructure {
  /** Files the patch touches, in header order. */
  readonly files: readonly string[]
  /** Hunks in document order. */
  readonly hunks: readonly PatchHunk[]
  /** True when the budget cut the body short. */
  readonly truncated: boolean
}

/**
 * Parse a patch into files and hunks for the approval-card detail.
 *
 * The platform's patch format numbers hunks weakly (a bare `@@` carries no range), so line
 * numbers continue from the previous hunk instead of being invented per hunk.
 * @param text - the `apply_patch` input.
 * @param budget - character budget for the structured body.
 * @returns files, bounded hunks, and the truncation flag.
 */
export function parsePatchStructure(text: string, budget: number): PatchStructure {
  const files = parsePatchPaths(text)
  const hunks: PatchHunk[] = []
  let file = files[0] ?? ''
  let oldCursor = 1
  let newCursor = 1
  let current: { header: string; oldStart: number; newStart: number; lines: DiffLine[] } | null = null
  /** A file header opens an implicit hunk: `Add File` / `Delete File` / an update with no `@@`. */
  let implicit: { header: string; oldStart: number; newStart: number; lines: DiffLine[] } | null = null
  let used = 0
  let truncated = false

  const push = (hunk: { header: string; oldStart: number; newStart: number; lines: DiffLine[] }): void => {
    let oldCount = 0
    let newCount = 0
    for (const line of hunk.lines) {
      if (line.kind !== 'add') oldCount += 1
      if (line.kind !== 'del') newCount += 1
    }
    hunks.push({
      header: hunk.header,
      path: file,
      oldStart: hunk.oldStart,
      oldCount,
      newStart: hunk.newStart,
      newCount,
      lines: hunk.lines,
    })
    oldCursor = hunk.oldStart + oldCount
    newCursor = hunk.newStart + newCount
  }

  const close = (): void => {
    if (implicit !== null) {
      if (implicit.lines.length > 0) push(implicit)
      implicit = null
    }
    if (current !== null) {
      push(current)
      current = null
    }
  }

  for (const line of text.split('\n')) {
    const fileHeader = HEADER.exec(line)
    if (fileHeader !== null) {
      close()
      const name = fileHeader[1]
      if (name !== undefined && name !== '') file = name
      oldCursor = 1
      newCursor = 1
      // The platform accepts an added file, a deleted file and a first update that carry no
      // `@@` at all; start an implicit hunk so their body still becomes visible structure.
      implicit = { header: '@@', oldStart: 1, newStart: 1, lines: [] }
      used += line.length + 1
      if (used > budget) {
        implicit = null
        truncated = true
        break
      }
      continue
    }
    if (line.startsWith('@@')) {
      close()
      const match = HUNK_HEADER.exec(line)
      const oldStart = match?.[1] === undefined ? oldCursor : Number(match[1])
      const newStart = match?.[3] === undefined ? newCursor : Number(match[3])
      current = { header: line, oldStart, newStart, lines: [] }
      oldCursor = oldStart
      newCursor = newStart
      used += line.length + 1
      if (used > budget) {
        current = null
        truncated = true
        break
      }
      continue
    }
    const target = current ?? implicit
    if (target === null) continue
    // A bare empty line is empty context only inside an explicit `@@` hunk; elsewhere it is
    // the blank separator between file sections and must not become a fake line.
    const kind: DiffLine['kind'] | null =
      line.startsWith('+') ? 'add'
        : line.startsWith('-') ? 'del'
          : line.startsWith(' ') || (line === '' && current !== null) ? 'context'
            : null
    if (kind === null) continue
    const body = line.slice(1)
    const line$: DiffLine = {
      kind,
      text: body,
      ...(kind === 'add' ? {} : { oldLine: oldCursor }),
      ...(kind === 'del' ? {} : { newLine: newCursor }),
    }
    const cost = body.length + 2
    if (used + cost > budget) {
      truncated = true
      break
    }
    used += cost
    target.lines.push(line$)
    if (kind !== 'add') oldCursor += 1
    if (kind !== 'del') newCursor += 1
  }
  close()
  return { files, hunks, truncated }
}

/**
 * Render the bounded preview for one patch: line count, file list, then the hunk body.
 * @param text - the `apply_patch` input.
 * @param budget - character budget for the whole preview.
 * @returns preview text within the budget.
 */
export function renderPatchPreview(text: string, budget: number): string {
  const lines = text.split('\n').filter((line) => line !== '')
  const paths = parsePatchPaths(text)
  const header = `patch: ${String(lines.length)} lines, ${String(paths.length)} file${paths.length === 1 ? '' : 's'}`
  const files = fileList(paths)
  const lead = files === '' ? header : `${header} (${files})`
  if (lead.length > budget) return `${lead.slice(0, Math.max(0, budget - 1))}…`
  const output: string[] = [lead]
  let used = lead.length + 1
  for (const line of lines) {
    if (FRAMING.has(line)) continue
    if (used + line.length + 1 > budget) return `${output.join('\n')}\n…`
    output.push(line)
    used += line.length + 1
  }
  return output.join('\n')
}
