/**
 * The approval-card detail slot: renders the captured diff.
 *
 * Structured hunks arrive over the `writeGate.detail` Remote, so the card shows gutters with
 * old/new line numbers, one section per file, and each hunk can be folded. Older Hosts only
 * send the flat text, which is rendered unchanged.
 *
 * Colours come from the platform's own diff tokens (`--dsw-alias-file-diff-*`), with the
 * hex values kept only as a fallback for shells that predate them.
 *
 * @module @jiyr0119/dsh-write-gate/client/approval-detail
 */
import { useEffect, useState } from 'react'
import type { DiffHunk, DiffLine, PreviewDetail } from '../shared'
import { gateFace } from './remote'

/** Background, marker and gutter per line kind. */
const LINE_STYLE: Record<DiffLine['kind'], { background: string; marker: string; gutter: string }> = {
  'context': { background: 'transparent', marker: 'var(--dsw-alias-label-tertiary, #8a8f98)', gutter: 'transparent' },
  'add': {
    background: 'var(--dsw-alias-file-diff-added-bg, rgba(47,158,68,0.12))',
    marker: 'var(--dsw-alias-file-diff-added-marker, #2f9e44)',
    gutter: 'var(--dsw-alias-file-diff-added-gutter, rgba(47,158,68,0.10))',
  },
  'del': {
    background: 'var(--dsw-alias-file-diff-deleted-bg, rgba(224,49,49,0.12))',
    marker: 'var(--dsw-alias-file-diff-deleted-marker, #e03131)',
    gutter: 'var(--dsw-alias-file-diff-deleted-gutter, rgba(224,49,49,0.10))',
  },
}

/** Prefix glyph per line kind. */
const SIGN: Record<DiffLine['kind'], string> = { 'context': ' ', 'add': '+', 'del': '-' }

const MONO = 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace'

/** Props handed in by the approval card. */
export interface ApprovalDetailProps {
  /** Tool call the pending approval belongs to. */
  callId?: string
  /** Locale lookup; falls back to the English copy when absent. */
  t?: (key: string) => string
}

/**
 * One foldable hunk with line-number gutters.
 * @param props - hunk to render and the locale lookup.
 */
function HunkView({ hunk, number, t }: { hunk: DiffHunk; number: number; t: (key: string) => string }) {
  const [open, setOpen] = useState(true)
  return (
    <div>
      <button
        type="button"
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        aria-label={`${hunk.header} — ${t(open ? 'detail.fold' : 'detail.unfold')}`}
        title={t(open ? 'detail.fold' : 'detail.unfold')}
        style={{
          display: 'block',
          width: '100%',
          textAlign: 'left',
          border: 0,
          background: 'var(--dsw-alias-interactive-bg-hover, rgba(28,126,214,0.10))',
          color: 'var(--dsw-alias-label-secondary, #1c7ed6)',
          font: 'inherit',
          fontSize: 12,
          padding: '1px 4px',
          cursor: 'pointer',
        }}
      >
        {open ? '▾' : '▸'} <span style={{ opacity: 0.65 }}>#{number}</span> {hunk.header}
      </button>
      {open
        ? hunk.lines.map((line, index) => (
            <div
              key={index}
              style={{
                display: 'grid',
                gridTemplateColumns: '3.5em 3.5em 1.2em max-content',
                minWidth: '100%',
                whiteSpace: 'pre',
                background: LINE_STYLE[line.kind].background,
              }}
            >
              <span style={{ color: LINE_STYLE[line.kind].marker, background: LINE_STYLE[line.kind].gutter, textAlign: 'right', paddingRight: 6, fontVariantNumeric: 'tabular-nums', userSelect: 'none', opacity: 0.85 }}>
                {line.oldLine ?? ''}
              </span>
              <span style={{ color: LINE_STYLE[line.kind].marker, background: LINE_STYLE[line.kind].gutter, textAlign: 'right', paddingRight: 6, fontVariantNumeric: 'tabular-nums', userSelect: 'none', opacity: 0.85 }}>
                {line.newLine ?? ''}
              </span>
              <span style={{ color: LINE_STYLE[line.kind].marker, textAlign: 'center', userSelect: 'none' }}>{SIGN[line.kind]}</span>
              <span style={{ color: 'var(--dsw-alias-label-primary, inherit)', paddingRight: 12 }}>{line.text}</span>
            </div>
          ))
        : null}
    </div>
  )
}

