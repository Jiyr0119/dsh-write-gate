/**
 * The audit export: the trail plus the captured previews, and the lookup that fetches them.
 *
 * These are the functions the audit tab's export button runs, tested without a DOM so the
 * evidence file's shape (order, preview keys, stats, filename) cannot drift.
 */
import { describe, expect, it } from 'vitest'
import type { AuditEntry, DiffHunk, PreviewDetail } from '../src/shared'
import {
  AUDIT_EXPORT_FORMAT,
  AUDIT_EXPORT_VERSION,
  auditExportName,
  buildAuditExport,
  collectPreviews,
  toExportedPreview,
} from '../src/client/audit-export'

const entries: readonly AuditEntry[] = [
  { at: 1, tool: 'write', path: 'a.ts', outcome: 'allowed-once', callId: 'c1' },
  { at: 2, tool: 'apply_patch', files: ['b.ts', 'c.ts'], outcome: 'asked', callId: 'c2' },
  { at: 3, tool: 'edit', path: 'd.ts', outcome: 'rejected' },
]

const hunks: readonly DiffHunk[] = [
  {
    header: '@@ -1,1 +1,1 @@',
    path: 'a.ts',
    oldStart: 1,
    oldCount: 1,
    newStart: 1,
    newCount: 1,
    lines: [
      { kind: 'del', text: 'a', oldLine: 1 },
      { kind: 'add', text: 'b', newLine: 1 },
    ],
  },
]

describe('toExportedPreview', () => {
  it('keeps the structured hunks and prefers them over the rendered text', () => {
    const preview = toExportedPreview({ text: '@@ -1,1 +1,1 @@\n-a\n+b', hunks, files: ['a.ts'], summary: 'Write a.ts · +1 −1' })
    expect(preview).toEqual({
      summary: 'Write a.ts · +1 −1',
      files: ['a.ts'],
      hunks,
    })
    expect(preview?.text).toBeUndefined()
  })

  it('falls back to the flat preview when no hunk was captured', () => {
    expect(toExportedPreview({ text: 'no change: a.ts already has this content', files: ['a.ts'] })).toEqual({
      files: ['a.ts'],
      text: 'no change: a.ts already has this content',
    })
  })

  it('carries the truncation flag and drops empty values', () => {
    const preview = toExportedPreview({ text: 'partial', hunks, truncated: true, files: [] })
    expect(preview?.truncated).toBe(true)
    expect(preview?.files).toBeUndefined()
  })

  it('reports nothing for an uncaptured or empty preview', () => {
    expect(toExportedPreview(undefined)).toBeNull()
    expect(toExportedPreview(null)).toBeNull()
    expect(toExportedPreview({ text: '' })).toBeNull()
    expect(toExportedPreview({ text: '', hunks: [] })).toBeNull()
  })

  it('does not count a detail that is missing its text as a preview', () => {
    // N1: a Host built by another version can omit `text`; that is no evidence at all and
    // must not be counted (or exported as an empty object).
    expect(toExportedPreview({} as PreviewDetail)).toBeNull()
    expect(toExportedPreview({ hunks: [] } as unknown as PreviewDetail)).toBeNull()
  })
})

describe('buildAuditExport', () => {
  const previews = {
    c1: { text: 'flat', files: ['a.ts'] },
    c2: { text: '@@ patch', hunks },
    orphan: { text: 'not in the trail' },
  }

  it('stamps the format, version and session on the payload', () => {
    const payload = buildAuditExport({ sessionId: 's1', entries, previews, exportedAt: '2026-12-17T08:00:00.000Z' })
    expect(payload.format).toBe(AUDIT_EXPORT_FORMAT)
    expect(payload.version).toBe(AUDIT_EXPORT_VERSION)
    expect(payload.sessionId).toBe('s1')
    expect(payload.exportedAt).toBe('2026-12-17T08:00:00.000Z')
  })

  it('keeps the trail order (oldest first) instead of re-sorting it', () => {
    const payload = buildAuditExport({ sessionId: 's1', entries, previews, exportedAt: 't' })
    expect(payload.entries.map((entry) => entry.callId)).toEqual(['c1', 'c2', undefined])
    expect(payload.stats.entries).toBe(3)
  })

  it('keys previews by call id and only for calls the trail lists', () => {
    const payload = buildAuditExport({ sessionId: 's1', entries, previews, exportedAt: 't' })
    expect(Object.keys(payload.previews).sort()).toEqual(['c1', 'c2'])
    expect(payload.previews.c1?.text).toBe('flat')
    expect(payload.previews.c2?.hunks).toEqual(hunks)
    expect(payload.stats.previews).toBe(2)
  })

  it('omits previews that were never captured or are empty', () => {
    const payload = buildAuditExport({
      sessionId: 's1',
      entries,
      previews: { c1: { text: '' }, c2: undefined },
      exportedAt: 't',
    })
    expect(payload.previews).toEqual({})
    expect(payload.stats.previews).toBe(0)
  })

  it('handles an empty trail', () => {
    const payload = buildAuditExport({ sessionId: 's1', entries: [], previews: {}, exportedAt: 't' })
    expect(payload.entries).toEqual([])
    expect(payload.stats).toEqual({ entries: 0, previews: 0, entriesWithoutPreview: 0 })
  })

  it('marks how many rows ship without their diff', () => {
    const payload = buildAuditExport({
      sessionId: 's1',
      entries,
      // `c1` only: `c2` was released by the shared cache, the third row has no call id.
      previews: { c1: { text: 'flat' } },
      exportedAt: 't',
    })
    expect(payload.stats).toEqual({ entries: 3, previews: 1, entriesWithoutPreview: 2 })
  })

  it('exports previews whose call ids shadow Object.prototype', async () => {
    // `constructor` / `__proto__` / `toString` are legal call ids. On a plain object the
    // first two used to be dropped silently (membership through the prototype chain, or a
    // prototype assignment for `__proto__`); the export must carry all three.
    const shadowing: readonly AuditEntry[] = ['constructor', '__proto__', 'toString', 'constructor'].map(
      (callId, index) => ({ at: index, tool: 'write', path: `${callId}.ts`, outcome: 'asked' as const, callId }),
    )
    const collected = await collectPreviews(shadowing, async (callId) => ({ text: `preview-${callId}` }))
    expect(Object.keys(collected).sort()).toEqual(['__proto__', 'constructor', 'toString'])

    const payload = buildAuditExport({ sessionId: 's1', entries: shadowing, previews: collected, exportedAt: 't' })
    expect(Object.keys(payload.previews).sort()).toEqual(['__proto__', 'constructor', 'toString'])
    expect(payload.previews['constructor']?.text).toBe('preview-constructor')
    expect(payload.previews['toString']?.text).toBe('preview-toString')
    expect(payload.previews['__proto__']?.text).toBe('preview-__proto__')
    expect(payload.stats.previews).toBe(3)

    // The downloaded file is JSON: the `__proto__` preview must survive a round trip too.
    const round = JSON.parse(JSON.stringify(payload)) as { previews: Record<string, { text?: string }>; stats: { previews: number } }
    expect(round.stats.previews).toBe(3)
    expect(round.previews['__proto__']?.text).toBe('preview-__proto__')
    expect(round.previews['constructor']?.text).toBe('preview-constructor')
  })

  it('does not mistake an inherited property for a captured or exported preview', async () => {
    const entries: readonly AuditEntry[] = [{ at: 1, tool: 'write', outcome: 'asked', callId: 'constructor' }]
    const collected = await collectPreviews(entries, async () => null)
    expect(Object.keys(collected)).toEqual([])
    const payload = buildAuditExport({ sessionId: 's1', entries, previews: {}, exportedAt: 't' })
    expect(payload.previews).toEqual({})
    expect(payload.stats.previews).toBe(0)
  })
})

