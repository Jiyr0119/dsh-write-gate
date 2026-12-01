# dsh-write-gate

**[English](README.md)** | [中文](README.zh.md)

A pre-write approval gate for the **DeepSeek Harness**. It hooks the platform's
`tools/pre-execute` waterfall and turns `write` / `edit` / `apply_patch` into an approval question before
the tool body runs.

> Status: **opt-in, host-only**. Off until you enable it; it never denies on its own — the platform's
> approval seam (the composer takeover you already know) is where the user decides.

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
- **Remembers a grant for the session (opt-in)** — the platform only ever grants `allowed-once`; with
  `rememberApprovals` the gate remembers "this tool, this path, approved" for the rest of the session and stops
  asking. Off by default, because it trades prompts for silent repeats.
- **Audit tab** — a right-sidebar tab lists what the gate asked in this session and how each ask ended
  (asked / allowed / rejected / remembered), served by the plugin's own `writeGate` Remote.
- **Diff detail inside the approval card** — the card already shows the preview as text; a detail slot renders
  the same change as structured hunks: old/new line-number gutters, `+` green / `-` red, and each hunk folds.
- **Never fails closed** — without an approval channel, an agent, or an interactive approval policy, it steps
  aside instead of blocking the tool.

## Install

```bash
dsh plugin --profile web add -w @jiyr0119/dsh-write-gate
```

Then enable it in DSH settings → Plugins → Write Gate (`enabled`), because it starts disabled on purpose.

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
| `previewChars` | `400` | Character budget for the preview inside the approval text |
| `rememberApprovals` | `false` | Stop asking again for the same tool + path once approved in this session |

All fields are `.volatile()`: edits apply without remounting the plugin.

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
| Failure mode | never denies by itself; without a seam, an agent, or an interactive policy it stands aside |
| Ordering | `next()` runs first; downstream denials win and skip the dialog; a downstream ask keeps its text |
| Preview budget | `previewChars` (80–4000) caps what enters the approval text |
| Preview read | one `ctx.fs` read of the target only after downstream allows; ≤96 KiB, ≤1.5 s, `exec.signal`-bound, any failure falls back to the summary |
| Remembered grants | keyed by session + tool + path, learned from the committed `approval/asked`/`approval/decided` audit pair, never persisted, never for `apply_patch`, off unless enabled |
| Path matching | suffix-aware globs; `*` never crosses `/`, `**/` spans whole directories, `..` never matches |
| Scope | host half only — no browser bundle, no DOM, no styling drift |

> This is an approval gate, not a sandbox. Tools that write files another way (for example `bash` with a
> heredoc) are outside it; it makes `write` / `edit` / `apply_patch` visible before they run, nothing more.

## Develop

```bash
pnpm install
pnpm test        # 101 cases: policy, globs, diff, patch parsing, enrich, ledger, Config, listener
pnpm typecheck
pnpm build       # lib/index.js (host ESM) + lib/client.js (browser bundle)
pnpm smoke       # host: pass / ask / allowlist / traversal / disabled / headless / non-interactive /
                 # patch / diff / patch-allowlist / remembered; client: tab, slots and Remote mount
```

Read [`docs/design.md`](docs/design.md) for the verified platform facts (`exec` shape, decision shape, the
`ask` → approval path, the client half) and [`ROADMAP.md`](ROADMAP.md) for what shipped and what comes next
(structured diff detail, hunk folding).

## Known limits

- The approval text is plain text with a width constraint; there is no rich diff view until the approval card
  exposes a custom slot.
- `apply_patch` carries a patch, not a `file_path`: its preview is the patch itself (with the touched files
  listed and allowlisted), not a diff reconstructed against the current files.
- A diff needs a readable target: files over 96 KiB, binaries, a slow or failing filesystem, or a profile with
  no `ctx.fs` show the compact summary instead.
- The audit tab and the card detail are client-half surfaces: they need the right sidebar and the approval card
  to be composed. They are read-only and can be missing without affecting the gate.
- Approval is delegated wholesale to the platform seam: if the session's approval policy is `never`, there is no
  dialog to show, and the gate stays out of the way instead of failing the call.

## License

MIT © 2026 Jiyr0119
