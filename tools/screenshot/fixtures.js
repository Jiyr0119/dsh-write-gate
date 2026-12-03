/**
 * Deterministic fixtures for the README screenshots (dev-only, never shipped).
 *
 * The preview texts and hunks are not hand-written: they are the verbatim output of
 * `host/enrich.ts` for the `edit` / `apply_patch` calls below, computed with
 * `detailChars: 900` so a whole hunk fits in one shot. The card title is the one-line
 * summary the Host now sends (`write-gate: edit <path> · N hunks · +a -b`); the diff
 * itself only renders inside `conversation.approval.detail`.
 *
 * Times are fixed instants; the capture runs with `timezoneId: 'Asia/Shanghai'`, so the
 * audit tab always prints the same clock.
 */
(function () {
  'use strict'

  /** `write-gate: edit src/lib/auth.ts` — the plain text the approval card shows today. */
  var EDIT_PREVIEW = [
    "~ src/lib/auth.ts: 37 → 44 lines",
    "@@ -36,2 +36,9 @@",
    "   return now - session.issuedAt",
    " }",
    "+",
    "+/** Verify a token: signature first, then TTL. Returns why it failed. */",
    "+export function verifySession(session: Session, secret: string, now = Date.now()): VerifyResult {",
    "+  if (!verifySignature(session, secret)) return { ok: false, reason: 'tampered' }",
    "+  if (now - session.issuedAt > SESSION_TTL_MS) return { ok: false, reason: 'expired' }",
    "+  return { ok: true }",
    "+}",
  ].join('\n')

  /** The same change as structured hunks, straight off `writeGate.detail`. */
  var EDIT_HUNKS = [
    {
      "header": "@@ -36,2 +36,9 @@",
      "oldStart": 36,
      "oldCount": 2,
      "newStart": 36,
      "newCount": 9,
      "lines": [
        {
          "kind": "context",
          "text": "  return now - session.issuedAt",
          "oldLine": 36,
          "newLine": 36
        },
        {
          "kind": "context",
          "text": "}",
          "oldLine": 37,
          "newLine": 37
        },
        {
          "kind": "add",
          "text": "",
          "newLine": 38
        },
        {
          "kind": "add",
          "text": "/** Verify a token: signature first, then TTL. Returns why it failed. */",
          "newLine": 39
        },
        {
          "kind": "add",
          "text": "export function verifySession(session: Session, secret: string, now = Date.now()): VerifyResult {",
          "newLine": 40
        },
        {
          "kind": "add",
          "text": "  if (!verifySignature(session, secret)) return { ok: false, reason: 'tampered' }",
          "newLine": 41
        },
        {
          "kind": "add",
          "text": "  if (now - session.issuedAt > SESSION_TTL_MS) return { ok: false, reason: 'expired' }",
          "newLine": 42
        },
        {
          "kind": "add",
          "text": "  return { ok: true }",
          "newLine": 43
        },
        {
          "kind": "add",
          "text": "}",
          "newLine": 44
        }
      ]
    }
  ]

  /** `write-gate: apply_patch` — a patch carries no single path, so the preview is the patch. */
  var PATCH_PREVIEW = [
    "patch: 12 lines, 2 files (src/lib/auth.ts, docs/adr/0007-session-ttl.md)",
    "*** Update File: src/lib/auth.ts",
    "@@",
    " /** Session lifetime: 30 days. */",
    "-const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000",
    "+const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000",
    "*** Add File: docs/adr/0007-session-ttl.md",
    "+# ADR 0007 — session TTL",
    "+",
    "+Session tokens are valid for **7 days**, down from 30.",
    "+Extension happens on refresh, never on read.",
  ].join('\n')

  var PATCH_HUNKS = [
    {
      "header": "@@",
      "oldStart": 1,
      "oldCount": 2,
      "newStart": 1,
      "newCount": 2,
      "lines": [
        {
          "kind": "context",
          "text": "/** Session lifetime: 30 days. */",
          "oldLine": 1,
          "newLine": 1
        },
        {
          "kind": "del",
          "text": "const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000",
          "oldLine": 2
        },
        {
          "kind": "add",
          "text": "const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000",
          "newLine": 2
        }
      ]
    }
  ]

  /** One-line card titles, exactly as `summarize()` in `src/index.ts` builds them. */
  function summaryFor(tool, path, hunks) {
    var add = 0
    var del = 0
    hunks.forEach(function (hunk) {
      hunk.lines.forEach(function (line) {
        if (line.kind === 'add') add += 1
        else if (line.kind === 'del') del += 1
      })
    })
    var size = (add > 0 ? '+' + add : '') + (add > 0 && del > 0 ? ' ' : '') + (del > 0 ? '-' + del : '')
    var target = path === null ? '' : ' ' + path
    var files = hunks.length > 1 ? '' : ''
    return {
      en: 'write-gate: ' + tool + target + ' \u00b7 ' + hunks.length + (hunks.length === 1 ? ' hunk' : ' hunks') + (size === '' ? '' : ' \u00b7 ' + size),
      zh: '\u5199\u5165\u95f8\u95e8: ' + tool + target + ' \u00b7 ' + hunks.length + ' \u5904\u6539\u52a8' + (size === '' ? '' : ' \u00b7 ' + size),
    }
  }

  EDIT_HUNKS.forEach(function (hunk) { hunk.path = 'src/lib/auth.ts' })
  PATCH_HUNKS.forEach(function (hunk) { hunk.path = 'src/lib/auth.ts' })

  window.__FIXTURES = {
    sessionId: 'a41f9c2e-5d3b-4a17-9f0c-2b6e8d5a1c73',
    workspace: 'dsh-write-gate',
    /** The two gated calls: one `edit` with a real diff, one `apply_patch`. */
    details: {
      'call-8f21c4': { text: EDIT_PREVIEW, hunks: EDIT_HUNKS },
      'call-3c07a9': { text: PATCH_PREVIEW, hunks: PATCH_HUNKS, files: ["src/lib/auth.ts","docs/adr/0007-session-ttl.md"] },
    },
    /** What the audit tab lists: oldest first, as the Host keeps it. */
    audit: {
      entries: [
        { at: Date.parse('2026-12-02T14:02:11+08:00'), tool: 'write', path: 'src/lib/auth.ts', outcome: 'allowed-once', callId: 'call-1111' },
        { at: Date.parse('2026-12-02T14:02:38+08:00'), tool: 'edit', path: 'src/lib/auth.ts', outcome: 'allowed-once', callId: 'call-8f21c4' },
        { at: Date.parse('2026-12-02T14:03:05+08:00'), tool: 'edit', path: 'src/lib/session-store.ts', outcome: 'rejected', callId: 'call-2222' },
        { at: Date.parse('2026-12-02T14:03:29+08:00'), tool: 'edit', path: 'src/lib/auth.ts', outcome: 'remembered' },
        { at: Date.parse('2026-12-02T14:05:02+08:00'), tool: 'apply_patch', files: ['src/lib/auth.ts', 'docs/adr/0007-session-ttl.md'], outcome: 'allowed-once', callId: 'call-3c07a9' },
        { at: Date.parse('2026-12-02T14:05:44+08:00'), tool: 'write', path: 'src/lib/session-store.ts', outcome: 'cancelled', callId: 'call-3333' },
        { at: Date.parse('2026-12-02T14:05:58+08:00'), tool: 'write', path: 'src/lib/auth.ts', outcome: 'remembered' },
        { at: Date.parse('2026-12-02T14:06:10+08:00'), tool: 'edit', path: 'src/lib/auth.ts', outcome: 'asked', callId: 'call-8f21c4' },
      ],
    },
    /** Scene payloads: the card headline and the call whose detail is rendered. */
    scenes: {
      approval: { callId: 'call-8f21c4', pending: 'edit src/lib/auth.ts', summary: summaryFor('edit', 'src/lib/auth.ts', EDIT_HUNKS) },
      overview: { callId: 'call-8f21c4', pending: 'edit src/lib/auth.ts', summary: summaryFor('edit', 'src/lib/auth.ts', EDIT_HUNKS) },
      patch: { callId: 'call-3c07a9', pending: 'apply_patch', summary: summaryFor('apply_patch', 'src/lib/auth.ts', PATCH_HUNKS) },
      audit: null,
    },
  }
})()
