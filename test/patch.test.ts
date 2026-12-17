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

  it('reads a header the platform accepts with leading whitespace', () => {
    // `parsePatch` trims both ends of a header while the previous operation is add/delete
    // (or the patch just began), so an indented first header is a real file operation.
    const patch = ['*** Begin Patch', '   *** Update File: src/a.ts', '@@', '-x', '+y', '*** End Patch'].join('\n')
    expect(parsePatchPaths(patch)).toEqual(['src/a.ts'])
    expect(parsePatchPaths(['*** Begin Patch', '\t*** Delete File: tmp/a.txt', '*** End Patch'].join('\n'))).toEqual(['tmp/a.txt'])
  })

  it('reads indented add/delete headers that follow an add or delete', () => {
    const patch = ['*** Begin Patch', '*** Add File: docs/b.md', '+hi', '  *** Delete File: tmp/d.txt', '*** End Patch'].join('\n')
    expect(parsePatchPaths(patch)).toEqual(['docs/b.md', 'tmp/d.txt'])
  })

  it('does not read an indented line inside an update body as a header', () => {
    // Inside an update hunk the platform trims only the end, so this is context text; reading
    // it as a file header would invent a path the platform never writes.
    const patch = ['*** Begin Patch', '*** Update File: a.ts', '@@', ' *** Add File: not-a-header.txt', '+new', '*** End Patch'].join('\n')
    expect(parsePatchPaths(patch)).toEqual(['a.ts'])
  })

  it('reads indented headers in CRLF patches', () => {
    const patch = ['*** Begin Patch', '  *** Add File: src/a.ts', '+x', '  *** Add File: docs/b.md', '+hi', '*** End Patch'].join('\r\n')
    expect(parsePatchPaths(patch)).toEqual(['src/a.ts', 'docs/b.md'])
  })

  it('finds add and delete paths with no hunk header at all', () => {
    const patch = ['*** Begin Patch', '  *** Add File: docs/new.md', '+# Title', '*** Delete File: tmp/old.md', '*** End Patch'].join('\n')
    expect(parsePatchPaths(patch)).toEqual(['docs/new.md', 'tmp/old.md'])
  })

  it('does not repeat a path written with different indentation', () => {
    const repeated = ['*** Update File: a.ts', '@@', '-x', '+y', '  *** Update File: a.ts', '@@', '-a', '+b'].join('\n')
    expect(parsePatchPaths(repeated)).toEqual(['a.ts'])
  })

  it('returns nothing when the header syntax cannot name a path', () => {
    // No space after the colon is not the platform syntax; the gate must not guess a path.
    expect(parsePatchPaths('*** Begin Patch\n*** Update File:src/a.ts\n@@\n-x\n+y\n*** End Patch')).toEqual([])
    expect(parsePatchPaths('*** Begin Patch\n*** Add File: \n+x\n*** End Patch')).toEqual([])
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

  it('structures a first update that carries no `@@`', () => {
    const structure = parsePatchStructure(['*** Update File: a.ts', ' one', '-two', '+TWO'].join('\n'), 4000)
    expect(structure.hunks).toHaveLength(1)
    expect(structure.hunks[0]).toMatchObject({ path: 'a.ts', oldStart: 1, oldCount: 2, newStart: 1, newCount: 2 })
    expect(structure.hunks[0]?.lines.map((line) => line.kind)).toEqual(['context', 'del', 'add'])
  })

  it('structures an added file whose body has no hunk header', () => {
    const structure = parsePatchStructure(['*** Begin Patch', '*** Add File: docs/new.md', '+# Title', '+body', '*** End Patch'].join('\n'), 4000)
    expect(structure.hunks).toHaveLength(1)
    expect(structure.hunks[0]).toMatchObject({ path: 'docs/new.md', oldCount: 0, newCount: 2 })
    expect(structure.hunks[0]?.lines.every((line) => line.kind === 'add')).toBe(true)
  })

  it('structures an indented header the platform accepts', () => {
    const structure = parsePatchStructure(['*** Begin Patch', '  *** Update File: docs/a.md', '@@', '-x', '+y', '*** End Patch'].join('\n'), 4000)
    expect(structure.files).toEqual(['docs/a.md'])
    expect(structure.hunks[0]?.path).toBe('docs/a.md')
  })

  it('structures a CRLF patch without keeping carriage returns in file paths', () => {
    const structure = parsePatchStructure(['*** Begin Patch', '  *** Update File: a.ts', '@@', '-x', '+y', '*** End Patch'].join('\r\n'), 4000)
    expect(structure.files).toEqual(['a.ts'])
    expect(structure.hunks[0]?.lines.map((line) => line.text)).toEqual(['x', 'y'])
  })

  it('structures a deleted file and does not invent context from blank separators', () => {
    const structure = parsePatchStructure(['*** Delete File: tmp/a.txt', '-one', '-two', '', '*** Add File: b.txt', '+x'].join('\n'), 4000)
    expect(structure.hunks).toHaveLength(2)
    expect(structure.hunks[0]).toMatchObject({ path: 'tmp/a.txt', newCount: 0 })
    expect(structure.hunks[0]?.lines).toHaveLength(2)
    expect(structure.hunks[1]?.lines).toHaveLength(1)
  })

  it('drops the body beyond the budget', () => {
    const structure = parsePatchStructure(patch, 30)
    expect(structure.truncated).toBe(true)
  })
})