describe('collectPreviews', () => {
  it('fetches each call once and keys the result by call id', async () => {
    const asked: string[] = []
    const duplicate: readonly AuditEntry[] = [...entries, { at: 4, tool: 'write', path: 'a.ts', outcome: 'asked', callId: 'c1' }]
    const previews = await collectPreviews(duplicate, async (callId) => {
      asked.push(callId)
      return { text: `preview-${callId}` }
    })
    expect(asked.sort()).toEqual(['c1', 'c2'])
    expect(previews.c1?.text).toBe('preview-c1')
    expect(previews.c2?.text).toBe('preview-c2')
  })

  it('leaves out a preview that cannot be read instead of failing the export', async () => {
    const previews = await collectPreviews(entries, async (callId) => {
      if (callId === 'c1') throw new Error('remote failed')
      if (callId === 'c2') return null
      return { text: 'ok' }
    })
    expect(previews).toEqual({})
  })

  it('runs a bounded number of lookups at a time', async () => {
    let active = 0
    let peak = 0
    const many: AuditEntry[] = Array.from({ length: 12 }, (_, index) => ({
      at: index,
      tool: 'write',
      path: `f${String(index)}.ts`,
      outcome: 'asked' as const,
      callId: `c${String(index)}`,
    }))
    await collectPreviews(many, async (callId) => {
      active += 1
      peak = Math.max(peak, active)
      await new Promise((done) => setTimeout(done, 1))
      active -= 1
      return { text: callId }
    }, 4)
    expect(peak).toBeGreaterThan(1)
    expect(peak).toBeLessThanOrEqual(4)
  })

  it('does nothing for a trail with no call ids', async () => {
    const asked: string[] = []
    const previews = await collectPreviews([{ at: 1, tool: 'edit', outcome: 'asked' }], async (callId) => {
      asked.push(callId)
      return null
    })
    expect(asked).toEqual([])
    expect(previews).toEqual({})
  })

  it('reports progress for every fetched call', async () => {
    const seen: string[] = []
    const previews = await collectPreviews(
      entries,
      async (callId) => ({ text: `preview-${callId}` }),
      2,
      { onProgress: (done, total) => seen.push(`${String(done)}/${String(total)}`) },
    )
    expect(Object.keys(previews).sort()).toEqual(['c1', 'c2'])
    expect(seen).toEqual(['1/2', '2/2'])
  })

  it('stops scheduling lookups once the export is cancelled', async () => {
    const controller = new AbortController()
    const asked: string[] = []
    const previews = await collectPreviews(
      entries,
      async (callId) => {
        asked.push(callId)
        controller.abort()
        return { text: callId }
      },
      1,
      { signal: controller.signal },
    )
    // The first lookup finishes, then the worker sees the abort and schedules no more.
    expect(asked).toEqual(['c1'])
    expect(Object.keys(previews)).toEqual(['c1'])
  })
})

describe('auditExportName', () => {
  it('names the file after the session and the local export time', () => {
    const at = new Date(2026, 11, 17, 15, 51, 9)
    expect(auditExportName('12345678-abcd', at)).toBe('write-gate-audit-12345678-20261217-155109.json')
  })

  it('sanitizes the session prefix and falls back when there is none', () => {
    expect(auditExportName('../../etc/passwd', new Date(2026, 0, 2, 3, 4, 5))).toBe('write-gate-audit-etcpassw-20260102-030405.json')
    expect(auditExportName(undefined, new Date(2026, 0, 2, 3, 4, 5))).toBe('write-gate-audit-session-20260102-030405.json')
    expect(auditExportName('', new Date(2026, 0, 2, 3, 4, 5))).toBe('write-gate-audit-session-20260102-030405.json')
  })
})
