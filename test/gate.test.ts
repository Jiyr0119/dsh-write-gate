import { describe, expect, it } from 'vitest'
import { planGate, globToRegExp, matchPath, resolvePolicy, buildPreview } from '../src/host/gate'
import { DEFAULT_TOOLS } from '../src/shared'

const policy = (overrides: Partial<ReturnType<typeof resolvePolicy>> = {}) => ({
  enabled: true,
  tools: DEFAULT_TOOLS,
  allowPaths: [] as string[],
  previewChars: 400,
  ...overrides,
})

const write = (filePath: string, content = 'hello\nworld\n') => ({ file_path: filePath, content })

describe('resolvePolicy', () => {
  it('defaults to disabled with the three file writers', () => {
    const resolved = resolvePolicy({})
    expect(resolved.enabled).toBe(false)
    expect(resolved.tools).toEqual(['write', 'edit', 'apply_patch'])
    expect(resolved.allowPaths).toEqual([])
    expect(resolved.previewChars).toBe(400)
  })

  it('reads live getters', () => {
    let enabled = false
    const resolved = resolvePolicy({ enabled: { get: () => enabled } })
    expect(resolved.enabled).toBe(false)
    enabled = true
    expect(resolvePolicy({ enabled: { get: () => enabled } }).enabled).toBe(true)
  })

  it('falls back on unusable values', () => {
    const resolved = resolvePolicy({ enabled: 'yes' as unknown as boolean, previewChars: 1 })
    expect(resolved.enabled).toBe(false)
    expect(resolved.previewChars).toBe(400)
  })
})

describe('globToRegExp / matchPath', () => {
  it('matches a subtree glob', () => {
    expect(globToRegExp('docs/**').test('docs/a.md')).toBe(true)
    expect(globToRegExp('docs/**').test('src/a.md')).toBe(false)
  })

  it('matches single-segment wildcards', () => {
    expect(matchPath('notes.md', '*.md')).toBe(true)
    // Suffix matching is deliberate: `*.md` allows markdown at any depth.
    expect(matchPath('docs/notes.md', '*.md')).toBe(true)
    expect(matchPath('docs/notes.md', 'docs/*.md')).toBe(true)
    expect(matchPath('src/notes.md', 'docs/*.md')).toBe(false)
  })

  it('matches suffixes for absolute tool paths', () => {
    expect(matchPath('/repo/docs/a.md', 'docs/**')).toBe(true)
    expect(matchPath('./docs/a.md', 'docs/**')).toBe(true)
    expect(matchPath('C:\\repo\\docs\\a.md', 'docs/**')).toBe(true)
  })

  it('does not treat dots as wildcards', () => {
    expect(matchPath('docs/aXmd', 'docs/a.md')).toBe(false)
  })
})

describe('buildPreview', () => {
  it('summarizes a write', () => {
    const preview = buildPreview('write', write('a.md', 'a\nb\n'), 400)
    expect(preview).toContain('2 lines')
    expect(preview).toContain('+ a')
    expect(preview).toContain('+ b')
  })

  it('shows both sides of an edit', () => {
    const preview = buildPreview('edit', { file_path: 'a.md', old_string: 'one', new_string: 'two' }, 400)
    expect(preview).toContain('- one')
    expect(preview).toContain('+ two')
  })

  it('summarizes an apply_patch', () => {
    const preview = buildPreview('apply_patch', { patch: '*** Begin Patch\n*** End Patch' }, 400)
    expect(preview).toContain('patch: 2 lines')
  })

  it('never exceeds the budget by more than the ellipsis', () => {
    const long = 'x'.repeat(1000)
    expect(buildPreview('write', write('a.md', long), 100).length).toBeLessThan(400)
  })
})

describe('planGate', () => {
  it('stands aside when disabled', () => {
    expect(planGate({ tool: 'write', args: write('a.md'), policy: policy({ enabled: false }), canAsk: true })).toBeNull()
  })

  it('stands aside when no approval channel exists', () => {
    expect(planGate({ tool: 'write', args: write('a.md'), policy: policy(), canAsk: false })).toBeNull()
  })

  it('ignores tools outside the list', () => {
    expect(planGate({ tool: 'read', args: { file_path: 'a.md' }, policy: policy(), canAsk: true })).toBeNull()
  })

  it('ignores allowlisted paths', () => {
    expect(planGate({ tool: 'write', args: write('docs/a.md'), policy: policy({ allowPaths: ['docs/**'] }), canAsk: true })).toBeNull()
  })

  it('asks for a normal write with a bounded preview', () => {
    const plan = planGate({ tool: 'write', args: write('/repo/src/a.ts'), policy: policy(), canAsk: true })
    expect(plan).not.toBeNull()
    expect(plan?.reason).toBe('write-gate: write /repo/src/a.ts')
    expect(plan?.displayReason).toContain('+ hello')
  })

  it('gates apply_patch without a file_path', () => {
    const plan = planGate({ tool: 'apply_patch', args: { patch: '*** Begin Patch' }, policy: policy(), canAsk: true })
    expect(plan?.reason).toBe('write-gate: apply_patch')
    expect(plan?.path).toBeUndefined()
  })

  it('truncates the preview at previewChars', () => {
    const plan = planGate({ tool: 'write', args: write('a.md', 'y'.repeat(5000)), policy: policy({ previewChars: 120 }), canAsk: true })
    expect((plan?.displayReason.length ?? 0)).toBeLessThan(400)
    expect(plan?.displayReason).toContain('…')
  })
})
