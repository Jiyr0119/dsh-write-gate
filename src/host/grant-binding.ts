/**
 * What a remembered approval is bound to: the session's real working directory and the
 * target file's own identity at the moment the user allowed it.
 *
 * A grant keyed only by `(tool, path)` survives two events the user never approved:
 * changing the session working directory so the same relative path names another file,
 * and deleting/recreating the file or turning it into a symlink. Binding the key to a
 * digest of `realpath(cwd)` plus the target's `dev:ino` (or `size:mtime` where the
 * filesystem reports no usable inode) makes either change a miss, so the gate asks again.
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
 * Identity of one inspected target, or `undefined` when it must not be remembered.
 * @param info - `lstat` of the target (bigint so huge inodes and ns mtimes survive).
 */
function fileIdentity(info: BigIntStats): string | undefined {
  // Writing through a symlink follows a target the user cannot bind by path; never remember.
  if (info.isSymbolicLink()) return undefined
  if (!info.isFile()) return undefined
  const dev = info.dev
  const ino = info.ino
  if (dev !== 0n || ino !== 0n) return `file:${dev.toString()}:${ino.toString()}`
  // Some filesystems expose no usable dev/ino; size+mtime is the documented fallback.
  return `file:size=${info.size.toString()}:mtime=${info.mtimeNs.toString()}`
}

/** Identity of a directory that is about to hold a not-yet-existing target. */
function directoryIdentity(info: BigIntStats): string | undefined {
  if (!info.isDirectory()) return undefined
  if (info.dev !== 0n || info.ino !== 0n) return `${info.dev.toString()}:${info.ino.toString()}`
  return `size=${info.size.toString()}:mtime=${info.mtimeNs.toString()}`
}

/**
 * Bind the tool-supplied target path to the canonical cwd and the target's own identity.
 *
 * A target that does not exist yet (a fresh `write`) has no inode to bind: it is bound to
 * its parent directory plus an `absent:` marker. The first write creates a file with a
 * new identity, so a later write asks once more before a grant can apply.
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
