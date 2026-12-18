/**
 * What a remembered grant is bound to.
 *
 * A grant keyed only by `(tool, path)` survives a working-directory change (the same
 * relative path now names another file) or a delete/recreate / symlink swap of the target.
 * Identity is a stat fingerprint (`dev`, `ino`, `size`, `mtimeNs`, `ctimeNs`), so a recreated
 * file differs even on Linux ext4 where `unlink` hands the same inode number to the new
 * file. The recreate tests therefore change size and/or mtime explicitly instead of relying
 * on the filesystem to allocate a fresh inode; the identity-unit tests pin that changing a
 * single fingerprint field on the same `dev:ino` is enough to produce a different identity.
 */
import type { BigIntStats } from 'node:fs'
import { mkdtempSync, mkdirSync, realpathSync, rmSync, symlinkSync, unlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { cwdDigest, fileIdentity, resolveGrantBinding, targetBinding } from '../src/host/grant-binding'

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

/** Stat fields the fingerprint is built from. */
type StatFields = { dev: bigint; ino: bigint; size: bigint; mtimeNs: bigint; ctimeNs: bigint }

/** Base stat values shared by the identity tests; every field is a distinctive bigint. */
const baseStat: StatFields = {
  dev: 66305n,
  ino: 8283884n,
  size: 4n,
  mtimeNs: 1_700_000_000_000_000_000n,
  ctimeNs: 1_700_000_000_000_000_000n,
}

/** A fake `BigIntStats` over the fingerprint fields, for filesystem-independent tests. */
function fakeStats(overrides: Partial<StatFields> = {}, kind: 'file' | 'dir' | 'symlink' = 'file'): BigIntStats {
  return {
    ...baseStat,
    ...overrides,
    isFile: () => kind === 'file',
    isDirectory: () => kind === 'dir',
    isSymbolicLink: () => kind === 'symlink',
  } as unknown as BigIntStats
}

describe('fileIdentity', () => {
  it('fingerprints dev, ino, size, mtimeNs and ctimeNs, so a reused inode is still different', () => {
    const identity = fileIdentity(fakeStats())
    expect(identity).toBe('file:dev=66305:ino=8283884:size=4:mtimeNs=1700000000000000000:ctimeNs=1700000000000000000')
    // Same dev+ino (the ext4 unlink/recreate case): any single field changing is a miss.
    const changes: Array<[string, Partial<StatFields>]> = [
      ['dev', { dev: 66306n }],
      ['ino', { ino: 8283885n }],
      ['size', { size: 5n }],
      ['mtimeNs', { mtimeNs: baseStat.mtimeNs + 1n }],
      ['ctimeNs', { ctimeNs: baseStat.ctimeNs + 1n }],
    ]
    for (const [field, change] of changes) {
      expect(fileIdentity(fakeStats(change)), field).not.toBe(identity)
    }
  })

  it('refuses symlinks and non-files', () => {
    expect(fileIdentity(fakeStats({}, 'symlink'))).toBeUndefined()
    expect(fileIdentity(fakeStats({}, 'dir'))).toBeUndefined()
  })
})

describe('cwdDigest', () => {
  it('is a short stable digest that separates directories', () => {
    const a = cwdDigest('/repo/a')
    expect(a).toMatch(/^[0-9a-f]{16}$/u)
    expect(cwdDigest('/repo/a')).toBe(a)
    expect(cwdDigest('/repo/b')).not.toBe(a)
  })
})

describe('targetBinding', () => {
  it('binds an existing file to its canonical cwd digest and stat fingerprint', async () => {
    const dir = realpathSync(tempDir())
    writeFileSync(join(dir, 'a.txt'), 'one\n')
    const binding = await targetBinding(dir, 'a.txt')
    expect(binding).toMatchObject({ cwdHash: cwdDigest(dir) })
    expect(binding?.identity).toMatch(/^file:dev=\d+:ino=\d+:size=\d+:mtimeNs=\d+:ctimeNs=\d+$/u)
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
    utimesSync(file, new Date(1_700_000_000_000), new Date(1_700_000_000_000))
    const before = await targetBinding(dir, 'a.txt')
    // Recreate with different content (a different size) and an explicit mtime: the
    // fingerprint differs even on ext4, where the new file may reuse the old inode.
    unlinkSync(file)
    writeFileSync(file, 'replacement with a different size\n')
    utimesSync(file, new Date(1_700_100_000_000), new Date(1_700_100_000_000))
    const after = await targetBinding(dir, 'a.txt')
    expect(before?.cwdHash).toBe(after?.cwdHash)
    expect(after?.identity).not.toBe(before?.identity)
  })

  it('changes identity when a same-size file is recreated with a different mtime', async () => {
    const dir = realpathSync(tempDir())
    const file = join(dir, 'a.txt')
    writeFileSync(file, 'one\n')
    utimesSync(file, new Date(1_700_000_000_000), new Date(1_700_000_000_000))
    const before = await targetBinding(dir, 'a.txt')
    // Same byte count: only the explicit mtime (and ctime) can distinguish the rebuild.
    unlinkSync(file)
    writeFileSync(file, 'two\n')
    utimesSync(file, new Date(1_700_100_000_000), new Date(1_700_100_000_000))
    const after = await targetBinding(dir, 'a.txt')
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

  it('binds a not-yet-existing file to its parent fingerprint and loses that binding when the file appears', async () => {
    const dir = realpathSync(tempDir())
    const absent = await targetBinding(dir, 'new.txt')
    expect(absent?.identity).toMatch(/^absent:dev=\d+:ino=\d+:size=\d+:mtimeNs=\d+:ctimeNs=\d+$/u)
    writeFileSync(join(dir, 'new.txt'), 'hello\n')
    const present = await targetBinding(dir, 'new.txt')
    expect(present?.identity).toMatch(/^file:dev=\d+:ino=\d+:size=\d+:mtimeNs=\d+:ctimeNs=\d+$/u)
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
