/**
 * The client half's pure helpers: the diffstat text and the outcome tone.
 *
 * `ui.ts` is imported without a DOM on purpose — `injectStyles()` guards on `document`, and
 * these two functions are what the panel and the diff render from, so they are tested here
 * rather than through a rendered component.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { CSS, diffStatText, entryKey, fill, injectStyles, outcomeTone } from '../src/client/ui'

/** Minimal `<style>` element the fake document tracks. */
interface FakeStyle {
  tagName: string
  id: string
  textContent: string | null
}

/** A DOM stub just large enough for `injectStyles`: one head and style elements found by id. */
function fakeDocument(initial: readonly FakeStyle[] = []): { doc: Document; styles: FakeStyle[] } {
  const styles = [...initial]
  const doc = {
    getElementById: (id: string) => styles.find((style) => style.id === id) ?? null,
    createElement: (tag: string): FakeStyle => ({ tagName: tag.toUpperCase(), id: '', textContent: null }),
    head: {
      appendChild: (style: FakeStyle): FakeStyle => {
        styles.push(style)
        return style
      },
    },
  }
  return { doc: doc as unknown as Document, styles }
}

describe('injectStyles', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('replaces a stale stylesheet in place when a hot update leaves the old tag behind', () => {
    const stale = '.wg-stale-from-the-previous-bundle { color: red; }'
    const { doc, styles } = fakeDocument([
      { tagName: 'STYLE', id: 'dsh-write-gate-styles', textContent: stale },
    ])
    vi.stubGlobal('document', doc)

    injectStyles()

    expect(styles).toHaveLength(1)
    expect(styles[0]?.id).toBe('dsh-write-gate-styles')
    expect(styles[0]?.textContent).toBe(CSS)
    expect(styles[0]?.textContent).not.toContain('wg-stale')

    // Repeated calls stay idempotent: one tag, same sheet, nothing stacked.
    injectStyles()
    expect(styles).toHaveLength(1)
    expect(styles[0]?.textContent).toBe(CSS)
  })

  it('creates and appends exactly one stylesheet when the page has none', () => {
    const { doc, styles } = fakeDocument()
    vi.stubGlobal('document', doc)

    injectStyles()
    injectStyles()

    expect(styles).toHaveLength(1)
    expect(styles[0]?.tagName).toBe('STYLE')
    expect(styles[0]?.id).toBe('dsh-write-gate-styles')
    expect(styles[0]?.textContent).toBe(CSS)
  })

  it('does not throw when there is no document', () => {
    vi.stubGlobal('document', undefined)
    expect(() => injectStyles()).not.toThrow()
  })
})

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
    expect(CSS).toMatch(/\.wg-remember-label \{[^}]*min-height: 24px/u)
  })

  it('uses no label-tertiary text (light #81858c is 3.7:1) and keeps body metadata on secondary', () => {
    expect((CSS.match(/label-tertiary/gu) ?? []).length).toBe(0)
    for (const selector of ['.wg-status-note', '.wg-label', '.wg-time', '.wg-msg', '.wg-foot', '.wg-field-hint', '.wg-note']) {
      const block = new RegExp(`${selector.replace('.', '\\.')} \\{[^}]*\\}`, 'u').exec(CSS)?.[0] ?? ''
      expect(block, selector).not.toBe('')
    }
    expect(CSS).toMatch(/\.wg-status-note \{[^}]*label-secondary/u)
    expect(CSS).toMatch(/\.wg-msg \{[^}]*label-secondary/u)
    expect(CSS).toMatch(/\.wg-field-hint \{[^}]*label-secondary/u)
    // Diff gutters/sign/stat, chevrons and error copy all moved off tertiary/red text.
    for (const selector of ['.wg-old, .wg-new', '.wg-sign', '.wg-chev', '.wg-add', '.wg-del']) {
      const block = new RegExp(`${selector.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')} \\{[^}]*\\}`, 'u').exec(CSS)?.[0] ?? ''
      expect(block, selector).toContain('label-secondary')
    }
  })

  it('never uses a state token as body text colour: tone lives in dots, borders and rules', () => {
    // Light state-success-primary (#22c55e) is 2.28:1 and state-warn-primary (#f59e0b) is
    // 2.15:1 on white; red-600 is 4.498:1. All are below AA for 11-12px copy.
    // `color:` as a whole property, not `background-color:` / `border-color:`.
    expect(CSS).not.toMatch(/(?:^|[;{\s])color:\s*var\(--dsw-alias-state-/mu)
    expect(CSS).toMatch(/\.wg-status-title \{[^}]*label-primary/u)
    expect(CSS).toMatch(/\.wg-outcome \{[^}]*label-primary/u)
    expect(CSS).toMatch(/\.wg-msg-bad \{[^}]*label-primary/u)
    expect(CSS).toMatch(/\.wg-field-error \{[^}]*label-primary/u)
    expect(CSS).toMatch(/\.wg-tone-ready, \.wg-tone-warn, \.wg-tone-off, \.wg-tone-degraded \{[^}]*label-primary/u)
    // The colour that remains is a non-text cue: dot backgrounds / outcome dot custom prop.
    expect(CSS).toMatch(/\.wg-out-ok \{ --wg-outcome-color: var\(--dsw-alias-state-success-primary/u)
    expect(CSS).toMatch(/\.wg-tone-ready \.wg-dot \{ background: var\(--dsw-alias-state-success-primary/u)
  })

  it('has AA (>4.5:1) light fallbacks for every text colour on the surfaces it sits on', () => {
    /** Relative luminance of a 6-digit hex colour. */
    const luminance = (hex: string): number => {
      const value = hex.replace('#', '')
      const channels = [0, 2, 4].map((at) => Number.parseInt(value.slice(at, at + 2), 16) / 255)
      const linear = channels.map((channel) => (channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4))
      return 0.2126 * (linear[0] ?? 0) + 0.7152 * (linear[1] ?? 0) + 0.0722 * (linear[2] ?? 0)
    }
    const contrast = (a: string, b: string): number => {
      const [high, low] = [luminance(a), luminance(b)].sort((left, right) => right - left)
      return ((high ?? 0) + 0.05) / ((low ?? 0) + 0.05)
    }
    const surfaces = ['#ffffff', '#f9fafb', '#e6f4e7', '#edf7ed', '#fce6e2', '#fdece9', '#fef5e7']
    // label-secondary fallback is #61666b; label-primary fallback is #0f1115; warn banner title
    // and error copy use label-primary; marker signs are decorative glyphs (aria-hidden).
    for (const surface of surfaces) {
      expect(contrast('#61666b', surface), `#61666b on ${surface}`).toBeGreaterThanOrEqual(4.5)
      expect(contrast('#0f1115', surface), `#0f1115 on ${surface}`).toBeGreaterThanOrEqual(4.5)
    }
    // The red token is a non-text rule; red-600 on white is not used for 11-12px copy.
    expect(CSS).toMatch(/\.wg-msg-bad \{[^}]*border-left: 2px solid var\(--dsw-alias-state-error-primary/u)
  })
})

describe('star prompt styles', () => {
  it('styles the Star section with wg tokens, narrow-width wrapping and a visible focus ring', () => {
    expect(CSS).toMatch(/\.wg-star-section \{[^}]*border-top: 1px solid var\(--dsw-alias-border-l1/u)
    expect(CSS).toMatch(/\.wg-star-row \{[^}]*flex-wrap: wrap/u)
    expect(CSS).toMatch(/\.wg-star-label \{[^}]*color: var\(--dsw-alias-label-primary/u)
    expect(CSS).toMatch(/\.wg-star-link \{[^}]*color: var\(--dsw-alias-label-primary/u)
    expect(CSS).toMatch(/\.wg-star-link:focus-visible \{[^}]*outline: 2px solid var\(--dsw-alias-state-business-primary/u)
  })
})
