/**
 * The client dictionaries must stay in lockstep: a locale that misses a key falls through
 * to English silently, which is how a half-translated surface ships.
 */
import { describe, expect, it } from 'vitest'
import { DICTS, LOCALE_IDS } from '../src/client/locales'

const locales = LOCALE_IDS.map((id) => ({ id, dict: DICTS[id] ?? {} }))

describe('client dictionaries', () => {
  it('ships a dictionary for every declared locale id', () => {
    for (const { id, dict } of locales) expect(Object.keys(dict).length, id).toBeGreaterThan(0)
  })

  it('covers exactly the same keys in every locale', () => {
    const [first, ...rest] = locales
    const reference = Object.keys(first.dict).sort()
    for (const { id, dict } of rest) {
      expect(Object.keys(dict).sort(), id).toEqual(reference)
    }
  })

  it('has no empty copy', () => {
    for (const { id, dict } of locales) {
      for (const [key, value] of Object.entries(dict)) {
        expect(value.trim(), `${id}.${key}`).not.toBe('')
      }
    }
  })

  it('translates the export feedback with the same placeholders in both languages', () => {
    const keys = [
      'tab.loading',
      'tab.exporting',
      'tab.exportProgress',
      'tab.exportHint',
      'tab.exported',
      'tab.exportCancelled',
      'tab.exportFailed',
      'tab.error',
    ]
    for (const key of keys) {
      expect(DICTS.en[key], key).toBeDefined()
      expect(DICTS.zh[key], key).toBeDefined()
    }
    const placeholders = (text: string): string[] => (text.match(/\{[A-Za-z][A-Za-z0-9]*\}/gu) ?? []).sort()
    expect(placeholders(DICTS.en['tab.exportProgress'] ?? '')).toEqual(['{done}', '{total}'])
    expect(placeholders(DICTS.zh['tab.exportProgress'] ?? '')).toEqual(['{done}', '{total}'])
    expect(placeholders(DICTS.en['tab.exportHint'] ?? '')).toEqual(['{entries}'])
    expect(placeholders(DICTS.zh['tab.exportHint'] ?? '')).toEqual(['{entries}'])
    expect(placeholders(DICTS.en['tab.exported'] ?? '')).toEqual(['{entries}', '{previews}'])
    expect(placeholders(DICTS.zh['tab.exported'] ?? '')).toEqual(['{entries}', '{previews}'])
  })

  it('explains a truncated preview in both languages with the same placeholders', () => {
    const keys = ['detail.truncatedTitle', 'detail.truncatedLines', 'detail.truncatedFiles', 'detail.truncatedFlat', 'detail.willWrite']
    for (const key of keys) {
      expect(DICTS.en[key], key).toBeDefined()
      expect(DICTS.zh[key], key).toBeDefined()
    }
    const placeholders = (text: string): string[] => (text.match(/\{[A-Za-z][A-Za-z0-9]*\}/gu) ?? []).sort()
    for (const key of ['detail.truncatedLines', 'detail.truncatedFlat']) {
      expect(placeholders(DICTS.en[key] ?? ''), key).toEqual(['{lines}'])
      expect(placeholders(DICTS.zh[key] ?? ''), key).toEqual(['{lines}'])
    }
    expect(placeholders(DICTS.en['detail.truncatedFiles'] ?? '')).toEqual(['{shown}', '{total}'])
    expect(placeholders(DICTS.zh['detail.truncatedFiles'] ?? '')).toEqual(['{shown}', '{total}'])
  })

  it('ships the Star prompt copy in both languages', () => {
    expect(DICTS.en['star.ask']).toBe('⭐ Drop a Star if it helped — it makes the author\'s day')
    expect(DICTS.en['star.cta']).toBe('★ Give a Star')
    expect(DICTS.zh['star.ask']).toBe('⭐ 顺手留颗 Star，作者能高兴一整天')
    expect(DICTS.zh['star.cta']).toBe('★ 给一颗 Star')
  })
})
