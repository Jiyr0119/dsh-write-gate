import { describe, expect, it } from 'vitest'
import { diffHunks, diffLines, renderHunks, renderUnifiedDiff } from '../src/host/diff'

describe('diffLines', () => {
  it('keeps the unchanged head and tail', () => {
    const ops = diffLines(['a', 'b', 'c', 'd', 'e'], ['a', 'b', 'X', 'd', 'e'])
    expect(ops.map((op) => `${op.kind}:${op.text}`)).toEqual(['same:a', 'same:b', 'del:c', 'add:X', 'same:d', 'same:e'])
  })

  it('collapses a huge change into one coarse block', () => {
    const before = Array.from({ length: 700 }, (_, index) => `old-${String(index)}`)
    const after = Array.from({ length: 700 }, (_, index) => `new-${String(index)}`)
    const ops = diffLines(before, after)
    expect(ops.filter((op) => op.kind === 'del')).toHaveLength(700)
    expect(ops.filter((op) => op.kind === 'add')).toHaveLength(700)
    expect(ops.some((op) => op.kind === 'same')).toBe(false)
  })
})

describe('renderUnifiedDiff', () => {
  it('renders one hunk with context and counts', () => {
    const text = renderUnifiedDiff('a\nb\nc\nd\ne\n', 'a\nb\nX\nd\ne\n', { budget: 400 })
    expect(text).toBe(['@@ -1,5 +1,5 @@', ' a', ' b', '-c', '+X', ' d', ' e'].join('\n'))
  })

  it('reports an insertion with a zero-length old range', () => {
    const text = renderUnifiedDiff('a\nb\n', 'a\nx\nb\n', { budget: 400 })
    expect(text.split('\n')[0]).toBe('@@ -1,2 +1,3 @@')
    expect(text).toContain('+x')
  })

  it('is empty when nothing changes', () => {
    expect(renderUnifiedDiff('same\n', 'same\n', { budget: 400 })).toBe('')
  })

  it('stays inside the budget and marks the cut', () => {
    const before = Array.from({ length: 60 }, (_, index) => `line-${String(index)}`)
    const after = Array.from({ length: 60 }, (_, index) => `line-${String(index)}-changed`)
    const text = renderUnifiedDiff(before.join('\n'), after.join('\n'), { budget: 80 })
    expect(text.length).toBeLessThanOrEqual(81)
    expect(text.endsWith('…')).toBe(true)
  })

  it('normalizes CRLF so the hunk has no stray carriage returns', () => {
    const text = renderUnifiedDiff('a\r\nb\r\n', 'a\r\nc\r\n', { budget: 400 })
    expect(text).not.toContain('\r')
    expect(text).toContain('+c')
  })
})

describe('diffHunks', () => {
  it('numbers each side and marks added/removed lines', () => {
    const set = diffHunks('a\nb\nc\n', 'a\nX\nc\n', { budget: 400 })
    const lines = set.hunks[0]?.lines ?? []
    expect(lines.map((line) => [line.kind, line.oldLine, line.newLine])).toEqual([
      ['context', 1, 1],
      ['del', 2, undefined],
      ['add', undefined, 2],
      ['context', 3, 3],
    ])
    expect(set.truncated).toBe(false)
    expect(set.hunks[0]).toMatchObject({ oldStart: 1, newStart: 1, oldCount: 3, newCount: 3 })
  })

  it('reports no hunks for identical texts', () => {
    expect(diffHunks('same\n', 'same\n', { budget: 400 })).toEqual({ hunks: [], truncated: false })
  })

  it('flags truncation instead of exceeding the budget', () => {
    const before = Array.from({ length: 60 }, (_, index) => `line-${String(index)}`)
    const after = Array.from({ length: 60 }, (_, index) => `line-${String(index)}-changed`)
    const set = diffHunks(before.join('\n'), after.join('\n'), { budget: 80 })
    expect(set.truncated).toBe(true)
    expect(renderHunks(set).length).toBeLessThanOrEqual(81)
  })

  it('renders the same text as renderUnifiedDiff', () => {
    const a = 'a\nb\nc\n'
    const b = 'a\nX\nc\n'
    expect(renderHunks(diffHunks(a, b, { budget: 400 }))).toBe(renderUnifiedDiff(a, b, { budget: 400 }))
  })
})
