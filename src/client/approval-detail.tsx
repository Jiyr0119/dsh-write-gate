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
import { useEffect, useId, useState } from 'react'
import type { DetailPayload, DiffHunk, DiffLine, PreviewDetail, RememberState } from '../shared'
import { gateFace, type GateFace } from './remote'
import { diffStatText, fill } from './ui'

/** Prefix glyph per line kind. */
const SIGN: Record<DiffLine['kind'], string> = { context: ' ', add: '+', del: '-' }

/** Line class per kind. */
const LINE_CLASS: Record<DiffLine['kind'], string> = { context: 'wg-line-ctx', add: 'wg-line-add', del: 'wg-line-del' }

/** Flat-preview lines rendered before the client-side clip; past this the notice says so. */
const FLAT_LINE_LIMIT = 40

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

/** Files the approval will write, preferring the complete list the Host parsed. */
function filesOf(detail: PreviewDetail): string[] {
  const declared = detail.files ?? []
  if (declared.length > 0) return [...declared]
  const captured = new Set<string>()
  for (const hunk of detail.hunks ?? []) {
    if (hunk.path !== undefined && hunk.path !== '') captured.add(hunk.path)
  }
  return [...captured]
}

/** Props of {@link TruncationNotice}. */
export interface TruncationNoticeProps {
  /** DOM id the scroll region points at with `aria-describedby`. */
  readonly id: string
  /** Every file this approval will write, from the Host's parsed patch. */
  readonly files: readonly string[]
  /** How many of those files the shown diff actually covers. */
  readonly shownFiles: number
  /** Total files the approval writes. */
  readonly totalFiles: number
  /** Diff or preview lines currently rendered. */
  readonly lines: number
  /** Whether the body is the flat text fallback rather than structured hunks. */
  readonly flat: boolean
  /** Locale lookup. */
  readonly t: (key: string) => string
}

/**
 * The always-first-screen consent notice for a truncated preview.
 *
 * It sits above the scroll frame (not at its bottom) so the user sees, before deciding,
 * that the diff is incomplete and that approving still applies the whole change. For a
 * multi-file patch it also lists every file the approval will write, including files whose
 * diff was cut off entirely.
 * @param props - counts, file list and locale lookup.
 */
