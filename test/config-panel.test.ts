/**
 * The row configuration page's accessibility contract.
 *
 * The final UX pass flagged this page for AA hard failures: the loading state was a bare
 * "…", a failed save was a plain paragraph with no live role, an out-of-range number had no
 * `aria-invalid`/`aria-describedby`, and a successful save was silent. These render the real
 * `ConfigPanelView` and assert the DOM the user (and a screen reader) gets.
 */
import { createElement } from 'react'
import type { ComponentType } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { apply } from '../src/client/index'
import { ConfigPanel, ConfigPanelView } from '../src/client/config-panel'
import type { ConfigPanelViewProps, ConfigSnapshot } from '../src/client/config-panel'
import { DICTS } from '../src/client/locales'
import { FakeSlotRegistry, createFakeContext, fakeConfigForms } from './slots-fake'

const t = (key: string): string => DICTS.en[key] ?? key

/** This repository's GitHub URL; the Star CTA must point here, never at the reference plugin. */
const STAR_REPO_URL = 'https://github.com/Jiyr0119/dsh-write-gate'

/** Decode the few HTML entities React emits inside copy (apostrophes, ampersands). */
function decodeEntities(text: string): string {
  return text
    .replace(/&#x27;/gu, "'")
    .replace(/&quot;/gu, '"')
    .replace(/&lt;/gu, '<')
    .replace(/&gt;/gu, '>')
    .replace(/&amp;/gu, '&')
}

/** The rendered Star ask text. */
function starAsk(html: string): string | null {
  const match = /<span class="wg-star-label">([^<]*)<\/span>/u.exec(html)
  return match === null ? null : decodeEntities(match[1] ?? '')
}

/** The single Star CTA anchor, with its localized label captured. */
function starAnchor(html: string): { tag: string; label: string } | null {
  const match = /<a[^>]*class="wg-star-link"[^>]*>([^<]*)<\/a>/u.exec(html)
  return match === null ? null : { tag: match[0], label: decodeEntities(match[1] ?? '') }
}

/** A ready snapshot with the two budget fields. */
const ready: ConfigSnapshot = {
  status: 'ready',
  writable: true,
  revision: 1,
  value: { enabled: true, rememberApprovals: false, previewChars: 400, detailChars: 4000 },
}

/** Render the form with the given overrides. */
function render(overrides: Partial<ConfigPanelViewProps> = {}): string {
  const props: ConfigPanelViewProps = {
    snapshot: ready,
    t,
    failure: null,
    notice: null,
    invalid: {},
    onToggle: () => undefined,
    onNumber: () => undefined,
    ...overrides,
  }
  return renderToStaticMarkup(createElement(ConfigPanelView, props))
}

describe('ConfigPanelView / status and failure roles', () => {
  it('announces the loading state as a status region', () => {
    const html = render({ snapshot: { ...ready, status: 'loading' } })
    expect(html).toContain('role="status"')
    expect(html).toContain('Loading settings…')
    expect(html).not.toContain('role="alert"')
  })

  it('announces a failed save with role="alert"', () => {
    const html = render({ failure: t('config.failed') })
    expect(html).toContain('role="alert"')
    expect(html).toContain(t('config.failed'))
  })

  it('keeps a polite live region mounted for the save confirmation', () => {
    const idle = render()
    expect(idle).toContain('aria-live="polite"')
    expect(idle).toContain('class="wg-sr-only"')
    const saved = render({ notice: t('config.saved') })
    expect(saved).toContain('aria-live="polite"')
    expect(saved).toContain(t('config.saved'))
  })
})

describe('ConfigPanelView / numeric validation', () => {
  it('marks an invalid number with aria-invalid and describes it by hint + error', () => {
    const html = render({ invalid: { previewChars: t('config.invalid') } })
    // The error text is itself an alert, so the change is announced when it appears.
    expect(html).toContain('id="wg-previewChars-error"')
    expect(html).toContain('role="alert"')
    expect(html).toMatch(/aria-invalid="true"/u)
    expect(html).toMatch(/aria-describedby="wg-previewChars-hint wg-previewChars-error"/u)
    // The untouched field keeps only its hint in aria-describedby.
    expect(html).toMatch(/aria-describedby="wg-detailChars-hint"/u)
  })

  it('leaves a valid field without aria-invalid and keeps hint ids unique', () => {
    const html = render()
    expect(html).not.toContain('aria-invalid')
    expect(html).toContain('id="wg-previewChars-hint"')
    expect(html).toContain('id="wg-detailChars-hint"')
    expect(html).not.toContain('wg-previewChars-error')
  })

  it('renders read-only profiles with disabled inputs and the read-only note', () => {
    const html = render({ snapshot: { ...ready, writable: false } })
    expect(html).toContain(t('config.readonly'))
    expect((html.match(/disabled=""/gu) ?? []).length).toBe(4)
  })
})

describe('ConfigPanel / form ownership', () => {
  it('renders a read-only fallback when the form prop is not a configForms face', () => {
    // `plugins.row.config`'s owner props also carry a `form` (ConfigPageForm). If it ever
    // reaches this component instead of ours, the page must degrade — not throw
    // `getSnapshot is not a function` and blank the Plugins page.
    const ownerForm = { view: 'page' } // ConfigPageForm-shaped, no getSnapshot/subscribe/set
    const html = renderToStaticMarkup(createElement(ConfigPanel, { t, view: 'page', form: ownerForm as never }))
    expect(html).toContain(t('config.unavailable'))
    expect(html).not.toContain(t('config.enabled'))
  })

  it('keeps its own configForms face even though the slot owner passes form and view', () => {
    const slots = new FakeSlotRegistry()
    slots.declare('plugins.row.config', 'keyed')
    const { ctx, dispose } = createFakeContext({ slots, configForms: fakeConfigForms() })
    apply(ctx)
    const entry = slots.winner('plugins.row.config')
    expect(entry).toBeDefined()
    // Render the registered component the Plugins page calls: owner props first, and
    // `form` from the owner must not override the face the plugin registered with.
    const Registered = entry!.component as ComponentType<Record<string, unknown>>
    const html = renderToStaticMarkup(createElement(Registered, { view: 'page', form: { view: 'page' } }))
    expect(html).toContain(t('config.enabled'))
    expect(html).not.toContain(t('config.unavailable'))
    dispose()
  })
})

describe('ConfigPanelView / star prompt', () => {
  it('renders the localized Star ask with a plain external CTA to this repository', () => {
    const html = render()
    expect(html).toContain('class="wg-star-section"')
    expect(starAsk(html)).toBe(t('star.ask'))
    const anchor = starAnchor(html)
    expect(anchor, 'star anchor').not.toBeNull()
    expect(anchor?.tag).toContain(`href="${STAR_REPO_URL}"`)
    expect(anchor?.tag).toContain('target="_blank"')
    expect(anchor?.tag).toContain('rel="noreferrer"')
    // The visible label comes from the dictionary, not a hardcoded string.
    expect(anchor?.label).toBe(t('star.cta'))
  })

  it('places the Star section after the form and its error alert, as an independent block', () => {
    const html = render({ failure: t('config.failed') })
    const errorAt = html.indexOf(t('config.failed'))
    const starAt = html.indexOf('class="wg-star-section"')
    expect(errorAt).toBeGreaterThan(-1)
    expect(starAt).toBeGreaterThan(errorAt)
    // The form closes before the section opens, so it is not a form field.
    expect(html).toMatch(/<\/div><div class="wg-star-section">/u)
    expect(html.endsWith('</div>')).toBe(true)
  })

  it('uses the Chinese dictionary for star.ask / star.cta while keeping the same repository URL', () => {
    const tz = (key: string): string => DICTS.zh[key] ?? key
    const html = render({ t: tz })
    expect(starAsk(html)).toBe(tz('star.ask'))
    const anchor = starAnchor(html)
    expect(anchor?.label).toBe(tz('star.cta'))
    expect(anchor?.tag).toContain(`href="${STAR_REPO_URL}"`)
  })

  it('keeps the Star CTA visible while loading, unavailable and in the read-only fallback', () => {
    for (const snapshot of [
      { ...ready, status: 'loading' as const },
      { ...ready, status: 'unavailable' as const },
    ]) {
      const html = render({ snapshot })
      expect(starAsk(html)).toBe(t('star.ask'))
      expect(html).toContain(`href="${STAR_REPO_URL}"`)
      expect(html).toContain('target="_blank"')
      expect(html).toContain('rel="noreferrer"')
    }
    const fallback = renderToStaticMarkup(
      createElement(ConfigPanel, { t, view: 'page', form: { view: 'page' } as never }),
    )
    expect(fallback).toContain(t('config.unavailable'))
    expect(starAsk(fallback)).toBe(t('star.ask'))
    expect(fallback).toContain(`href="${STAR_REPO_URL}"`)
  })
})
