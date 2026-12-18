/**
 * What a remembered approval is bound to: the session's real working directory and the
 * target file's own stat fingerprint at the moment the user allowed it.
 *
 * A grant keyed only by `(tool, path)` survives two events the user never approved:
 * changing the session working directory so the same relative path names another file,
 * and deleting/recreating the file or turning it into a symlink. Binding the key to a
 * digest of `realpath(cwd)` plus a stat fingerprint (`dev`, `ino`, `size`, `mtimeNs`,
 * `ctimeNs`) makes either change a miss, so the gate asks again.
 *
 * `dev:ino` alone is not enough: Linux filesystems such as ext4 reuse an inode number after
 * `unlink`, so a recreated file can carry the old `dev:ino`. Size and timestamps separate
 * it. The gate reads a fresh fingerprint with `lstat` before every grant hit, so any change
 * to the target — including the change made by a write the user just approved — is a
 * different file and asks again.
 *
 * The identity is read with `lstat` so a symlink is never followed while binding or
 * re-checking; a symlink target is simply not rememberable.
 *
 * @module @jiyr0119/dsh-write-gate/host/grant-binding
 */
import { createHash } from 'node:crypto'
import type { BigIntStats } from 'node:fs'
import { lstat, realpath } from 'node:fs/promises'
import { dirname, isAbsolute, resolve as resolvePath } from 'node:path'
import type { GrantBinding } from './ledger'

/** The slice of `ctx.workingDirectory` this module needs. */
export interface WorkingDirectorySeam {
  /**
   * Resolve the session's current working directory.
   * @param agent - agent that owns the call.
   * @param signal - cancellation lifetime of the call.
   */
  ensure(agent: unknown, signal?: AbortSignal): Promise<string>
}

/**
 * Short, stable digest of a canonical working directory.
 * @param canonicalCwd - `realpath` of the session's working directory.
 * @returns 16 hex characters of SHA-256 over the UTF-8 path.
 */
export function cwdDigest(canonicalCwd: string): string {
  return createHash('sha256').update(canonicalCwd, 'utf8').digest('hex').slice(0, 16)
}

/** Whether an `lstat` failure means "not there yet" rather than "cannot inspect". */
function isMissing(error: unknown): boolean {
  const code = (error as NodeJS.ErrnoException | null)?.code
  return code === 'ENOENT' || code === 'ENOTDIR'
}

/**
 * Stat fingerprint of one filesystem object.
 *
 * Every field that can differ when a path is repointed at another object is included:
 * `dev` and `ino` catch a different file, while `size`, `mtimeNs` and `ctimeNs` catch a
 * recreated file that the filesystem gave the same inode number (ext4 does this after
 * `unlink`). The nanosecond fields carry whatever precision the filesystem records.
 * @param info - `lstat` of the object (bigint so huge inodes and ns times survive).
 */
function statFingerprint(info: BigIntStats): string {
  return `dev=${info.dev.toString()}:ino=${info.ino.toString()}:size=${info.size.toString()}:mtimeNs=${info.mtimeNs.toString()}:ctimeNs=${info.ctimeNs.toString()}`
}

/**
 * Identity of one inspected target, or `undefined` when it must not be remembered.
 * A target is bound to its full stat fingerprint, never to `dev:ino` alone.
 * @param info - `lstat` of the target (bigint so huge inodes and ns mtimes survive).
 * @returns `file:<stat fingerprint>`, or `undefined` for symlinks and non-files.
 */
export function fileIdentity(info: BigIntStats): string | undefined {
  // Writing through a symlink follows a target the user cannot bind by path; never remember.
  if (info.isSymbolicLink()) return undefined
  if (!info.isFile()) return undefined
  return `file:${statFingerprint(info)}`
}

/**
 * Fingerprint of a directory that is about to hold a not-yet-existing target.
 * @param info - `lstat` of the parent directory.
 * @returns stat fingerprint, or `undefined` when the path is not a directory.
 */
function directoryIdentity(info: BigIntStats): string | undefined {
  if (!info.isDirectory()) return undefined
  return statFingerprint(info)
}

/**
 * Bind the tool-supplied target path to the canonical cwd and the target's own fingerprint.
 *
 * A target that does not exist yet (a fresh `write`) has no file to bind: it is bound to
 * its parent directory's fingerprint plus an `absent:` marker. Once the first write creates
 * a file, the target has a `file:` identity, so a later write asks once more before a grant
 * can apply.
 * @param canonicalCwd - `realpath` of the session working directory.
 * @param targetPath - path exactly as the tool supplied it (relative or absolute).
 * @returns binding, or `undefined` when the target cannot be safely remembered.
 */
export async function targetBinding(canonicalCwd: string, targetPath: string): Promise<GrantBinding | undefined> {
  const target = isAbsolute(targetPath) ? resolvePath(targetPath) : resolvePath(canonicalCwd, targetPath)
  const cwdHash = cwdDigest(canonicalCwd)
  try {
    const info = await lstat(target, { bigint: true })
    const identity = fileIdentity(info)
    return identity === undefined ? undefined : { cwdHash, identity }
  } catch (error) {
    if (!isMissing(error)) return undefined
    try {
      const parentId = directoryIdentity(await lstat(dirname(target), { bigint: true }))
      return parentId === undefined ? undefined : { cwdHash, identity: `absent:${parentId}` }
    } catch {
      return undefined
    }
  }
}

/**
 * Resolve the session's cwd, canonicalize it and bind the target; never throws.
 *
 * Every failure (no working-directory service, unresolvable cwd, missing/unreadable target,
 * symlink, non-file, aborted signal) returns `undefined`, which means "do not remember this
 * call" — the gate then asks every time instead of failing the write.
 * @param directory - `ctx.workingDirectory` slice, when mounted.
 * @param agent - agent that owns the call.
 * @param targetPath - tool-supplied target path.
 * @param signal - cancellation lifetime of the call.
 */
export async function resolveGrantBinding(
  directory: WorkingDirectorySeam | undefined,
  agent: unknown,
  targetPath: string | undefined,
  signal?: AbortSignal,
): Promise<GrantBinding | undefined> {
  if (directory === undefined || agent === undefined || targetPath === undefined || targetPath === '') return undefined
  try {
    const cwd = await directory.ensure(agent, signal)
    if (typeof cwd !== 'string' || cwd === '') return undefined
    return await targetBinding(await realpath(cwd), targetPath)
  } catch {
    return undefined
  }
}
