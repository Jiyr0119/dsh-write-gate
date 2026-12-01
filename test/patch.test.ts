import { describe, expect, it } from 'vitest'
import { parsePatchPaths, parsePatchStructure, patchText, renderPatchPreview } from '../src/host/patch'

const PATCH = [
  '*** Begin Patch',
  '*** Update File: src/a.ts',
  '@@',
  '-old',
  '+new',
  '*** Add File: docs/b.md',
  '+hi',
  '*** Move to: src/c.ts',
  '*** Delete File: tmp/d.txt',
  '*** End Patch',
].join('\n')

describe('parsePatchPaths', () => {
  it('collects every touched path in file order', () => {
    expect(parsePatchPaths(PATCH)).toEqual(['src/a.ts', 'docs/b.md', 'src/c.ts', 'tmp/d.txt'])
  })

  it('does not repeat a path', () => {
    const repeated = ['*** Update File: a.ts', '@@', '-x', '+y', '*** Update File: a.ts'].join('\n')
    expect(parsePatchPaths(repeated)).toEqual(['a.ts'])
  })

  it('keeps spaces inside a path', () => {
    expect(parsePatchPaths('*** Add File: docs/my notes.md')).toEqual(['docs/my notes.md'])
  })

  it('returns nothing for a patch without headers', () => {
    expect(parsePatchPaths('*** Begin Patch\n*** End Patch')).toEqual([])
  })
})

describe('patchText', () => {
  it('reads the platform field and the legacy one', () => {
    expect(patchText({ input: 'a' })).toBe('a')
    expect(patchText({ patch: 'b' })).toBe('b')
    expect(patchText({})).toBeUndefined()
  })
})

describe('renderPatchPreview', () => {
  it('leads with the size and the file list', () => {
    const preview = renderPatchPreview(PATCH, 4000)
    expect(preview).toContain('patch: 10 lines, 4 files')
    expect(preview).toContain('src/a.ts')
    expect(preview).toContain('*** Update File: src/a.ts')
    expect(preview).toContain('-old')
    expect(preview).toContain('+new')
  })

  it('drops the framing lines', () => {
    const preview = renderPatchPreview(PATCH, 4000)
    expect(preview).not.toContain('*** Begin Patch')
    expect(preview).not.toContain('*** End Patch')
  })

  it('stays inside the budget', () => {
    const preview = renderPatchPreview(PATCH, 60)
    expect(preview.length).toBeLessThanOrEqual(61)
    expect(preview.endsWith('…')).toBe(true)
  })
})

describe('parsePatchStructure', () => {
  const patch = [
    '*** Begin Patch',
    '*** Update File: src/a.ts',
    '@@',
    ' const keep = 1',
    '-const old = 2',
    '+const next = 3',
    '*** End Patch',
  ].join('\n')

  it('groups hunks under their file with line numbers', () => {
    const structure = parsePatchStructure(patch, 4000)
    expect(structure.files).toEqual(['src/a.ts'])
    expect(structure.hunks).toHaveLength(1)
    expect(structure.hunks[0]?.path).toBe('src/a.ts')
    expect(structure.hunks[0]?.lines.map((line) => [line.kind, line.oldLine, line.newLine])).toEqual([
      ['context', 1, 1],
      ['del', 2, undefined],
      ['add', undefined, 2],
    ])
    expect(structure.truncated).toBe(false)
  })

  it('honours explicit hunk ranges', () => {
    const numbered = ['*** Update File: a.ts', '@@ -10,2 +10,3 @@', ' ten', '-eleven', '+eleven', '+twelve'].join('\n')
    const structure = parsePatchStructure(numbered, 4000)
    expect(structure.hunks[0]?.oldStart).toBe(10)
    expect(structure.hunks[0]?.newStart).toBe(10)
    expect(structure.hunks[0]?.lines[0]).toMatchObject({ kind: 'context', oldLine: 10, newLine: 10 })
  })

  it('drops the body beyond the budget', () => {
    const structure = parsePatchStructure(patch, 30)
    expect(structure.truncated).toBe(true)
  })
})
