# Screenshot harness (dev-only)

Renders the README screenshots in `assets/screenshots/` **from the real client
components** — no hand-drawn mock-ups and no edits to `src/`.

The harness boots the built browser bundle (`lib/client.js`) the way DSH does: it defines
`window.__ModuleLoader__`, resolves the platform modules (`react`, `react/jsx-runtime`)
from the local React 18 UMD files, calls the real `apply(ctx)` against a fake Cordis
context, and then mounts the two components `apply()` registered:

| registered slot | mounted component |
| --- | --- |
| `sidebar.right.pane.tab` (key `write-gate-audit`) | `TabBody` → the audit tab |
| `conversation.approval.detail` (key `write-gate-audit`) | `ApprovalDetail` → the card's diff slot |

Data arrives through the same `ctx.remote.writeGate` face production calls (`audit` /
`detail`) from fixed fixtures in `fixtures.js`. The locale service is faked the same way,
so `?lang=zh` renders the plugin's Chinese copy through its own dictionaries — the audit
labels in `assets/screenshots/zh/` are the dictionaries from `src/client/locales.ts`.

Everything else on screen — the session header, chat column, the composer-takeover
approval card, the right-sidebar tab strip — is chrome drawn by `chrome.css`. The
approval card follows the platform's own layout (amber "Waiting for approval" strip,
headline, scroll region, right-aligned reject / allow actions); inside it, the diff box
is the plugin's slot, untouched.

## Run

```bash
pnpm build        # the harness loads lib/client.js
pnpm screenshots  # node tools/screenshot/capture.mjs
```

That writes 2× device-scale PNGs:

| file | scene | capture target |
| --- | --- | --- |
| `overview.png` | approval card + audit tab side by side | the mock window |
| `approval.png` | `edit` approval, structured hunks | the approval card |
| `patch.png` | `apply_patch` approval, patch text + files | the approval card |
| `audit.png` | the session's audit trail | the right sidebar |

Each file is written twice: `assets/screenshots/en/` and `assets/screenshots/zh/`.

## What is real and what is not

- **Real:** both plugin surfaces, their inline styles, the plugin's locale dictionaries,
  and the text of the approval (`write-gate: edit src/lib/auth.ts` plus the preview) —
  that text is the verbatim output of `host/enrich.ts` for the fixture call, not a
  retyped diff.
- **Mock:** the window around them. The card's own headline/preview block is chrome: the
  platform renders `displayReason` there, which is why the shot shows the plain text
  above the structured detail the plugin adds.
- The fixtures use `previewChars: 900` so a whole hunk fits in one frame. With the shipped
  default (400) the same diff is cut after six lines and the detail box ends in `…`.

## Why no browser download

`capture.mjs` launches **the Google Chrome already installed on this machine** through
Playwright's `channel: 'chrome'`, so `playwright install` is never needed (and never run).
Playwright is a devDependency only; `tools/` is not listed in `package.json#files`, so
none of this ships in the npm package.

## Files

- `harness.html` — mock DSH window with the `#panel-host` (tab) and `#detail-host`
  (card detail) mounts.
- `chrome.css` — mock chrome and the dark `--dsw-alias-*` token values the components read.
- `fixtures.js` — deterministic audit entries and `detail` payloads (hunks included).
- `harness.js` — module-loader shim, fake Cordis context, real `apply()`, React roots,
  scene locale and readiness flag (`body[data-ready]`).
- `capture.mjs` — Playwright driver; before each shot it folds a hunk, asserts its lines
  left the DOM and unfolds it again, so a frame cannot be a stale render.
- `serve.mjs` — tiny static server (no dependency) rooted at the repo.

`?scene=approval|patch|audit|overview` and `?lang=en|zh` select the fixture state.
