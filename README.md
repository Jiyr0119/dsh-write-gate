# dsh-write-gate

**[English](README.md)** | [中文](README.zh.md)

<!-- badges:start -->
[![License](https://img.shields.io/github/license/Jiyr0119/dsh-write-gate)](LICENSE)
[![CI](https://github.com/Jiyr0119/dsh-write-gate/actions/workflows/ci.yml/badge.svg)](https://github.com/Jiyr0119/dsh-write-gate/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/@jiyr0119/dsh-write-gate)](https://www.npmjs.com/package/@jiyr0119/dsh-write-gate)
[![npm downloads](https://img.shields.io/npm/dt/@jiyr0119/dsh-write-gate)](https://www.npmjs.com/package/@jiyr0119/dsh-write-gate)
![DSH](https://img.shields.io/badge/DSH-0.3.0--rc.x-4c8dff)
[![Awesome DSH Plugin](https://awesome-dsh-plugin.com/badge.svg)](https://awesome-dsh-plugin.com)
<!-- badges:end -->

<p align="center">
  ⭐ If you find this useful, give it a Star — it makes the author's day &nbsp;·&nbsp; <a href="https://github.com/Jiyr0119/dsh-write-gate">★ Give a Star</a>
</p>

A pre-write approval gate for the **DeepSeek Harness**. It hooks the platform's
`tools/pre-execute` waterfall and turns `write` / `edit` / `apply_patch` into an approval question before
the tool body runs.

> Status: **opt-in**. Off until you enable it; it never denies on its own — the platform's approval seam
> (the composer takeover you already know) is where the user decides. The browser half is read-only: the audit
> tab and the card detail slot can both be missing without affecting the gate.

## Live panel

![The write gate live panel in DSH 0.3.0-rc.3](assets/screenshots/zh/live-panel-dsh-0.3.0-rc.3-v0.10.2.png)

*Real run — not a fixture: DSH **0.3.0-rc.3** Web captured in an isolated profile (1280×800, dark theme, Chinese UI), with this plugin's v0.10.2 「写入闸门」 tab open in the right sidebar; the label on the shot names the package and version.*

## Historical screenshots

*Historical component renders from earlier builds with deterministic fixtures (English UI):*

![The write gate inside DSH: the approval card with a structured diff, and the audit tab](assets/screenshots/en/overview.png)

*The gate holding `edit src/lib/auth.ts` before the tool body runs: the platform's approval card replaces the composer, and the audit tab sits in the right sidebar.*

<details>
<summary><b>More screenshots</b> · 更多截图</summary>

![Approval card with a structured diff](assets/screenshots/en/approval.png)

*The approval card: the same change as structured hunks — a sticky per-file header with its `+a −b`, old/new line-number gutters, `+` green / `-` red, each file and hunk foldable, both axes scrollable. The one-line headline above it is this plugin's `displayReason` (`Edit <path> · +7 −2`); the diff itself only enters this slot.*

![apply_patch approval](assets/screenshots/en/patch.png)

*`apply_patch` carries no single `file_path`, so its preview is the patch itself: one section per touched file, and every one of them has to be allowlisted before the gate stays quiet.*

![Audit tab](assets/screenshots/en/audit.png)

*The audit tab: a status line that says why nothing may be asking, the session's remembered grants, and every ask with how it ended. A row opens the same diff inline.*

![Row settings](assets/screenshots/en/config.png)

*The row's settings page: the two switches and the two character budgets, written straight through the platform's `configForms` service.*

Historical screenshots rendered from the real components with deterministic fixtures by [`tools/screenshot/`](tools/screenshot/) (`pnpm screenshots`) — the window chrome is a mock, what it holds is what ships. The real DSH 0.3.0-rc.3 capture is the Live panel above.

</details>

## What it does

- **Gate the file writers** — `write`, `edit` and `apply_patch` are configurable; everything else passes through
  untouched.
- **A real diff in the question** — `write` and `edit` read the current file and render a bounded line-level
  unified diff (`@@ -a,b +c,d @@` with context), so the question says what changes, not just what will exist.
  A new file, an oversized/binary/unreadable target, or a slow disk falls back to the compact summary.
- **Path allowlists** — `docs/**`, `*.md`, `src/generated/**` … matching is suffix-aware, so it also covers
  absolute paths like `/repo/docs/a.md`; a path that climbs out of the tree with `..` never matches. A patch is
  allowlisted only when every file it names is.
- **Composes with other policy** — the gate calls `next()` first; if downstream policy (permissions, auto
  review) already denies or cancels, that decision stands and no dialog appears. An ask raised downstream keeps
  its reason and gains this gate's preview.
- **Remembers a grant only when you explicitly tick “Remember”** — the platform's tool-approval card only
  ever returns `allowed-once`; this gate never promotes that one-shot on its own. With
  `rememberApprovals` on, the card's detail slot offers *Remember this tool and file for this session*;
  only a call you ticked and allowed becomes a grant. A grant is bound to the session, the canonical
  working directory, `(tool, path)` and the target's stat fingerprint (`dev`, `ino`, `size`, `mtimeNs`,
  `ctimeNs`); before every reuse the gate runs a fresh `lstat`, and any changed field is a different
  file that asks again. Changing the session working directory clears the session's grants; a
  deleted/recreated file — even one that reuses the same inode, as ext4 does — or one turned into a
  symlink no longer matches and asks again. Because size and timestamps are part of the fingerprint,
  any change to the file since it was remembered (including a just-allowed write) also asks again;
  `apply_patch` is never remembered.
- **Audit tab** — a right-sidebar tab lists what the gate asked and how each ask ended
  (asked / allowed / rejected / remembered). Each row opens the captured diff, the header says *why* nothing may
  be asking (disabled / approval policy `never` / no call yet), the session's remembered grants can be revoked
  one by one, and the trail exports to JSON **together with the captured diffs** — an exported record shows what
  was proposed, not just that something happened. The Host keeps it in memory only.
- **Diff detail inside the approval card** — a detail slot renders the change as structured hunks: per-file
  sections with `+a -b`, numbered hunks, old/new line-number gutters, `+` green / `-` red; each file and each
  hunk folds.
- **Never fails silently** — without an approval channel, an agent, or an interactive approval policy, it
  steps aside and records a degraded allow; an approval policy that cannot be *read* is different: the
  write is refused (fail-closed) and never reaches the tool body.

## Install

```bash
dsh plugin --profile web add -w @jiyr0119/dsh-write-gate
```

> Requires **DSH 0.3.0-rc.1 or newer in the 0.3 line** (`engines.dsh: ^0.3.0-rc.1`, which also admits
> 0.3.0-rc.2 / 0.3.0-rc.3 and 0.3.x). On DSH 0.2.x the platform refuses this release by version check —
> stay on 0.7.0 there.

Then turn the `write-gate` row on in **Plugins** and open its **配置 / Configure** page to switch
`enabled` on — it starts disabled on purpose. (Compositions without the settings service still fall back
to this row's `config` in the profile's `cordis.patch.yml`):

```yaml
- id: write-gate
  name: '@jiyr0119/dsh-write-gate'
  config:
    enabled: true
```

> The gate only prompts under an **interactive approval policy**. The Permissions preset `danger-full-access`
> sets `approval: never`, which rejects every request without showing a dialog — the gate stands aside instead
> of turning your writes into unexplained `APPROVAL_REJECTED` errors. Select `workspace-write` (or any preset
> with `approval: ask`) to actually get the prompt.

> The desktop app owns its own profile; install through its plugin manager instead of the CLI.

## Settings

| Field | Default | Meaning |
|---|---|---|
| `enabled` | `false` | Master switch |
| `tools` | `["write","edit","apply_patch"]` | Tool names that require approval |
| `allowPaths` | `[]` | Globs that pass without asking (`docs/**`, `*.md`, …) |
| `previewChars` | `400` | Character budget for the plain-text fallback preview in the approval text |
| `detailChars` | `4000` | Character budget for the structured diff in the card's detail slot |
| `rememberApprovals` | `false` | Offer the card's explicit **Remember** checkbox; grants bind to session + canonical cwd + tool + path + target stat fingerprint, never cover `apply_patch` |

All fields are `.volatile()`: edits apply without remounting the plugin.

### Not seeing a prompt?

Open the **Write gate** tab in the right sidebar: its status line says why. The gate only asks when:

1. the plugin is enabled (`enabled: true` — it ships off);
2. the tool is in `tools` and its path is not covered by `allowPaths`;
3. the session approval policy is `ask` — with `never` (the `danger-full-access` preset) the platform
   would reject without a dialog, so the gate stands aside and the audit tab stays empty.

Also check that the session really wrote a file: reads and `bash`-based writes are outside the gate.

## How it works

```
model calls write/edit/apply_patch
        │
        ▼
tools/pre-execute waterfall  ──►  this plugin (prepend)
        │                            canPrompt(): seam + agent + `ask` policy
        │                            planGate(): tool filter → allowlist → summary
        │                            next() first, then ask only if downstream allows
        │                            then (and only then) read the target and diff it
        ▼
approval seam (ctx.approval)  ──►  platform approval UI → allowed / rejected / cancelled
        │
        ▼
tool body runs, or the model receives the denial
```

Three pure modules carry the interesting logic: `host/gate.ts` (tool filter, glob matching, summary),
`host/diff.ts` (prefix/suffix trim + LCS + unified hunks) and `host/patch.ts` (patch paths and preview).
`host/enrich.ts` joins them to a file-reader port. All are tested without Cordis, an agent, or a filesystem.

## Safety model

| Layer | Behaviour |
|---|---|
| Failure mode | structural gaps (no approval seam, no routed agent, an explicit `never` policy) still allow the call, but the trail records a degraded allow and the tab shows a red “cannot ask” banner; a policy *read* failure is fail-closed — the write is refused and never reaches the tool body |
| Ordering | `next()` runs first; downstream denials win and skip the dialog; a downstream ask keeps its text |
| Preview budget | `previewChars` (80–4000) caps the plain-text fallback; `detailChars` (400–20000) caps the structured hunks |
| Preview read | one `ctx.fs` read of the target only after downstream allows; ≤96 KiB, ≤1.5 s, `exec.signal`-bound, any failure falls back to the summary |
| Preview cache | one in-memory cache shared by every session: ≤512 captured diffs and ≈8 MiB estimated, least-recently-used evicted first; released when the audit row leaves the 200-entry trail, when the session is disposed, or under budget pressure |
| Truncation consent | a budget-cut preview is labelled in the card title (`preview cut`, plus `N files (K shown)` for patches); the detail slot shows a notice above the scroll frame saying approval still applies the full change and lists every file the approval will write |
| Remembered grants | only `allowed-once` + an explicit Remember tick on the card + `rememberApprovals`; keyed by session + canonical cwd digest + tool + path + target stat fingerprint (`dev`, `ino`, `size`, `mtimeNs`, `ctimeNs`); fresh `lstat` before every hit, and any fingerprint change asks again — including a deleted/recreated file that reuses the inode, a modified file, or a just-allowed write; cwd change clears; symlink never matches; never `apply_patch`; memory only; binding uses the Host's local filesystem, so a remote execution host or an unreadable target is simply never remembered (asked every time) |
| Path matching | suffix-aware globs; `*` never crosses `/`, `**/` spans whole directories, `..` never matches |
| Remote surfaces | every `writeGate` Remote method is owner-only: a non-owner Peer (e.g. `share-viewer`) is refused with `write-gate/forbidden`. The wire `sessionId` / `callId` still selects an owner session, because `RemoteInvocation` carries no session identity (see “Trust boundary” below) |
| Scope | only the configured file writers (`write` / `edit` / `apply_patch`) are gated when the gate is enabled; reads, shell tools and every other writer pass through |

> This is an approval gate, not a sandbox. Tools that write files another way (for example `bash` with a
> heredoc) are outside it; it makes `write` / `edit` / `apply_patch` visible before they run, nothing more.

### Trust boundary and non-goals

- **Only the listed tools are gated.** `write`, `edit` and `apply_patch` (or whatever `tools` lists) are
  intercepted before their tool body runs. Everything else is outside this plugin: `bash` / `pwsh` and
  any shell heredoc, redirect, `sed -i`, package script or `curl | sh`; `git` operations; MCP tools;
  plugin or subagent code; `tool-document`; and `str_replace_editor` unless it is added to `tools`. The
  platform's sandbox, permissions and auto-review remain the enforcement boundary for those paths.
- **It is an approval prompt, not a content filter or sandbox.** The card shows a bounded preview (target
  reads cap at 96 KiB and 1.5 s; `previewChars` / `detailChars` cap the text; a truncated preview says so
  and lists every file it will write). Files over the cap, binaries or unreadable targets fall back to
  the compact summary — approving always applies the full change, and you are responsible for what you
  approve. `allowPaths` skips the question by design; a glob that matches a sensitive file lets it through.
- **The audit trail is in-memory and owner-only.** It survives no restart, keeps 200 rows per session and
  a shared 8 MiB preview cache, and is exported only through the owner's JSON download. Every Remote
  method refuses a non-owner Peer with `write-gate/forbidden`, on top of the platform's `remoteAccess`
  policy. **Residual (M12):** `audit(sessionId)` / `status(sessionId)` / `revoke(...)` still accept an
  owner-supplied `sessionId`, and `detail(callId)` an owner-supplied `callId`; `RemoteInvocation` exposes
  the calling Peer and its principal but no session identity (one Peer may hold several sessions), so a
  cross-session read or revoke *within the owner's own sessions* cannot be bound to “the caller's
  session” yet. Do not expose these methods to a non-owner principal; sharing a trail in the future needs
  a session-scoped Remote binding first.

## Develop

```bash
pnpm install
pnpm test        # 280 cases: policy, globs, diff, patch parsing, enrich, ledger, grants, audit export, metadata, Config, Remote, slot registration
pnpm typecheck
pnpm build       # lib/index.js (host ESM) + lib/client.js (browser bundle)
pnpm smoke       # host: pass / ask / allowlist / traversal / disabled / headless / non-interactive /
                 # patch / diff / patch-allowlist / explicit-remember binding; client: tab, slots and Remote mount
pnpm screenshots # re-render assets/screenshots/{en,zh} from lib/client.js (uses your installed Chrome)
```

Read [`docs/design.md`](docs/design.md) for the verified platform facts (`exec` shape, decision shape, the
`ask` → approval path, the client half) and [`ROADMAP.md`](ROADMAP.md) for what shipped and what comes next.
The README screenshots are produced by [`tools/screenshot/`](tools/screenshot/), a dev-only harness that mounts
the built client bundle in a mock DSH window.

## Known limits

- The card title is one line — tool, target, hunk and line counts — because the platform renders it at 15px
  without preserving newlines. The diff itself lives in the card's detail slot, which only exists where the
  platform composes `conversation.approval.detail`; without it you get the plain-text fallback bounded by
  `previewChars`, not a broken card. When the budget cut the preview, the title says `preview cut` and the
  counters read `at least +3 −1` instead of an unexplained `≥`; the card detail repeats it on the first
  screen, says approval still applies the full change, and lists every file the approval writes — including
  files whose diff was cut off entirely.
- `apply_patch` carries a patch, not a `file_path`: its preview is the patch itself (with the touched files
  listed and allowlisted), not a diff reconstructed against the current files.
- A diff needs a readable target: files over 96 KiB, binaries, a slow or failing filesystem, or a profile with
  no `ctx.fs` show the compact summary instead.
- The audit tab and the card detail are client-half surfaces: they need the right sidebar and the approval card
  to be composed. They are read-only and can be missing without affecting the gate.
- The card detail is a *shadow* over the platform's own `conversation.approval.detail` occupant: the plugin
  registers it at a negative priority (`-1`), because that slot is `single`, its built-in occupant sits at `0`,
  and only the lowest priority renders. Registering at `0` would make bundle load order decide who crashes at
  boot; a lower priority coexists with the built-in in every order and still wins the render.
- The declaring packages of the slots this plugin fills — `@deepseek-ai/dsh-client-ui-approval`,
  `@deepseek-ai/dsh-client-ui-plugin-manager`, `@deepseek-ai/dsh-client-ui-sidebar-right` — are listed in
  `dsh.client.inject` so their bundles load first. Those entries order **bundle loading**, not `apply()`:
  a slot declaration can still arrive after this plugin applied, which is why registration waits on
  `slots.inject()` and a same-cell collision is logged and skipped instead of thrown. A composition without
  one of those packages simply never declares that slot, and the surface stays hidden.
- The gate never pretends it can ask. If the approval seam is missing, the call has no routed session, or the
  session policy is `never`, the write still goes through — that is a structural property of the profile — but
  the trail gains an `allowed-degraded` row with the reason and the tab shows a red degraded banner (“this
  session cannot ask; writes land directly on disk”). A policy that cannot be *read* is different: the write is
  refused with localized text and the tab marks the session degraded/fail-closed, so nothing lands on disk.
- Each session's audit trail keeps the latest 200 entries. Captured diffs live in **one in-memory cache shared by
  every session**: at most 512 previews and about 8 MiB (estimated size), evicted least-recently-used first. A diff
  is released when its audit row leaves the 200-entry window, when its session ends, or when the shared cache needs
  room — so on a profile with many busy sessions a listed row can outlive its diff. Export lists every entry and the
  diffs still cached (`stats.previews` counts them, `stats.entriesWithoutPreview` counts the rows that ship
  without one); export the trail before ending a session if you need the evidence to outlive it.
- Approval is delegated wholesale to the platform seam: if the session's approval policy is `never`, there is no
  dialog to show, and the gate stays out of the way instead of failing the call.

<!-- family:start -->
## More DSH plugins by @jiyr0119

GitHub · npm:

- [Mission Deck](https://github.com/Jiyr0119/dsh-mission-deck) · [npm](https://www.npmjs.com/package/@jiyr0119/dsh-mission-deck) — session-level mission card: freeze acceptance, record evidence, stale checks, verified close
- [Workspace Explorer](https://github.com/Jiyr0119/dsh-workspace-explorer) · [npm](https://www.npmjs.com/package/@jiyr0119/dsh-workspace-explorer) — right-sidebar file tree, search, @ references and conflict-checked editing
- [Git Review](https://github.com/Jiyr0119/dsh-git-review) · [npm](https://www.npmjs.com/package/@jiyr0119/dsh-git-review) — right-sidebar per-file diff and hunk staging
- [Service Console](https://github.com/Jiyr0119/dsh-service-console) · [npm](https://www.npmjs.com/package/@jiyr0119/dsh-service-console) — discover local services and ports, inspect/stop/restart safely
- [Plugin Starter](https://github.com/Jiyr0119/dsh-plugin-starter) · [npm](https://www.npmjs.com/package/@jiyr0119/dsh-plugin-starter) — native plugin Host/Client scaffold with build and test tooling
<!-- family:end -->

## License

MIT © 2026 Jiyr0119
