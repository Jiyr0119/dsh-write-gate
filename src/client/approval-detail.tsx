/**
 * The approval-card detail slot: renders the captured diff.
 *
 * Structured hunks arrive over the `writeGate.detail` Remote, so the card shows gutters with
 * old/new line numbers and each hunk can be folded. Older Hosts only send the flat text,
 * which is rendered unchanged.
 *
 * @module @jiyr0119/dsh-write-gate/client/approval-detail
 */
import { useEffect, useState } from 'react'
import type { DiffHunk, DiffLine, PreviewDetail } from '../shared'
import { gateFace } from './remote'

/** Background and colour per line kind. */
const LINE_STYLE: Record<DiffLine['kind'], { color: string; background: string }> = {
  'context': { color: 'inherit', background: 'transparent' },
  'add': { color: '#2f9e44', background: 'rgba(47,158,68,0.12)' },
  'del': { color: '#e03131', background: 'rgba(224,49,49,0.12)' },
}

/** Prefix glyph per line kind. */
const SIGN: Record<DiffLine['kind'], string> = { 'context': ' ', 'add': '+', 'del': '-' }

const MONO = 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace'

/** Props handed in by the approval card. */
export interface ApprovalDetailProps {
  /** Tool call the pending approval belongs to. */
  callId?: string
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
        title={open ? 'fold' : 'unfold'}
        style={{
          display: 'block',
          width: '100%',
          textAlign: 'left',
          border: 0,
          background: 'rgba(28,126,214,0.10)',
          color: '#1c7ed6',
          font: 'inherit',
          fontSize: 11,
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

/**
 * Render the preview captured for one tool call.
 * @param props - correlated tool call id.
 */
export function ApprovalDetail({ callId }: ApprovalDetailProps) {
  const [detail, setDetail] = useState<PreviewDetail | null>(null)

  useEffect(() => {
    if (callId === undefined || callId === '') return
    const api = gateFace()
    if (api === null) return
    let live = true
    void api.detail({ callId }).then(
      (result) => {
        if (live && result.ok) setDetail(result.value)
      },
      () => undefined,
    )
    return () => {
      live = false
    }
  }, [callId])

  if (detail === null || detail.text === '') return null

  const hunks = detail.hunks ?? []
  const framed = {
    margin: '6px 0 0',
    padding: '6px 8px',
    maxHeight: 240,
    overflow: 'auto',
    fontSize: 11,
    lineHeight: 1.45,
    fontFamily: MONO,
    background: 'rgba(128,128,128,0.08)',
    borderRadius: 6,
  }

  if (hunks.length === 0) {
    // Flat fallback: an older Host, a "no change" note, or a budget that cut every hunk.
    return (
      <pre style={{ ...framed, margin: '6px 0 0' }}>
        {detail.text.split('\n').slice(0, 40).map((line, index) => (
          <div key={index}>{line === '' ? ' ' : line}</div>
        ))}
      </pre>
    )
  }

  return (
    <div style={framed}>
      {detail.files === undefined ? null : (
        <div style={{ opacity: 0.7, marginBottom: 4 }}>{detail.files.join(', ')}</div>
      )}
      {hunks.map((hunk, index) => (
        <HunkView key={`${hunk.header}-${String(index)}`} hunk={hunk} />
      ))}
      {detail.truncated === true ? <div style={{ opacity: 0.6 }}>…</div> : null}
    </div>
  )
}
