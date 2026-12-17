/**
 * The client half's pure helpers: the diffstat text and the outcome tone.
 *
 * `ui.ts` is imported without a DOM on purpose — `injectStyles()` guards on `document`, and
 * these two functions are what the panel and the diff render from, so they are tested here
 * rather than through a rendered component.
 */
import { describe, expect, it } from 'vitest'
import { CSS, diffStatText, entryKey, fill, outcomeTone } from '../src/client/ui'

describe('diffStatText', () => {
  it('drops a zero side, so an insertion is just +n', () => {
    expect(diffStatText(7, 0)).toBe('+7')
    expect(diffStatText(0, 2)).toBe('\u22122')
  })

  it('joins both sides with a space and a typographic minus', () => {
    expect(diffStatText(5, 1)).toBe('+5 \u22121')
    expect(diffStatText(12, 34)).toBe('+12 \u221234')
  })

  it('renders nothing when the change is empty', () => {
    expect(diffStatText(0, 0)).toBe('')
  })
})

describe('outcomeTone', () => {
  it('draws every allow as success, including a remembered grant', () => {
    expect(outcomeTone('allowed-once')).toBe('ok')
    expect(outcomeTone('remembered')).toBe('ok')
  })

  it('separates rejection, cancellation and a pending ask', () => {
    expect(outcomeTone('rejected')).toBe('bad')
    expect(outcomeTone('cancelled')).toBe('warn')
    expect(outcomeTone('unavailable')).toBe('idle')
    // A pending ask is waiting on the user, so it reads as in-progress rather than ended.
    expect(outcomeTone('asked')).toBe('warn')
  })
})

describe('fill', () => {
  it('replaces every named placeholder with its value', () => {
    expect(fill('Exported {entries} entries with {previews} diffs.', { entries: 12, previews: 8 })).toBe(
      'Exported 12 entries with 8 diffs.',
    )
  })

  it('keeps an unknown placeholder verbatim instead of printing undefined', () => {
    expect(fill('Hi {name}, {missing}.', { name: 'Sam' })).toBe('Hi Sam, {missing}.')
  })
})

describe('entryKey', () => {
  it('keys a row by its call id, so a settled outcome does not remount it', () => {
    const after = entryKey({ at: 1_000, callId: 'c1' }, 0)
    const settled = entryKey({ at: 2_000, callId: 'c1' }, 0)
    expect(after).toBe(settled)
    expect(after).toBe('call:c1')
  })

  it('falls back to time and position when no call id was recorded', () => {
    expect(entryKey({ at: 1_000 }, 2)).toBe('at:1000:2')
    expect(entryKey({ at: 1_000, callId: '' }, 2)).toBe('at:1000:2')
    expect(entryKey({ at: 1_000 }, 2)).not.toBe(entryKey({ at: 1_000 }, 3))
  })
})

describe('stylesheet / AA targets', () => {
  it('gives the small text controls a 24px target', () => {
    expect(CSS).toMatch(/\.wg-ghost \{[^}]*min-height: 24px/u)
    expect(CSS).toMatch(/\.wg-hunkhead \{[^}]*min-height: 24px/u)
  })

  it('keeps label-tertiary for decoration/disabled only and promotes body metadata', () => {
    // The final UX pass counted 15 occurrences; the three left are the chevron, diff line
    // numbers and the diff sign — all decorative.
    expect((CSS.match(/label-tertiary/gu) ?? []).length).toBe(3)
    for (const selector of ['.wg-status-note', '.wg-label', '.wg-time', '.wg-msg', '.wg-foot', '.wg-field-hint', '.wg-note']) {
      const block = new RegExp(`${selector.replace('.', '\\.')} \\{[^}]*\\}`, 'u').exec(CSS)?.[0] ?? ''
      expect(block, selector).not.toBe('')
    }
    expect(CSS).toMatch(/\.wg-status-note \{[^}]*label-secondary/u)
    expect(CSS).toMatch(/\.wg-msg \{[^}]*label-secondary/u)
    expect(CSS).toMatch(/\.wg-field-hint \{[^}]*label-secondary/u)
  })
})
