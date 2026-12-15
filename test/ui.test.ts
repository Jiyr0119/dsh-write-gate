/**
 * The client half's pure helpers: the diffstat text and the outcome tone.
 *
 * `ui.ts` is imported without a DOM on purpose — `injectStyles()` guards on `document`, and
 * these two functions are what the panel and the diff render from, so they are tested here
 * rather than through a rendered component.
 */
import { describe, expect, it } from 'vitest'
import { diffStatText, outcomeTone } from '../src/client/ui'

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
    expect(outcomeTone('asked')).toBe('idle')
  })
})
