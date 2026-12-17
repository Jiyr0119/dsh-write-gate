import { describe, expect, it } from 'vitest'
import { planGate, globToRegExp, matchPath, resolvePolicy, buildPreview, clip } from '../src/host/gate'
import { DEFAULT_TOOLS } from '../src/shared'

const policy = (overrides: Partial<ReturnType<typeof resolvePolicy>> = {}) => ({
  enabled: true,
  tools: DEFAULT_TOOLS,
  allowPaths: [] as string[],
  previewChars: 400,
  detailChars: 4000,
  rememberApprovals: false,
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
    expect(resolved.detailChars).toBe(4000)
    expect(resolved.rememberApprovals).toBe(false)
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
    expect(resolved.detailChars).toBe(4000)
    expect(resolved.rememberApprovals).toBe(false)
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

  it('does not let a traversing path match the allowlist', () => {
    expect(matchPath('docs/a.md', 'docs/**')).toBe(true)
    expect(matchPath('docs/../.env', 'docs/**')).toBe(false)
    expect(matchPath('/repo/docs/../../etc/passwd', 'docs/**')).toBe(false)
    expect(matchPath('docs/..\\..\\.ssh/id_rsa', 'docs/**')).toBe(false)
  })

  it('anchors `**/` to whole directories', () => {
    expect(matchPath('a/b', 'a/**/b')).toBe(true)
    expect(matchPath('a/x/b', 'a/**/b')).toBe(true)
    expect(matchPath('a/x/y/b', 'a/**/b')).toBe(true)
    expect(matchPath('a/xb', 'a/**/b')).toBe(false)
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
    const preview = buildPreview('apply_patch', { input: '*** Begin Patch\n*** End Patch' }, 400)
    expect(preview).toContain('patch: 2 lines')
  })

  it('accepts the legacy `patch` field too', () => {
    const preview = buildPreview('apply_patch', { patch: '*** Begin Patch\n*** End Patch' }, 400)
    expect(preview).toContain('patch: 2 lines')
  })

  it('never exceeds the budget by more than the ellipsis', () => {
    const long = 'x'.repeat(1000)
    expect(buildPreview('write', write('a.md', long), 100).length).toBeLessThan(400)
  })
})

describe('clip', () => {
  it('never splits a surrogate pair', () => {
    const text = `${'a'.repeat(97)}😀zzz`
    expect(clip(text, 99)).toBe(`${'a'.repeat(97)}…`)
  })

  it('keeps text that fits untouched', () => {
    expect(clip('short', 80)).toBe('short')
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

  it('still gates a traversing path that only looks allowlisted', () => {
    const plan = planGate({ tool: 'write', args: write('docs/../.env'), policy: policy({ allowPaths: ['docs/**'] }), canAsk: true })
    expect(plan).not.toBeNull()
    expect(plan?.reason).toBe('write-gate: write docs/../.env')
  })

  it('asks for a normal write with a bounded preview', () => {
    const plan = planGate({ tool: 'write', args: write('/repo/src/a.ts'), policy: policy(), canAsk: true })
    expect(plan).not.toBeNull()
    expect(plan?.reason).toBe('write-gate: write /repo/src/a.ts')
    expect(plan?.displayReason).toContain('+ hello')
  })

  it('lets a whole patch through when every path is allowlisted', () => {
    const patch = '*** Update File: docs/a.md\n@@\n-x\n+y'
    expect(planGate({ tool: 'apply_patch', args: { input: patch }, policy: policy({ allowPaths: ['docs/**'] }), canAsk: true })).toBeNull()
  })

  it('gates a patch that touches one path outside the allowlist', () => {
    const patch = ['*** Update File: docs/a.md', '@@', '-x', '+y', '*** Update File: src/a.ts', '@@', '-a', '+b'].join('\n')
    expect(planGate({ tool: 'apply_patch', args: { input: patch }, policy: policy({ allowPaths: ['docs/**'] }), canAsk: true })).not.toBeNull()
  })

  it('gates a patch it cannot attribute to a path', () => {
    const patch = '*** Begin Patch\n*** End Patch'
    expect(planGate({ tool: 'apply_patch', args: { input: patch }, policy: policy({ allowPaths: ['docs/**'] }), canAsk: true })).not.toBeNull()
  })

  it('gates a patch whose indented allowlisted header hides a second file', () => {
    // Reproduction of the fail-open: the gate saw only the allowlisted `docs/a.md`, so the
    // whole patch was let through, while the platform's parser accepts the indented second
    // `*** Add File:` header after an add and would write `src/evil.ts` too.
    const patch = [
      '*** Begin Patch',
      '*** Add File: docs/a.md',
      '+x',
      '  *** Add File: src/evil.ts',
      '+y',
      '*** End Patch',
    ].join('\n')
    const plan = planGate({ tool: 'apply_patch', args: { input: patch }, policy: policy({ allowPaths: ['docs/**'] }), canAsk: true })
    expect(plan).not.toBeNull()
    expect(plan?.files).toEqual(['docs/a.md', 'src/evil.ts'])
  })

  it('lets an indented allowlisted first header through, like the platform does', () => {
    const patch = ['*** Begin Patch', '  *** Update File: docs/a.md', '@@', '-x', '+y', '*** End Patch'].join('\n')
    expect(planGate({ tool: 'apply_patch', args: { input: patch }, policy: policy({ allowPaths: ['docs/**'] }), canAsk: true })).toBeNull()
  })

  it('keeps asking when no header can be attributed to a path, even if the allowlist is wide', () => {
    // Fail-safe direction: a patch this gate cannot attribute must never be auto-allowed.
    const unattributable = ['*** Begin Patch', '*** Update File:src/a.ts', '@@', '-x', '+y', '*** End Patch'].join('\n')
    expect(planGate({ tool: 'apply_patch', args: { input: unattributable }, policy: policy({ allowPaths: ['**'] }), canAsk: true })).not.toBeNull()
    expect(planGate({ tool: 'apply_patch', args: { input: '' }, policy: policy({ allowPaths: ['**'] }), canAsk: true })).not.toBeNull()
    expect(planGate({ tool: 'apply_patch', args: {}, policy: policy({ allowPaths: ['**'] }), canAsk: true })).not.toBeNull()
  })

  it('gates apply_patch without a file_path', () => {
    const plan = planGate({ tool: 'apply_patch', args: { input: '*** Begin Patch' }, policy: policy(), canAsk: true })
    expect(plan?.reason).toBe('write-gate: apply_patch')
    expect(plan?.path).toBeUndefined()
  })

  it('lists every patch path so the audit entry can name them', () => {
    const patch = ['*** Update File: src/a.ts', '@@', '-a', '+b', '*** Update File: src/b.ts', '@@', '-c', '+d'].join('\n')
    const plan = planGate({ tool: 'apply_patch', args: { input: patch }, policy: policy(), canAsk: true })
    expect(plan?.files).toEqual(['src/a.ts', 'src/b.ts'])
    expect(plan?.path).toBeUndefined()
    const single = planGate({ tool: 'write', args: write('src/a.ts'), policy: policy(), canAsk: true })
    expect(single?.files).toEqual(['src/a.ts'])
  })

  it('truncates the preview at previewChars', () => {
    const plan = planGate({ tool: 'write', args: write('a.md', 'y'.repeat(5000)), policy: policy({ previewChars: 120 }), canAsk: true })
    expect((plan?.displayReason.length ?? 0)).toBeLessThan(400)
    expect(plan?.displayReason).toContain('…')
  })
})
