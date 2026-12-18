/**
 * The audit tab's export failure must outlive the two-second trail poll.
 *
 * The regression this guards: a single `error` state was cleared at the start of every
 * `load()`, so `role="alert"` for a failed export vanished on the next tick. These tests
 * combine the pure error pair (poll/export interaction) with rendered DOM output, so both
 * the state transition and the alert the user actually sees are pinned.
 */
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { PANEL_ERRORS_NONE, clearError, reportError } from '../src/client/panel-errors'
import { EmptyState, GrantList, PanelMessages, StatusBlock, collapseRowOnEscape, statusLine } from '../src/client/panel'
import { DICTS } from '../src/client/locales'
import type { StatusPayload } from '../src/shared'

/** Minimal locale lookup: the keys these tests exercise, verbatim otherwise. */
const t = (key: string): string =>
  ({
    'tab.exporting': 'Exporting the trail…',
    'tab.exportProgress': 'Exporting {done}/{total}…',
    'tab.cancelExport': 'Cancel export',
    'tab.exportFailed': 'Could not export the trail. Try again.',
  })[key] ?? key

/** Render the message strip the tab shows under its header. */
function render(
  errors = PANEL_ERRORS_NONE,
  exporting = false,
  notice: string | null = null,
  progress: { done: number; total: number } | null = null,
  onCancel?: () => void,
): string {
  return renderToStaticMarkup(createElement(PanelMessages, { errors, exporting, progress, notice, t, ...(onCancel === undefined ? {} : { onCancel }) }))
}

/** Count `role="alert"` nodes in rendered markup. */
function alerts(html: string): number {
  return html.split('role="alert"').length - 1
}

describe('panel errors / polling', () => {
  it('keeps an export failure when the trail poll starts and clears only read errors', () => {
    const failed = reportError(PANEL_ERRORS_NONE, 'export', t('tab.exportFailed'))
    // This is exactly what the poll runs: clear the read slot before fetching.
    const afterPoll = clearError(failed, 'load')
    expect(afterPoll.load).toBeNull()
    expect(afterPoll.export).toBe(t('tab.exportFailed'))
    // ... and the user still sees the failure after that tick.
    expect(render(afterPoll)).toContain(t('tab.exportFailed'))
  })

  it('does not let a read failure clear the export failure either', () => {
    const failed = reportError(PANEL_ERRORS_NONE, 'export', t('tab.exportFailed'))
    const withReadFailure = reportError(failed, 'load', 'Could not read the audit trail. Refresh to try again.')
    expect(withReadFailure.export).toBe(t('tab.exportFailed'))
    expect(render(withReadFailure)).toContain(t('tab.exportFailed'))
  })

  it('keeps the sources in separate alert nodes', () => {
    const both = reportError(
      reportError(reportError(PANEL_ERRORS_NONE, 'export', t('tab.exportFailed')), 'load', 'read failed'),
      'action',
      'revoke failed',
    )
    const html = render(both)
    expect(alerts(html)).toBe(3)
    expect(html).toContain('Could not export the trail. Try again.')
    expect(html).toContain('read failed')
    expect(html).toContain('revoke failed')
  })

  it('clears the export failure only when a new export starts', () => {
    const failed = reportError(PANEL_ERRORS_NONE, 'export', t('tab.exportFailed'))
    const retrying = clearError(failed, 'export')
    expect(retrying).toEqual(PANEL_ERRORS_NONE)
    expect(render(retrying)).not.toContain(t('tab.exportFailed'))
  })

  it('leaves an already-clean pair untouched and never mutates the constant', () => {
    expect(clearError(PANEL_ERRORS_NONE, 'load')).toBe(PANEL_ERRORS_NONE)
    expect(clearError(PANEL_ERRORS_NONE, 'export')).toBe(PANEL_ERRORS_NONE)
    expect(clearError(PANEL_ERRORS_NONE, 'action')).toBe(PANEL_ERRORS_NONE)
    reportError(PANEL_ERRORS_NONE, 'load', 'boom')
    expect(PANEL_ERRORS_NONE).toEqual({ load: null, export: null, action: null })
  })

  it('renders progress, then the result, but not both', () => {
    expect(render(PANEL_ERRORS_NONE, true)).toContain(t('tab.exporting'))
    expect(render(PANEL_ERRORS_NONE, false, 'Export complete — entries: 3, diffs: 3.')).toContain('Export complete')
    expect(render(PANEL_ERRORS_NONE, true, 'stale')).not.toContain('stale')
  })

  it('keeps a persistent live region mounted before any message changes', () => {
    // WAI-ARIA: a live region must exist before its text updates. The strip renders it even
    // when idle, so the success/progress update is announced instead of a node appearing.
    const idle = render()
    expect(idle).toContain('aria-live="polite"')
    expect(idle).toContain('class="wg-sr-only"')

    const exporting = render(PANEL_ERRORS_NONE, true, null, { done: 2, total: 5 })
    expect(exporting).toContain('class="wg-sr-only"')
    expect(exporting).toContain('aria-live="polite"')
    expect(exporting).toContain('Exporting 2/5…')

    const done = render(PANEL_ERRORS_NONE, false, 'Export complete — entries: 5, diffs: 5.')
    expect(done).toContain('Export complete — entries: 5, diffs: 5.')
  })

  it('offers cancel while exporting without duplicating the status node', () => {
    const html = render(PANEL_ERRORS_NONE, true, null, { done: 1, total: 2 }, () => undefined)
    expect(html).toContain('Cancel export')
    // One persistent live region; the visible progress line is a plain <p>, not a second
    // status node (duplicate roles make screen readers announce twice).
    expect(html.split('role="status"').length - 1).toBe(1)
    expect(html).toContain('Exporting 1/2…')
  })
})

