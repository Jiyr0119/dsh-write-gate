/**
 * What a remembered grant is bound to.
 *
 * A grant keyed only by `(tool, path)` survives a working-directory change (the same
 * relative path now names another file) or a delete/recreate / symlink swap of the target.
 * These tests use a real temporary filesystem so `lstat`, `realpath` and inode identity are
 * the real thing rather than a mock.
 */
import { mkdtempSync, mkdirSync, realpathSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { cwdDigest, resolveGrantBinding, targetBinding } from '../src/host/grant-binding'

const created: string[] = []

/** Create one temporary directory that the suite removes afterwards. */
function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-wg-binding-'))
  created.push(dir)
  return dir
}

afterEach(() => {
  for (const dir of created.splice(0)) rmSync(dir, { recursive: true, force: true })
})

const agent = { session: { id: 's1' } }

describe('cwdDigest', () => {
  it('is a short stable digest that separates directories', () => {
    const a = cwdDigest('/repo/a')
    expect(a).toMatch(/^[0-9a-f]{16}$/u)
    expect(cwdDigest('/repo/a')).toBe(a)
    expect(cwdDigest('/repo/b')).not.toBe(a)
  })
})

describe('targetBinding', () => {
  it('binds an existing file to its canonical cwd digest and dev:ino identity', async () => {
    const dir = realpathSync(tempDir())
    writeFileSync(join(dir, 'a.txt'), 'one\n')
    const binding = await targetBinding(dir, 'a.txt')
    expect(binding).toMatchObject({ cwdHash: cwdDigest(dir) })
    expect(binding?.identity).toMatch(/^file:\d+:\d+$/u)
    // Reading again without changing the file gives the same binding.
    expect(await targetBinding(dir, 'a.txt')).toEqual(binding)
  })

  it('resolves an absolute target independently of how the path is spelled', async () => {
    const dir = realpathSync(tempDir())
    const file = join(dir, 'a.txt')
    writeFileSync(file, 'one\n')
    expect(await targetBinding(dir, file)).toEqual(await targetBinding(dir, 'a.txt'))
  })

  it('changes identity when the file is deleted and recreated at the same path', async () => {
    const dir = realpathSync(tempDir())
    const file = join(dir, 'a.txt')
    writeFileSync(file, 'one\n')
    const before = await targetBinding(dir, 'a.txt')
    unlinkSync(file)
    writeFileSync(file, 'one\n')
    const after = await targetBinding(dir, 'a.txt')
    expect(before?.cwdHash).toBe(after?.cwdHash)
    expect(after?.identity).not.toBe(before?.identity)
  })

  it('refuses to bind a symlink target, even when it points at a regular file', async () => {
    const dir = realpathSync(tempDir())
    writeFileSync(join(dir, 'real.txt'), 'one\n')
    symlinkSync(join(dir, 'real.txt'), join(dir, 'link.txt'))
    expect(await targetBinding(dir, 'link.txt')).toBeUndefined()
    expect(await targetBinding(dir, 'real.txt')).toBeDefined()
  })

  it('refuses to bind a directory, a missing parent, or a path without a target', async () => {
    const dir = realpathSync(tempDir())
    mkdirSync(join(dir, 'sub'))
    expect(await targetBinding(dir, 'sub')).toBeUndefined()
    expect(await targetBinding(dir, 'missing/a.txt')).toBeUndefined()
    expect(await targetBinding(dir, '')).toBeUndefined()
  })

  it('binds a not-yet-existing file to its parent and loses that binding when the file appears', async () => {
    const dir = realpathSync(tempDir())
    const absent = await targetBinding(dir, 'new.txt')
    expect(absent?.identity).toMatch(/^absent:\d+:\d+$/u)
    writeFileSync(join(dir, 'new.txt'), 'hello\n')
    const present = await targetBinding(dir, 'new.txt')
    expect(present?.identity).toMatch(/^file:\d+:\d+$/u)
    expect(present?.identity).not.toBe(absent?.identity)
  })
})

describe('resolveGrantBinding', () => {
  it('canonicalizes a symlinked working directory before hashing', async () => {
    const root = realpathSync(tempDir())
    const realDir = join(root, 'real')
    mkdirSync(realDir)
    writeFileSync(join(realDir, 'a.txt'), 'one\n')
    symlinkSync(realDir, join(root, 'link'))
    const viaReal = await resolveGrantBinding({ ensure: async () => realDir }, agent, 'a.txt')
    const viaLink = await resolveGrantBinding({ ensure: async () => join(root, 'link') }, agent, 'a.txt')
    expect(viaLink).toEqual(viaReal)
    expect(viaLink?.cwdHash).toBe(cwdDigest(realDir))
  })

  it('returns undefined instead of throwing for every unusable input', async () => {
    const dir = realpathSync(tempDir())
    writeFileSync(join(dir, 'a.txt'), 'one\n')
    expect(await resolveGrantBinding(undefined, agent, 'a.txt')).toBeUndefined()
    expect(await resolveGrantBinding({ ensure: async () => dir }, undefined, 'a.txt')).toBeUndefined()
    expect(await resolveGrantBinding({ ensure: async () => dir }, agent, undefined)).toBeUndefined()
    expect(await resolveGrantBinding({ ensure: async () => join(dir, 'nope') }, agent, 'a.txt')).toBeUndefined()
    expect(await resolveGrantBinding({ ensure: async () => { throw new Error('no cwd') } }, agent, 'a.txt')).toBeUndefined()
    expect(await resolveGrantBinding({ ensure: async () => dir }, agent, 'missing/a.txt')).toBeUndefined()
  })
})
