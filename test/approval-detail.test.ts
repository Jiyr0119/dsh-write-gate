/**
 * Informed consent for a truncated preview.
 *
 * The Host budgets the captured diff; approval still applies the whole change. For a
 * multi-file patch the body can stop before a whole file, so the card must say "truncated",
 * say how many files are shown, and list every file the approval writes — on the first
 * screen, not at the bottom of the scroll frame.
 */
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { summarize } from '../src/index'
import { DetailBody } from '../src/client/approval-detail'
import { DICTS } from '../src/client/locales'
import type { DiffHunk, GatePlan, PreviewDetail } from '../src/shared'

const t = (key: string): string => DICTS.en[key] ?? key

/** Two rendered hunks for two of the five files the patch touches. */
const hunks: readonly DiffHunk[] = ['docs/a.md', 'docs/b.md'].map((path, index) => ({
  header: `@@ -${String(index + 1)},2 +${String(index + 1)},2 @@`,
  path,
  oldStart: index + 1,
  oldCount: 2,
  newStart: index + 1,
  newCount: 2,
  lines: [
    { kind: 'del', text: 'old', oldLine: index + 1 },
    { kind: 'add', text: 'new', newLine: index + 1 },
  ],
}))

const files = ['docs/a.md', 'docs/b.md', 'src/c.ts', 'src/d.ts', 'src/e.ts']

/** A truncated multi-file patch: the body covers two of its five files. */
const truncated: PreviewDetail = {
  text: 'patch: 40 lines, 5 files',
  hunks,
  files,
  truncated: true,
}

const plan: GatePlan = {
  tool: 'apply_patch',
  files,
  reason: 'write-gate: apply_patch',
  displayReason: 'write-gate: apply_patch',
}

/** Render the detail body the card shows. */
function render(detail: PreviewDetail): string {
  return renderToStaticMarkup(createElement(DetailBody, { detail, t }))
}

describe('DetailBody / truncated patch', () => {
  it('puts the consent notice above the diff, on the first screen', () => {
    const html = render(truncated)
    expect(html).toContain('data-testid="truncation-notice"')
    expect(html).toContain('Preview truncated — approving still applies the full change.')
    const notice = html.indexOf('data-testid="truncation-notice"')
    expect(notice).toBeGreaterThanOrEqual(0)
    // The scroll frame and its rows come after the notice, so it is visible before scrolling.
    expect(notice).toBeLessThan(html.indexOf('class="wg-diff"'))
    expect(notice).toBeLessThan(html.indexOf('wg-filehead'))
  })

  it('states how many lines and files the body actually shows', () => {
    const html = render(truncated)
    expect(html).toContain('Only the first 4 diff lines are shown.')
    expect(html).toContain('Showing 2 of 5 files.')
  })

  it('lists every file the approval will write, including the hidden ones', () => {
    const html = render(truncated)
    expect(html).toContain('Files this approval will write:')
    for (const file of files) expect(html, file).toContain(file)
  })

  it('points the diff region at the notice for screen readers', () => {
    const html = render(truncated)
    const id = /data-testid="truncation-notice"[^>]*id="([^"]+)"|id="([^"]+)"[^>]*data-testid="truncation-notice"/u.exec(html)
    const noteId = id?.[1] ?? id?.[2]
    expect(noteId).toBeDefined()
    expect(html).toContain(`aria-describedby="${String(noteId)}"`)
  })

  it('keeps the title file count consistent with the notice and the file list', () => {
    const title = summarize(plan, truncated)
    // The title states the truncation and how many of the touched files are shown ...
    expect(title.en).toContain('Patch 5 files (2 shown)')
    expect(title.en).not.toContain('≥')
    expect(title.en).toContain('at least')
    expect(title.en).toContain('preview cut')
    expect(title.zh).toContain('补丁 5 个文件(已显示 2 个)')
    expect(title.zh).not.toContain('≥')
    expect(title.zh).toContain('至少')
    expect(title.zh).toContain('预览已截断')
    // ... and the notice + list show the same 2 of 5 totals.
    const html = render(truncated)
    expect(html).toContain('Showing 2 of 5 files.')
    for (const file of files) expect(html, file).toContain(file)
  })

  it('shows no notice when the captured diff is complete', () => {
    const html = render({ ...truncated, truncated: false })
    expect(html).not.toContain('data-testid="truncation-notice"')
    expect(html).not.toContain('aria-describedby')
    expect(html).toContain('wg-filehead')
  })

  it('explains a truncated flat fallback and clips it at 40 lines', () => {
    const text = Array.from({ length: 50 }, (_, index) => `line ${String(index)}`).join('\n')
    const html = render({ text, files: ['src/a.ts'], truncated: true })
    expect(html).toContain('data-testid="truncation-notice"')
    expect(html).toContain('Only the first 40 preview lines are shown.')
    expect(html).toContain('Files this approval will write:')
    expect(html).toContain('src/a.ts')
    expect((html.match(/wg-plain-line/gu) ?? []).length).toBe(40)
  })

  it('does not claim a file split for a single-file truncation', () => {
    const single: PreviewDetail = {
      text: '~ src/a.ts: 40 → 40 lines',
      hunks: [{ ...hunks[0]!, path: 'src/a.ts' }],
      files: ['src/a.ts'],
      truncated: true,
    }
    const html = render(single)
    expect(html).toContain('Only the first 2 diff lines are shown.')
    expect(html).not.toContain('of 1 files')
    expect(html).toContain('Files this approval will write:')
  })
})