export function TruncationNotice({ id, files, shownFiles, totalFiles, lines, flat, t }: TruncationNoticeProps) {
  const lineText = fill(t(flat ? 'detail.truncatedFlat' : 'detail.truncatedLines'), { lines })
  const fileText =
    totalFiles > 1 && shownFiles < totalFiles ? fill(t('detail.truncatedFiles'), { shown: shownFiles, total: totalFiles }) : ''
  return (
    <div className="wg-diff-banner" id={id} role="alert" data-testid="truncation-notice">
      <span className="wg-diff-banner-icon" aria-hidden="true">
        !
      </span>
      <div className="wg-diff-banner-body">
        <strong className="wg-diff-banner-title">{t('detail.truncatedTitle')}</strong>
        <span className="wg-diff-banner-line">{lineText}</span>
        {fileText === '' ? null : <span className="wg-diff-banner-line">{fileText}</span>}
        {files.length === 0 ? null : (
          <>
            <span className="wg-diff-banner-line">{t('detail.willWrite')}</span>
            <ul className="wg-diff-banner-files">
              {files.map((file) => (
                <li key={file} className="wg-diff-banner-file">
                  {file}
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
    </div>
  )
}

/** Props of {@link DetailBody}. */
export interface DetailBodyProps {
  /** Captured preview to render. */
  readonly detail: PreviewDetail
  /** Locale lookup. */
  readonly t: (key: string) => string
}

/**
 * Render one captured preview: the truncation notice first, then the scrollable diff.
 *
 * Pure and exported so the first-screen consent notice, the file list and the counts can be
 * asserted from rendered DOM without a browser.
 * @param props - preview and locale lookup.
 */
export function DetailBody({ detail, t }: DetailBodyProps) {
  const noteId = useId()
  const hunks = detail.hunks ?? []
  const files = filesOf(detail)
  const text = detail.text ?? ''

  if (hunks.length === 0) {
    const allLines = text === '' ? [] : text.split('\n')
    const shown = allLines.slice(0, FLAT_LINE_LIMIT)
    // The flat fallback clips at 40 lines client-side, so it is truncated even when the Host
    // did not set the flag (for example an older Host with a long plain preview).
    const cut = detail.truncated === true || allLines.length > FLAT_LINE_LIMIT
    return (
      <>
        {cut ? (
          <TruncationNotice
            id={noteId}
            files={files}
            // A flat preview has no per-file structure, so it covers zero structured files.
            shownFiles={0}
            totalFiles={files.length}
            lines={shown.length}
            flat
            t={t}
          />
        ) : null}
        <div
          className="wg-diff"
          tabIndex={0}
          role="region"
          aria-label={t('detail.title')}
          aria-describedby={cut ? noteId : undefined}
        >
          <div className="wg-plain">
            {shown.map((line, index) => (
              <div key={index} className="wg-plain-line">
                {line === '' ? ' ' : line}
              </div>
            ))}
          </div>
        </div>
      </>
    )
  }

  const groups = byFile(hunks)
  const cut = detail.truncated === true
  const shownFiles = new Set(groups.map((group) => group.path).filter((path): path is string => path !== undefined)).size
  const totalFiles = Math.max(files.length, shownFiles)
  let lines = 0
  for (const hunk of hunks) lines += hunk.lines.length

  return (
    <>
      {cut ? (
        <TruncationNotice
          id={noteId}
          files={files}
          shownFiles={Math.min(shownFiles, totalFiles)}
          totalFiles={totalFiles}
          lines={lines}
          flat={false}
          t={t}
        />
      ) : null}
      <div
        className="wg-diff"
        tabIndex={0}
        role="region"
        aria-label={t('detail.title')}
        aria-describedby={cut ? noteId : undefined}
      >
        {groups.map((group, index) =>
          group.path === undefined ? (
            <div key={`anonymous-${String(index)}`} className="wg-file">
              {group.hunks.map((hunk, hunkIndex) => (
                <HunkView key={`${hunk.header}-${String(hunkIndex)}`} hunk={hunk} t={t} />
              ))}
            </div>
          ) : (
            <FileSection key={`${group.path}-${String(index)}`} path={group.path} hunks={group.hunks} t={t} />
          ),
        )}
      </div>
    </>
  )
}

/**
 * Props of {@link RememberChoice}.
 */
export interface RememberChoiceProps {
  /** Whether the call can be remembered and whether the user opted in. */
  readonly state: RememberState
  /** Disable the checkbox while the Host is applying a toggle. */
  readonly busy?: boolean
  /** Last failed toggle message, announced as an alert. */
  readonly error?: string | null
  /** Called with the requested checkbox value. */
  readonly onToggle: (next: boolean) => void
  /** Locale lookup. */
  readonly t: (key: string) => string
}

/**
 * The approval card's explicit “Remember this tool and file for this session” option.
 *
 * This is not the platform's Allow button: clicking Allow returns `allowed-once` and stays
 * one-shot. Only ticking this box — and only when `rememberApprovals` is enabled — opts this
 * call in to a session grant (see the Host's `writeGate.remember`). Rendered as a pure
 * component so the accessible name, hint link and checked state are asserted from DOM.
 * @param props - state, busy/error flags, toggle callback and locale lookup.
 */
export function RememberChoice({ state, busy = false, error = null, onToggle, t }: RememberChoiceProps) {
  const hintId = useId()
  if (!state.available && error === null) return null
  return (
    <div className="wg-remember">
      <label className="wg-remember-label">
        <input
          type="checkbox"
          className="wg-check-input wg-remember-input"
          checked={state.requested}
          disabled={busy || !state.available}
          aria-describedby={hintId}
          onChange={(event) => {
            onToggle(event.target.checked)
          }}
        />
        <span className="wg-remember-text">
          <span className="wg-remember-title">{t('detail.remember')}</span>
          <span className="wg-remember-hint" id={hintId}>
            {t('detail.rememberHint')}
          </span>
        </span>
      </label>
      {error === null ? null : (
        <p className="wg-msg wg-msg-bad wg-remember-error" role="alert">
          {error}
        </p>
      )}
    </div>
  )
}

/**
 * Send the explicit remember opt-in for one call and return the Host's resulting state.
 *
 * Kept separate from the component so the wiring (exact request shape, failure fallback,
 * no call without a call id) is unit testable without a browser. The card's Allow button is
 * untouched: ticking the box is the only path that can lead to a session grant.
 * @param api - Remote face carrying `remember`.
 * @param callId - tool call id the card is showing.
 * @param remember - whether the user ticked the box.
 * @returns the Host state, or `null` when the toggle failed or no call id exists.
 */
export async function sendRemember(
  api: Pick<GateFace, 'remember'>,
  callId: string,
  remember: boolean,
): Promise<RememberState | null> {
  if (callId === '') return null
  try {
    const result = await api.remember({ callId, remember })
    return result.ok ? result.value : null
  } catch {
    return null
  }
}

/**
 * Render the preview captured for one tool call.
 * @param props - correlated tool call id and locale lookup.
 */
export function ApprovalDetail({ callId, t }: ApprovalDetailProps) {
  const [detail, setDetail] = useState<DetailPayload | null>(null)
  const [failed, setFailed] = useState(false)
  const [remember, setRemember] = useState<RememberState | null>(null)
  const [rememberBusy, setRememberBusy] = useState(false)
  const [rememberFailed, setRememberFailed] = useState(false)
  const tr = t ?? ((key: string): string => key)

  useEffect(() => {
    if (callId === undefined || callId === '') return
    const api = gateFace()
    if (api === null) return
    let live = true
    void api.detail({ callId }).then(
      (result) => {
        if (!live) return
        if (result.ok) {
          setDetail(result.value)
          setRemember(result.value.remember ?? null)
        }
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

  /** Send the explicit remember opt-in; failures revert the box and announce an alert. */
  const toggleRemember = (next: boolean): void => {
    if (callId === undefined || callId === '') return
    const api = gateFace()
    if (api === null) return
    setRememberBusy(true)
    setRememberFailed(false)
    void sendRemember(api, callId, next).then((state) => {
      if (state === null) setRememberFailed(true)
      else setRemember(state)
    }).finally(() => setRememberBusy(false))
  }

  if (gateFace() === null) {
    return (
      <p className="wg-msg" role="status">
        {tr('detail.noRemote')}
      </p>
    )
  }
  if (failed) {
    return (
      <p className="wg-msg wg-msg-bad" role="alert">
        {tr('detail.failed')}
      </p>
    )
  }
  if (detail === null) {
    return (
      <p className="wg-msg" role="status" aria-live="polite">
        {tr('detail.loading')}
      </p>
    )
  }
  // The Host keeps only the most recent previews; an evicted call must say so instead of
  // rendering nothing at all. The remember option is still offered when the call is
  // pending, even if its diff was evicted.
  const noPreview = (detail.text ?? '') === '' && (detail.hunks?.length ?? 0) === 0
  return (
    <>
      {remember === null ? null : (
        <RememberChoice
          state={remember}
          busy={rememberBusy}
          error={rememberFailed ? tr('detail.rememberFailed') : null}
          onToggle={toggleRemember}
          t={tr}
        />
      )}
      {noPreview ? (
        <p className="wg-msg" role="status">
          {tr('tab.noDetail')}
        </p>
      ) : (
        <DetailBody detail={detail} t={tr} />
      )}
    </>
  )
}
