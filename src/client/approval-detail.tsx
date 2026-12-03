/**
 * The approval-card detail slot: renders the captured diff.
 *
 * Structured hunks arrive over the `writeGate.detail` Remote, so the card shows gutters with
 * old/new line numbers, one section per file, and each hunk can be folded. Older Hosts only
 * send the flat text, which is rendered unchanged.
 *
 * @module @jiyr0119/dsh-write-gate/client/approval-detail
 */
import { useEffect, useState } from 'react'
import type { DiffHunk, DiffLine, PreviewDetail } from '../shared'
import { gateFace } from './remote'

/** Background and colour per line kind; theme tokens win when the shell defines them. */
const LINE_STYLE: Record<DiffLine['kind'], { color: string; background: string }> = {
  'context': { color: 'inherit', background: 'transparent' },
  'add': { color: 'var(--dsw-alias-diff-added, #2f9e44)', background: 'var(--dsw-alias-diff-added-bg, rgba(47,158,68,0.12))' },
  'del': { color: 'var(--dsw-alias-diff-removed, #e03131)', background: 'var(--dsw-alias-diff-removed-bg, rgba(224,49,49,0.12))' },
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
 * @param props - hunk to render.
 */
function HunkView({ hunk }: { hunk: DiffHunk }) {
  const [open, setOpen] = useState(true)
  return (
    <div>
      <button
        type="button"
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        title={open ? 'fold' : 'unfold'}
        style={{
          display: 'block',
          width: '100%',
          textAlign: 'left',
          border: 0,
          background: 'rgba(28,126,214,0.10)',
          color: 'var(--dsw-alias-text-link, #1c7ed6)',
          font: 'inherit',
          fontSize: 12,
          padding: '1px 4px',
          cursor: 'pointer',
        }}
      >
        {open ? '▾' : '▸'} {hunk.header}
      </button>
      {open
        ? hunk.lines.map((line, index) => (
            <div
              key={index}
              style={{
                display: 'grid',
                gridTemplateColumns: '34px 34px 1fr',
                gap: 4,
                ...LINE_STYLE[line.kind],
              }}
            >
              <span style={{ opacity: 0.45, textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{line.oldLine ?? ''}</span>
              <span style={{ opacity: 0.45, textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{line.newLine ?? ''}</span>
              <span style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-all' }}>
                {SIGN[line.kind]}
                {line.text}
              </span>
            </div>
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

  if (detail === null) return failed ? <p style={{ margin: '6px 0 0', fontSize: 12, opacity: 0.7 }}>{tr('detail.failed')}</p> : null
  if (detail.text === '') return null

  const hunks = detail.hunks ?? []
  const framed = {
    margin: '6px 0 0',
    padding: '6px 8px',
    maxHeight: 320,
    overflow: 'auto',
    fontSize: 12,
    lineHeight: 1.45,
    fontFamily: MONO,
    background: 'var(--dsw-alias-bg-secondary, rgba(128,128,128,0.08))',
    borderRadius: 6,
  }

  if (hunks.length === 0) {
    // Flat fallback: an older Host, a "no change" note, or a budget that cut every hunk.
    return (
      <pre style={{ ...framed, margin: '6px 0 0' }} tabIndex={0} aria-label={tr('detail.title')}>
        {detail.text.split('\n').slice(0, 40).map((line, index) => (
          <div key={index}>{line === '' ? ' ' : line}</div>
        ))}
      </pre>
    )
  }

  const groups = byFile(hunks)
  const named = groups.some((group) => group.path !== undefined)

  return (
    <div style={framed} tabIndex={0} aria-label={tr('detail.title')}>
      {!named && detail.files !== undefined ? (
        <div style={{ opacity: 0.7, marginBottom: 4 }}>{detail.files.join(', ')}</div>
      ) : null}
      {groups.map((group, index) => (
        <div key={`${group.path ?? ''}-${String(index)}`}>
          {group.path === undefined ? null : (
            <div
              style={{
                margin: index === 0 ? '0 0 2px' : '8px 0 2px',
                opacity: 0.75,
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
              }}
              title={group.path}
            >
              {group.path}
            </div>
          )}
          {group.hunks.map((hunk, hunkIndex) => (
            <HunkView key={`${hunk.header}-${String(hunkIndex)}`} hunk={hunk} />
          ))}
        </div>
      ))}
      {detail.truncated === true ? (
        <div style={{ opacity: 0.7, marginTop: 4 }}>{tr('detail.truncated')}</div>
      ) : null}
    </div>
  )
}