/** Tally one file section so its header can show `+3 -1`. */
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
 * One file section: a foldable header (path + counts) and its numbered hunks.
 * @param props - file path, hunks, first hunk number, and the locale lookup.
 */
function FileSection({ path, hunks, first, t }: { path: string; hunks: readonly DiffHunk[]; first: number; t: (key: string) => string }) {
  const [open, setOpen] = useState(true)
  const counts = sectionCounts(hunks)
  const size = [counts.add > 0 ? `+${String(counts.add)}` : '', counts.del > 0 ? `-${String(counts.del)}` : ''].filter((part) => part !== '').join(' ')
  return (
    <div>
      <button
        type="button"
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        aria-label={`${path} — ${t(open ? 'detail.fold' : 'detail.unfold')}`}
        style={{
          display: 'flex',
          gap: 8,
          width: '100%',
          textAlign: 'left',
          border: 0,
          background: 'transparent',
          color: 'var(--dsw-alias-label-secondary, inherit)',
          font: 'inherit',
          fontSize: 12,
          padding: '2px 0',
          cursor: 'pointer',
        }}
      >
        <span aria-hidden="true">{open ? '▾' : '▸'}</span>
        <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{path}</span>
        {size === '' ? null : <span style={{ opacity: 0.7 }}>{size}</span>}
      </button>
      {open
        ? hunks.map((hunk, index) => (
            <HunkView key={`${hunk.header}-${String(index)}`} hunk={hunk} number={first + index} t={t} />
          ))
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

  if (gateFace() === null) {
    return <p style={{ margin: '6px 0 0', fontSize: 12, color: 'var(--dsw-alias-label-tertiary, #8a8f98)' }}>{tr('detail.noRemote')}</p>
  }
  if (failed) {
    return <p style={{ margin: '6px 0 0', fontSize: 12, color: 'var(--dsw-alias-state-error, #e03131)' }}>{tr('detail.failed')}</p>
  }
  if (detail === null) return null
  // The Host keeps only the most recent previews; an evicted call must say so instead of
  // rendering nothing at all.
  if (detail.text === '' && (detail.hunks?.length ?? 0) === 0) {
    return <p style={{ margin: '6px 0 0', fontSize: 12, color: 'var(--dsw-alias-label-tertiary, #8a8f98)' }}>{tr('tab.noDetail')}</p>
  }

  const hunks = detail.hunks ?? []
  const framed = {
    margin: '6px 0 0',
    padding: '6px 8px',
    maxHeight: 320,
    overflow: 'auto',
    fontSize: 12,
    lineHeight: 1.45,
    fontFamily: MONO,
    background: 'var(--dsw-alias-bg-l2, rgba(128,128,128,0.08))',
    borderRadius: 6,
  }

  if (hunks.length === 0) {
    // Flat fallback: an older Host, a "no change" note, or a budget that cut every hunk.
    return (
      <div style={framed} tabIndex={0} role="region" aria-label={tr('detail.title')}>
        {detail.text.split('\n').slice(0, 40).map((line, index) => (
          <div key={index} style={{ whiteSpace: 'pre' }}>{line === '' ? ' ' : line}</div>
        ))}
      </div>
    )
  }

  const groups = byFile(hunks)
  const named = groups.some((group) => group.path !== undefined)

  return (
    <div style={framed} tabIndex={0} role="region" aria-label={tr('detail.title')}>
      {!named && detail.files !== undefined ? (
        <div style={{ color: 'var(--dsw-alias-label-secondary, inherit)', marginBottom: 4 }}>{detail.files.join(', ')}</div>
      ) : null}
      {(() => {
        let seen = 0
        return groups.map((group, index) => {
          const first = seen + 1
          seen += group.hunks.length
          return group.path === undefined ? (
            <div key={`anonymous-${String(index)}`}>
              {group.hunks.map((hunk, hunkIndex) => (
                <HunkView key={`${hunk.header}-${String(hunkIndex)}`} hunk={hunk} number={first + hunkIndex} t={tr} />
              ))}
            </div>
          ) : (
            <FileSection key={`${group.path}-${String(index)}`} path={group.path} hunks={group.hunks} first={first} t={tr} />
          )
        })
      })()}
      {detail.truncated === true ? (
        <div style={{ color: 'var(--dsw-alias-state-warn, #b8860b)', marginTop: 4 }}>{tr('detail.truncated')}</div>
      ) : null}
    </div>
  )
}
