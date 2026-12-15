/**
 * The approval-card detail slot: the captured change, rendered as a real diff.
 *
 * Structured hunks arrive over the `writeGate.detail` Remote, so the card shows two gutter
 * columns (old / new line numbers), one sticky header per file, a diffstat, and each file
 * and hunk folds. The frame scrolls on both axes: code must never be clipped at the card
 * edge, which is what a `white-space: pre` line without `overflow` does.
 *
 * Older Hosts only send flat text; that falls back to the same frame with plain lines.
 *
 * @module @jiyr0119/dsh-write-gate/client/approval-detail
 */
import { useEffect, useState } from 'react'
import type { DiffHunk, DiffLine, PreviewDetail } from '../shared'
import { gateFace } from './remote'
import { diffStatText } from './ui'

/** Prefix glyph per line kind. */
const SIGN: Record<DiffLine['kind'], string> = { context: ' ', add: '+', del: '-' }

/** Line class per kind. */
const LINE_CLASS: Record<DiffLine['kind'], string> = { context: 'wg-line-ctx', add: 'wg-line-add', del: 'wg-line-del' }

/** Props handed in by the approval card. */
export interface ApprovalDetailProps {
  /** Tool call the pending approval belongs to. */
  callId?: string
  /** Locale lookup; falls back to the English copy when absent. */
  t?: (key: string) => string
}

/**
 * One foldable hunk: a muted header band and its numbered lines.
 * @param props - hunk to render and the locale lookup.
 */
function HunkView({ hunk, t }: { hunk: DiffHunk; t: (key: string) => string }) {
  const [open, setOpen] = useState(true)
  return (
    <div>
      <button
        type="button"
        className="wg-hunkhead"
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        aria-label={`${hunk.header} — ${t(open ? 'detail.fold' : 'detail.unfold')}`}
        title={t(open ? 'detail.fold' : 'detail.unfold')}
      >
        <span className={`wg-chev${open ? '' : ' is-closed'}`} aria-hidden="true">
          ▾
        </span>
        <span>{hunk.header}</span>
      </button>
      {open ? (
        <div className="wg-lines">
          {hunk.lines.map((line, index) => (
            <div key={index} className={`wg-line ${LINE_CLASS[line.kind]}`}>
              <span className="wg-old">{line.oldLine ?? ''}</span>
              <span className="wg-new">{line.newLine ?? ''}</span>
              <span className="wg-sign" aria-hidden="true">
                {SIGN[line.kind]}
              </span>
              <span className="wg-text">{line.text}</span>
            </div>
          ))}
        </div>
      ) : null}
    </div>
  )
}

/** Tally one file section so its header can show `+3 −1`. */
function sectionCounts(hunks: readonly DiffHunk[]): { add: number; del: number } {
  let add = 0
  let del = 0
  for (const hunk of hunks) {
    for (const line of hunk.lines) {
      if (line.kind === 'add') add += 1
      else if (line.kind === 'del') del += 1
    }
  }
  return { add, del }
}

/**
 * Split a path so the directory can recede and the file name stays legible.
 * @param path - repository-relative path.
 * @returns directory prefix (with its trailing slash) and the file name.
 */
function splitPath(path: string): { dir: string; name: string } {
  const at = path.lastIndexOf('/')
  return at < 0 ? { dir: '', name: path } : { dir: path.slice(0, at + 1), name: path.slice(at + 1) }
}

/**
 * One file: a sticky header carrying the path and its diffstat, then its hunks.
 * @param props - file path, hunks, and the locale lookup.
 */
function FileSection({ path, hunks, t }: { path: string; hunks: readonly DiffHunk[]; t: (key: string) => string }) {
  const [open, setOpen] = useState(true)
  const counts = sectionCounts(hunks)
  const stat = diffStatText(counts.add, counts.del)
  const { dir, name } = splitPath(path)
  return (
    <div className="wg-file">
      <button
        type="button"
        className="wg-filehead"
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        aria-label={`${path} — ${t(open ? 'detail.fold' : 'detail.unfold')}`}
        title={path}
      >
        <span className={`wg-chev${open ? '' : ' is-closed'}`} aria-hidden="true">
          ▾
        </span>
        <span className="wg-filepath">
          {dir === '' ? null : <span className="wg-dir">{dir}</span>}
          <span className="wg-name">{name}</span>
        </span>
        {stat === '' ? null : <span className="wg-stat">{stat}</span>}
      </button>
      {open
        ? hunks.map((hunk, index) => <HunkView key={`${hunk.header}-${String(index)}`} hunk={hunk} t={t} />)
        : null}
    </div>
  )
}

/** Group hunks by the file they belong to, keeping document order. */
function byFile(hunks: readonly DiffHunk[]): Array<{ path: string | undefined; hunks: DiffHunk[] }> {
  const groups: Array<{ path: string | undefined; hunks: DiffHunk[] }> = []
  for (const hunk of hunks) {
    const last = groups[groups.length - 1]
    if (last !== undefined && last.path === hunk.path) last.hunks.push(hunk)
    else groups.push({ path: hunk.path, hunks: [hunk] })
  }
  return groups
}

/**
 * Render the preview captured for one tool call.
 * @param props - correlated tool call id and locale lookup.
 */
export function ApprovalDetail({ callId, t }: ApprovalDetailProps) {
  const [detail, setDetail] = useState<PreviewDetail | null>(null)
  const [failed, setFailed] = useState(false)
  const tr = t ?? ((key: string): string => key)

  useEffect(() => {
    if (callId === undefined || callId === '') return
    const api = gateFace()
    if (api === null) return
    let live = true
    void api.detail({ callId }).then(
      (result) => {
        if (!live) return
        if (result.ok) setDetail(result.value)
        else setFailed(true)
      },
      () => {
        if (live) setFailed(true)
      },
    )
    return () => {
      live = false
    }
  }, [callId])

  if (gateFace() === null) return <p className="wg-msg">{tr('detail.noRemote')}</p>
  if (failed) return <p className="wg-msg wg-msg-bad">{tr('detail.failed')}</p>
  if (detail === null) return null
  // The Host keeps only the most recent previews; an evicted call must say so instead of
  // rendering nothing at all.
  if (detail.text === '' && (detail.hunks?.length ?? 0) === 0) {
    return <p className="wg-msg">{tr('tab.noDetail')}</p>
  }

  const hunks = detail.hunks ?? []

  if (hunks.length === 0) {
    // Flat fallback: an older Host, a "no change" note, or a budget that cut every hunk.
    return (
      <div className="wg-diff" tabIndex={0} role="region" aria-label={tr('detail.title')}>
        <div className="wg-plain">
          {detail.text.split('\n').slice(0, 40).map((line, index) => (
            <div key={index} className="wg-plain-line">
              {line === '' ? ' ' : line}
            </div>
          ))}
        </div>
      </div>
    )
  }

  const groups = byFile(hunks)

  return (
    <div className="wg-diff" tabIndex={0} role="region" aria-label={tr('detail.title')}>
      {groups.map((group, index) =>
        group.path === undefined ? (
          <div key={`anonymous-${String(index)}`} className="wg-file">
            {group.hunks.map((hunk, hunkIndex) => (
              <HunkView key={`${hunk.header}-${String(hunkIndex)}`} hunk={hunk} t={tr} />
            ))}
          </div>
        ) : (
          <FileSection key={`${group.path}-${String(index)}`} path={group.path} hunks={group.hunks} t={tr} />
        ),
      )}
      {detail.truncated === true ? <span className="wg-tag">{tr('detail.truncatedShort')}</span> : null}
    </div>
  )
}
