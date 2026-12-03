import { describe, expect, it } from 'vitest'
import { Config } from '../src/index'

/** Schemastery exposes `.volatile()` fields as live getters. */
interface LiveField<T> { get(): T }

const resolve = (input: Record<string, unknown>) =>
  Config(input) as unknown as {
    enabled: LiveField<boolean>
    tools: LiveField<string[]>
    allowPaths: LiveField<string[]>
    previewChars: LiveField<number>
    detailChars: LiveField<number>
    rememberApprovals: LiveField<boolean>
  }

describe('Config', () => {
  it('is off by default, gating the three file writers', () => {
    const value = resolve({})
    expect(value.enabled.get()).toBe(false)
    expect(value.tools.get()).toEqual(['write', 'edit', 'apply_patch'])
    expect(value.allowPaths.get()).toEqual([])
    expect(value.previewChars.get()).toBe(400)
    expect(value.detailChars.get()).toBe(4000)
    expect(value.rememberApprovals.get()).toBe(false)
  })

  it('keeps explicit values', () => {
    const value = resolve({ enabled: true, allowPaths: ['docs/**'], previewChars: 800, detailChars: 12000 })
    expect(value.enabled.get()).toBe(true)
    expect(value.allowPaths.get()).toEqual(['docs/**'])
    expect(value.previewChars.get()).toBe(800)
    expect(value.detailChars.get()).toBe(12000)
  })

  it('marks every field volatile so settings apply without a remount', () => {
    const dict = (Config as unknown as { dict?: Record<string, { meta?: { volatile?: unknown } }> }).dict
    for (const key of ['enabled', 'tools', 'allowPaths', 'previewChars', 'detailChars', 'rememberApprovals']) {
      expect(dict?.[key]?.meta?.volatile, key).toBeDefined()
    }
  })
})