/** A ready, enabled status payload; override the degraded fields per test. */
function status(overrides: Partial<StatusPayload> = {}): StatusPayload {
  return {
    enabled: true,
    tools: ['write', 'edit', 'apply_patch'],
    allowPaths: [],
    previewChars: 400,
    detailChars: 4000,
    rememberApprovals: false,
    policy: 'ask',
    canPrompt: true,
    grants: [],
    degraded: false,
    ...overrides,
  }
}

describe('panel status / degraded banner', () => {
  const t = (key: string): string => DICTS.en[key] ?? key

  it('renders a distinct degraded block, never the idle "no gated call yet" copy', () => {
    const line = statusLine(status({ canPrompt: false, degraded: true, degradedReason: 'no-approval-seat' }), t)
    expect(line.tone).toBe('degraded')
    expect(line.title).toBe(t('status.degradedTitle'))
    expect(line.note).toContain('directly to disk')
    expect(line.title).not.toBe(t('status.idleTitle'))
    expect(line.note).not.toBe(t('status.idleNote'))

    const html = renderToStaticMarkup(createElement(StatusBlock, { line }))
    expect(html).toContain('wg-tone-degraded')
    expect(html).toContain(t('status.degradedTitle'))
    expect(html).toContain('directly to disk')
    expect(html).not.toContain(t('status.idleTitle'))
    expect(html).not.toContain(t('status.idleNote'))
  })

  it('says writes are refused when the policy could not be read', () => {
    const line = statusLine(status({ canPrompt: false, degraded: true, degradedReason: 'policy-error' }), t)
    expect(line.tone).toBe('degraded')
    expect(line.note).toContain('refused')
  })

  it('explains an explicit never policy as a degraded allow', () => {
    const line = statusLine(status({ policy: 'never', canPrompt: false, degraded: true, degradedReason: 'policy-never' }), t)
    expect(line.tone).toBe('degraded')
    expect(line.note).toContain('directly to disk')
    expect(line.note).toContain('never')
  })

  it('keeps the ordinary ready state when a prompt can reach the user', () => {
    const line = statusLine(status(), t)
    expect(line.tone).toBe('ready')
    expect(line.title).toBe(t('status.readyTitle'))
  })
})

describe('grant list / revoke accessible names', () => {
  it('names the tool and path in every revoke button', () => {
    const html = renderToStaticMarkup(
      createElement(GrantList, {
        grants: [
          { tool: 'write', path: 'src/a.ts' },
          { tool: 'edit', path: 'docs/b.md' },
        ],
        t: (key: string) => DICTS.en[key] ?? key,
        onRevoke: () => undefined,
      }),
    )
    // Two rows no longer expose the same bare "Revoke" name.
    expect(html).toContain('aria-label="Revoke write src/a.ts"')
    expect(html).toContain('aria-label="Revoke edit docs/b.md"')
  })
})

describe('empty state / live announcement', () => {
  const t = (key: string): string => DICTS.en[key] ?? key

  it('renders the empty trail inside a polite status region', () => {
    const html = renderToStaticMarkup(createElement(EmptyState, { t }))
    expect(html).toContain('class="wg-empty"')
    expect(html).toContain('role="status"')
    expect(html).toContain('aria-live="polite"')
    expect(html).toContain(t('tab.emptyTitle'))
    expect(html).toContain(t('tab.emptyNote'))
  })
})

describe('row Escape collapse', () => {
  /** Minimal keydown event that records the handlers the row calls on it. */
  function keydown(key: string): {
    event: Parameters<typeof collapseRowOnEscape>[0]
    state: { prevented: boolean; stopped: boolean; focused: boolean }
  } {
    const state = { prevented: false, stopped: false, focused: false }
    return {
      state,
      event: {
        key,
        preventDefault: () => {
          state.prevented = true
        },
        stopPropagation: () => {
          state.stopped = true
        },
        currentTarget: {
          querySelector: (selector: string) =>
            selector === '.wg-row'
              ? {
                  focus: () => {
                    state.focused = true
                  },
                }
              : null,
        },
      },
    }
  }

  it('collapses an expanded row on Escape, keeps focus on its button and stops the platform handler', () => {
    const harness = keydown('Escape')
    let collapsed = 0
    const handled = collapseRowOnEscape(harness.event, true, () => {
      collapsed += 1
    })
    expect(handled).toBe(true)
    expect(collapsed).toBe(1)
    expect(harness.state.prevented).toBe(true)
    expect(harness.state.stopped).toBe(true)
    expect(harness.state.focused).toBe(true)
  })

  it('ignores Escape on a collapsed row and other keys on an expanded row', () => {
    const collapsed = keydown('Escape')
    let calls = 0
    expect(collapseRowOnEscape(collapsed.event, false, () => {
      calls += 1
    })).toBe(false)
    expect(calls).toBe(0)
    expect(collapsed.state.prevented).toBe(false)
    expect(collapsed.state.focused).toBe(false)

    const enter = keydown('Enter')
    expect(collapseRowOnEscape(enter.event, true, () => {
      calls += 1
    })).toBe(false)
    expect(calls).toBe(0)
    expect(enter.state.prevented).toBe(false)
  })
})
