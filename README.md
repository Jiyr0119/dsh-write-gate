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
- **Bounded preview in the question** — the approval text carries a compact preview: line/byte counts plus the
  first lines of new content (`+ …`), both sides of an `edit` (`- old` / `+ new`), or the head of a patch.
- **Path allowlists** — `docs/**`, `*.md`, `src/generated/**` … matching is suffix-aware, so it also covers
  absolute paths like `/repo/docs/a.md`.
- **Composes with other policy** — the gate calls `next()` first; if downstream policy (permissions, auto
  review) already denies or cancels, that decision stands and no dialog appears.
- **Never fails closed** — without an approval channel or an agent (headless runs), it steps aside instead of
  blocking the tool.

## Install

```bash
dsh plugin --profile web add -w @jiyr0119/dsh-write-gate
```

Then enable it in DSH settings → Plugins → Write Gate (`enabled`), because it starts disabled on purpose.

> The desktop app owns its own profile; install through its plugin manager instead of the CLI.

## Settings

| Field | Default | Meaning |
|---|---|---|
| `enabled` | `false` | Master switch |
| `tools` | `["write","edit","apply_patch"]` | Tool names that require approval |
| `allowPaths` | `[]` | Globs that pass without asking (`docs/**`, `*.md`, …) |
| `previewChars` | `400` | Character budget for the preview inside the approval text |

All fields are `.volatile()`: edits apply without remounting the plugin.

## How it works

```
model calls write/edit/apply_patch
        │
        ▼
tools/pre-execute waterfall  ──►  this plugin (prepend)
        │                            planGate(): tool filter → allowlist → preview
        │                            next() first, then ask only if downstream allows
        ▼
approval seam (ctx.approval)  ──►  platform approval UI → allowed / rejected / cancelled
        │
        ▼
tool body runs, or the model receives the denial
```

The decision core (`src/host/gate.ts`) is pure: tool filter, glob matching, preview building, truncation. Tested
without Cordis or an agent.

## Safety model

| Layer | Behaviour |
|---|---|
| Failure mode | never denies by itself; without approval/agent it stands aside |
| Ordering | `next()` runs first; downstream denials win and skip the dialog |
| Preview budget | `previewChars` (80–4000) caps what enters the approval text |
| Path matching | suffix-aware globs; `*` never crosses `/`, `**` does |
| Scope | host half only — no browser bundle, no DOM, no styling drift |

## Develop

```bash
pnpm install
pnpm test        # 25 cases: policy, globs, previews, Config
pnpm typecheck
pnpm build       # lib/index.js (host-only ESM)
pnpm smoke       # loads the bundle, drives the listener: pass / ask / allowlist / disabled / headless
```

Read [`docs/design.md`](docs/design.md) for the verified platform facts (`exec` shape, decision shape, the
`ask` → approval path) and the roadmap (real diff preview, `apply_patch` path parsing, session-scoped
"allow for this turn").

## Known limits

- The approval text is plain text with a width constraint; there is no rich diff view until the approval card
  exposes a custom slot.
- `apply_patch` carries a patch, not a `file_path`, so it can only be gated as a whole.

## License

MIT © 2026 Jiyr0119
