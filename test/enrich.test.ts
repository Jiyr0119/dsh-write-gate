import { describe, expect, it } from 'vitest'
import { applyEdit, enrichPreview, type PreviewReader } from '../src/host/enrich'

/** Reader over an in-memory map; `Error` values throw, missing keys are absent. */
function reader(files: Record<string, string | Error>): PreviewReader {
  return {
    read: async (path, signal) => {
      signal.throwIfAborted()
      const value = files[path]
      if (value instanceof Error) throw value
      return value
    },
  }
}

const write = (path: string, content: string, budget = 4000) => ({
  tool: 'write',
  args: { file_path: path, content },
  path,
  budget,
})

const edit = (path: string, oldString: string, newString: string, replaceAll = false, budget = 4000) => ({
  tool: 'edit',
  args: { file_path: path, old_string: oldString, new_string: newString, replace_all: replaceAll },
  path,
  budget,
})

describe('applyEdit', () => {
  it('applies a unique literal replacement', () => {
    expect(applyEdit('a\nb\n', { old_string: 'b', new_string: 'X' })).toBe('a\nX\n')
  })

  it('refuses an ambiguous replacement unless replace_all is set', () => {
    expect(applyEdit('x x x', { old_string: 'x', new_string: 'y' })).toBeNull()
    expect(applyEdit('x x x', { old_string: 'x', new_string: 'y', replace_all: true })).toBe('y y y')
  })

  it('returns null when the anchor is absent or empty', () => {
    expect(applyEdit('abc', { old_string: 'zzz', new_string: 'y' })).toBeNull()
    expect(applyEdit('abc', { old_string: '', new_string: 'y' })).toBeNull()
  })
})

describe('enrichPreview / write', () => {
  it('renders a diff against the current file', async () => {
    const detail = await enrichPreview(write('a.ts', 'a\nX\n'), { reader: reader({ 'a.ts': 'a\nb\n' }) })
    expect(detail?.text).toContain('~ a.ts: 2 → 2 lines')
    expect(detail?.text).toContain('-b')
    expect(detail?.text).toContain('+X')
    expect(detail?.hunks?.[0]?.lines.map((line) => line.kind)).toEqual(['context', 'del', 'add'])
  })

  it('falls back when the reader cannot tell whether the file exists', async () => {
    expect(await enrichPreview(write('a.ts', 'a\n'), { reader: reader({}) })).toBeNull()
  })

  it('diffs a new file against empty content when the reader reports it missing', async () => {
    const missing: PreviewReader = { read: async () => null }
    const detail = await enrichPreview(write('docs/new.md', '# Title\nbody\n'), { reader: missing })
    expect(detail?.hunks).toHaveLength(1)
    expect(detail?.hunks?.[0]).toMatchObject({ path: 'docs/new.md', oldCount: 0, newCount: 2 })
    expect(detail?.hunks?.[0]?.lines.every((line) => line.kind === 'add')).toBe(true)
  })

  it('falls back without a reader', async () => {
    expect(await enrichPreview(write('a.ts', 'a\n'))).toBeNull()
  })

  it('says so when the content already matches', async () => {
    const detail = await enrichPreview(write('a.ts', 'a\n'), { reader: reader({ 'a.ts': 'a\n' }) })
    expect(detail?.text).toBe('no change: a.ts already has this content')
  })

  it('falls back when the read throws', async () => {
    expect(await enrichPreview(write('a.ts', 'a\n'), { reader: reader({ 'a.ts': new Error('EACCES') }) })).toBeNull()
  })

  it('falls back when the read outlives the timeout', async () => {
    const stuck: PreviewReader = { read: () => new Promise<string>(() => undefined) }
    const started = Date.now()
    expect(await enrichPreview(write('a.ts', 'a\n'), { reader: stuck, timeoutMs: 20 })).toBeNull()
    expect(Date.now() - started).toBeLessThan(1000)
  })
})

describe('enrichPreview / budgets', () => {
  it('sizes the plain text with `budget` and the structured hunks with `detailBudget`', async () => {
    const before = Array.from({ length: 60 }, (_, index) => `line ${String(index)}`).join('\n')
    const detail = await enrichPreview(
      {
        tool: 'edit',
        args: { file_path: 'a.ts', old_string: 'line 30', new_string: 'line 30 changed' },
        path: 'a.ts',
        budget: 120,
        detailBudget: 4000,
      },
      { reader: reader({ 'a.ts': before }) },
    )
    // The title fallback stays tiny; the card detail keeps the whole hunk.
    expect((detail?.text.length ?? 0)).toBeLessThan(200)
    expect(detail?.hunks?.[0]?.lines.length ?? 0).toBeGreaterThan(3)
    expect(detail?.truncated).toBe(false)
    expect(detail?.hunks?.[0]?.path).toBe('a.ts')
    expect(detail?.files).toEqual(['a.ts'])
  })
})

describe('enrichPreview / edit', () => {
  it('diffs the intended replacement', async () => {
    const detail = await enrichPreview(edit('a.ts', 'b', 'X'), { reader: reader({ 'a.ts': 'a\nb\nc\n' }) })
    expect(detail?.text).toContain('~ a.ts: 3 → 3 lines')
    expect(detail?.text).toContain('-b')
    expect(detail?.text).toContain('+X')
    expect(detail?.hunks?.[0]?.lines.find((line) => line.kind === 'add')?.newLine).toBe(2)
  })

  it('falls back when the replacement cannot be predicted', async () => {
    const ambiguous = await enrichPreview(edit('a.ts', 'x', 'y'), { reader: reader({ 'a.ts': 'x x' }) })
    expect(ambiguous).toBeNull()
  })
})

describe('enrichPreview / apply_patch', () => {
  it('needs no reader and lists the touched files', async () => {
    const detail = await enrichPreview({
      tool: 'apply_patch',
      args: { input: '*** Begin Patch\n*** Update File: src/a.ts\n@@\n-old\n+new\n*** End Patch' },
      budget: 4000,
    })
    expect(detail?.text).toContain('1 file')
    expect(detail?.text).toContain('src/a.ts')
    expect(detail?.text).toContain('+new')
    expect(detail?.files).toEqual(['src/a.ts'])
    expect(detail?.hunks?.[0]?.lines.map((line) => line.kind)).toEqual(['del', 'add'])
  })

  it('falls back for a patch without text', async () => {
    expect(await enrichPreview({ tool: 'apply_patch', args: {}, budget: 400 })).toBeNull()
  })
})
