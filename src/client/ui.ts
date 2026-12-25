/**
 * The browser half's visual system: one stylesheet, injected once.
 *
 * The client bundle is a plain CommonJS closure handed to `window.__ModuleLoader__`, and the
 * build has no CSS pipeline, so the rules travel as a string and land in a single `<style>`
 * element. Nothing here is scoped by a CSS module: every class is prefixed `wg-`, which is
 * enough because no DSH surface uses that prefix.
 *
 * Rules of the system, so the three surfaces stay one product:
 *
 * - Only platform tokens carry colour. The hex fallbacks exist for compositions that predate
 *   a token, and they are always the platform's own values.
 * - Spacing is a 4px grid; the panel is dense on purpose (a right sidebar is 320px wide), so
 *   the rhythm comes from hairlines and 4/6/8/12 steps rather than big padding.
 * - Type has three sizes and two families: 13px UI, 12px mono for anything the user would
 *   copy (paths, diffs), 11px for metadata and labels.
 * - State colour is semantic and never decorative: green means a grant that can still be
 *   used, red a rejection, amber something the user has to fix.
 *
 * @module @jiyr0119/dsh-write-gate/client/ui
 */

/** `<style>` element id; also the guard that keeps the sheet single. */
const STYLE_ID = 'dsh-write-gate-styles'

/** The whole sheet. Kept as one template so the bundle stays tree-shakeable per component. */
export const CSS = `
.wg-panel {
  display: flex;
  flex-direction: column;
  min-height: 0;
  height: 100%;
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif;
  font-size: 13px;
  line-height: 1.45;
  color: var(--dsw-alias-label-primary, inherit);
}

/* ---------- header ---------- */
.wg-head {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 10px 12px 8px;
}
.wg-title {
  flex: 1;
  min-width: 0;
  margin: 0;
  font-size: 13px;
  font-weight: 600;
  letter-spacing: -0.005em;
  color: var(--dsw-alias-label-primary, inherit);
}
.wg-actions { display: flex; gap: 4px; flex: none; }
.wg-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 26px;
  height: 26px;
  padding: 0;
  border: 1px solid var(--dsw-alias-border-l1, rgba(128,128,128,0.22));
  border-radius: 6px;
  background: transparent;
  color: var(--dsw-alias-label-secondary, inherit);
  cursor: pointer;
  transition: background 120ms ease, color 120ms ease, border-color 120ms ease;
}
.wg-icon:hover:not(:disabled) {
  background: var(--dsw-alias-interactive-bg-hover, rgba(128,128,128,0.10));
  color: var(--dsw-alias-label-primary, inherit);
  border-color: var(--dsw-alias-border-l2, rgba(128,128,128,0.34));
}
.wg-icon:active:not(:disabled) { transform: translateY(0.5px); }
.wg-icon:disabled { opacity: 0.38; cursor: default; }
.wg-icon[aria-disabled='true'] { opacity: 0.38; cursor: default; }
.wg-icon:focus-visible,
.wg-row:focus-visible,
.wg-filehead:focus-visible,
.wg-hunkhead:focus-visible,
.wg-ghost:focus-visible {
  outline: 2px solid var(--dsw-alias-state-business-primary, #4c8dff);
  outline-offset: 1px;
  border-radius: 5px;
}

/* ---------- status ---------- */
.wg-status {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 0 12px 12px;
}
.wg-dot {
  flex: none;
  width: 6px;
  height: 6px;
  margin-top: 6px;
  border-radius: 50%;
  background: currentColor;
}
.wg-status-title {
  font-size: 12px;
  font-weight: 550;
  color: var(--dsw-alias-label-primary, inherit);
}
.wg-status-note {
  font-size: 12px;
  color: var(--dsw-alias-label-secondary, inherit);
  margin-top: 1px;
}
/* Tone lives in the 6px dot and the degraded banner's border/background, never in the
   body text: the state tokens are icon-bright and fall below 4.5:1 as 11-12px copy on
   white (success 2.3:1, warn 2.2:1). Text stays label-primary (18.9:1) and the row word
   itself ("Allowed" / "Rejected") carries the meaning, so colour is never the only cue. */
.wg-tone-ready, .wg-tone-warn, .wg-tone-off, .wg-tone-degraded { color: var(--dsw-alias-label-primary, inherit); }
.wg-tone-ready .wg-dot { background: var(--dsw-alias-state-success-primary, #22c55e); }
.wg-tone-warn .wg-dot { background: var(--dsw-alias-state-warn-primary, #f59e0b); }
.wg-tone-off .wg-dot { background: var(--dsw-alias-label-secondary, #61666b); }
.wg-tone-degraded .wg-dot { background: var(--dsw-alias-state-error-primary, #ec1313); }
.wg-status.wg-tone-degraded {
  margin: 0 12px 12px;
  padding: 8px 10px;
  border: 1px solid var(--dsw-alias-state-error-primary, #ec1313);
  border-radius: 8px;
  background: rgba(224, 49, 49, 0.08);
}

/* ---------- section labels ---------- */
.wg-label {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
  padding: 4px 12px 5px;
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 0.06em;
  text-transform: uppercase;
  color: var(--dsw-alias-label-secondary, inherit);
}
/* Letter-spacing is a Latin-label device; a CJK label reads loose with it. */
.wg-label:lang(zh) { letter-spacing: 0.02em; }
.wg-label-count {
  font-weight: 500;
  letter-spacing: 0;
  font-variant-numeric: tabular-nums;
}

/* ---------- grants ---------- */
.wg-grants { padding-bottom: 8px; }
.wg-grant {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr) auto;
  align-items: center;
  gap: 6px;
  padding: 3px 12px;
}
.wg-grant:hover { background: var(--dsw-alias-interactive-bg-hover, rgba(128,128,128,0.07)); }
.wg-ghost {
  display: inline-flex;
  align-items: center;
  min-height: 24px;
  border: 0;
  background: transparent;
  padding: 1px 6px;
  border-radius: 5px;
  font: inherit;
  font-size: 11px;
  color: var(--dsw-alias-label-secondary, inherit);
  cursor: pointer;
}
.wg-ghost:hover { background: var(--dsw-alias-interactive-bg-hover, rgba(128,128,128,0.12)); color: var(--dsw-alias-label-primary, inherit); }

/* ---------- trail ---------- */
.wg-list {
  list-style: none;
  margin: 0;
  padding: 0 0 12px;
  overflow: auto;
  min-height: 0;
  flex: 1;
  border-top: 1px solid var(--dsw-alias-border-l1, rgba(128,128,128,0.16));
}
.wg-item { border-bottom: 1px solid var(--dsw-alias-border-l1, rgba(128,128,128,0.14)); }
.wg-row {
  display: grid;
  grid-template-columns: 52px minmax(0, 1fr) auto 12px;
  align-items: baseline;
  gap: 8px;
  width: 100%;
  padding: 6px 12px;
  border: 0;
  background: transparent;
  font: inherit;
  color: inherit;
  text-align: left;
  cursor: default;
}
.wg-row.is-openable { cursor: pointer; }
.wg-row:hover,
.wg-row.is-open { background: var(--dsw-alias-interactive-bg-hover, rgba(128,128,128,0.07)); }
.wg-time {
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 11px;
  font-variant-numeric: tabular-nums;
  color: var(--dsw-alias-label-secondary, inherit);
}
.wg-body { display: flex; align-items: baseline; gap: 6px; min-width: 0; }
.wg-tool {
  flex: none;
  font-size: 11px;
  color: var(--dsw-alias-label-secondary, inherit);
}
.wg-path {
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 12px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--dsw-alias-label-primary, inherit);
}
.wg-outcome {
  flex: none;
  font-size: 11px;
  font-weight: 550;
  white-space: nowrap;
  color: var(--dsw-alias-label-primary, inherit);
}
/* One 6px dot carries the outcome colour; the word next to it stays label-primary so the
   light theme's bright success/warn tokens never become 11px body text. */
.wg-outcome::before {
  content: "";
  display: inline-block;
  width: 6px;
  height: 6px;
  margin-right: 4px;
  border-radius: 50%;
  background: var(--wg-outcome-color, var(--dsw-alias-label-secondary, #61666b));
  vertical-align: middle;
}
.wg-out-ok { --wg-outcome-color: var(--dsw-alias-state-success-primary, #22c55e); }
.wg-out-bad { --wg-outcome-color: var(--dsw-alias-state-error-primary, #ec1313); }
.wg-out-warn { --wg-outcome-color: var(--dsw-alias-state-warn-primary, #f59e0b); }
.wg-out-idle { --wg-outcome-color: var(--dsw-alias-label-secondary, #61666b); }
.wg-out-info { --wg-outcome-color: var(--dsw-alias-state-business-primary, #4c8dff); }
.wg-detail { padding: 0 12px 8px; }
.wg-row-chev { align-self: center; }

/* ---------- empty / error ---------- */
.wg-empty {
  margin: 4px 12px 12px;
  padding: 14px 12px;
  border: 1px dashed var(--dsw-alias-border-l2, rgba(128,128,128,0.32));
  border-radius: 8px;
  text-align: center;
}
.wg-empty-title { font-size: 12px; font-weight: 550; color: var(--dsw-alias-label-secondary, inherit); }
.wg-empty-note { margin-top: 3px; font-size: 11px; color: var(--dsw-alias-label-secondary, inherit); }
.wg-msg { margin: 0; padding: 6px 12px 12px; font-size: 12px; color: var(--dsw-alias-label-secondary, inherit); }
/* Error copy stays label-primary (red-600 is 4.498:1 on white, below AA for 11-12px); the
   red left rule carries the error state, alongside role="alert" and the message itself. */
.wg-msg-bad {
  color: var(--dsw-alias-label-primary, inherit);
  border-left: 2px solid var(--dsw-alias-state-error-primary, #ec1313);
  padding-left: 10px;
}
.wg-remember-error {
  margin: 6px 0 0;
  padding-top: 0;
  padding-bottom: 0;
  font-size: 11px;
}
.wg-exporting { display: flex; align-items: center; gap: 8px; }
.wg-foot { padding: 0 12px 12px; font-size: 11px; color: var(--dsw-alias-label-secondary, inherit); }

/* Persistent live region: mounted before its text changes, so screen readers announce it. */
.wg-sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  padding: 0;
  margin: -1px;
  overflow: hidden;
  clip: rect(0 0 0 0);
  white-space: nowrap;
  border: 0;
}

/* ---------- diff ---------- */
.wg-diff {
  margin: 6px 0 0;
  border: 1px solid var(--dsw-alias-border-l1, rgba(128,128,128,0.22));
  border-radius: 8px;
  background: var(--dsw-alias-bg-layer-1, rgba(128,128,128,0.05));
  --wg-gutter: 3.4ch;
  overflow: auto;
  max-height: 340px;
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 12px;
  line-height: 1.5;
}
.wg-diff:focus-visible { outline: 2px solid var(--dsw-alias-state-business-primary, #4c8dff); outline-offset: 1px; }
.wg-file + .wg-file { border-top: 1px solid var(--dsw-alias-border-l1, rgba(128,128,128,0.22)); }
.wg-filehead {
  position: sticky;
  top: 0;
  z-index: 1;
  display: flex;
  align-items: center;
  gap: 6px;
  width: 100%;
  padding: 5px 8px;
  border: 0;
  border-bottom: 1px solid var(--dsw-alias-border-l1, rgba(128,128,128,0.16));
  background: var(--dsw-alias-bg-layer-2, rgba(128,128,128,0.10));
  font: inherit;
  color: var(--dsw-alias-label-secondary, inherit);
  text-align: left;
  cursor: pointer;
}
.wg-filehead:hover { color: var(--dsw-alias-label-primary, inherit); }
.wg-filepath {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 12px;
}
.wg-dir { color: var(--dsw-alias-label-secondary, inherit); }
.wg-name { color: var(--dsw-alias-label-primary, inherit); font-weight: 550; }
.wg-stat { display: flex; gap: 5px; flex: none; font-size: 11px; font-variant-numeric: tabular-nums; }
/* Diffstat numbers are 11px metadata: label-secondary passes AA on the file header
   (5.5:1+) and on both diff tints; the bright state tokens are not body-text colours. */
.wg-add { color: var(--dsw-alias-label-secondary, inherit); }
.wg-del { color: var(--dsw-alias-label-secondary, inherit); }
.wg-hunkhead {
  display: flex;
  align-items: center;
  gap: 6px;
  width: 100%;
  min-height: 24px;
  padding: 3px 8px;
  border: 0;
  background: transparent;
  font: inherit;
  font-size: 11px;
  color: var(--dsw-alias-label-secondary, inherit);
  text-align: left;
  cursor: pointer;
}
.wg-hunkhead:hover { background: var(--dsw-alias-interactive-bg-hover, rgba(128,128,128,0.08)); color: var(--dsw-alias-label-secondary, inherit); }
.wg-chev {
  flex: none;
  width: 12px;
  color: var(--dsw-alias-label-secondary, inherit);
  transition: transform 120ms ease;
}
.wg-chev.is-closed { transform: rotate(-90deg); }
.wg-lines { min-width: max-content; }
.wg-line {
  display: grid;
  grid-template-columns: var(--wg-gutter) var(--wg-gutter) 14px minmax(0, max-content);
  white-space: pre;
}
.wg-line-add { background: var(--dsw-alias-file-diff-added-bg, rgba(47,158,68,0.12)); }
.wg-line-del { background: var(--dsw-alias-file-diff-deleted-bg, rgba(224,49,49,0.12)); }
.wg-old, .wg-new {
  padding: 0 6px 0 4px;
  text-align: right;
  user-select: none;
  font-variant-numeric: tabular-nums;
  color: var(--dsw-alias-label-secondary, inherit);
}
.wg-line-add .wg-old, .wg-line-add .wg-new { background: var(--dsw-alias-file-diff-added-gutter, rgba(47,158,68,0.10)); }
.wg-line-del .wg-old, .wg-line-del .wg-new { background: var(--dsw-alias-file-diff-deleted-gutter, rgba(224,49,49,0.10)); }
.wg-sign { text-align: center; user-select: none; color: var(--dsw-alias-label-secondary, inherit); }
.wg-line-add .wg-sign { color: var(--dsw-alias-file-diff-added-marker, #01a241); }
.wg-line-del .wg-sign { color: var(--dsw-alias-file-diff-deleted-marker, #ba2723); }
.wg-text { padding-right: 14px; color: var(--dsw-alias-label-primary, inherit); }
/* Truncation consent notice: above the scroll frame so it is visible before deciding. */
.wg-diff-banner {
  display: flex;
  gap: 7px;
  margin: 6px 0 0;
  padding: 7px 9px;
  border: 1px solid var(--dsw-alias-state-warn-primary, #f59e0b);
  border-radius: 8px;
  background: var(--dsw-alias-state-warn-tertiary, rgba(184,134,11,0.12));
  color: var(--dsw-alias-label-primary, inherit);
  font-size: 12px;
  line-height: 1.45;
}
.wg-diff-banner-icon {
  flex: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 16px;
  height: 16px;
  border: 1px solid var(--dsw-alias-state-warn-primary, #f59e0b);
  border-radius: 50%;
  font-size: 11px;
  font-weight: 700;
  color: var(--dsw-alias-label-primary, inherit);
}
.wg-diff-banner-body { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.wg-diff-banner-title { font-size: 12px; font-weight: 600; color: var(--dsw-alias-label-primary, inherit); }
.wg-diff-banner-line { color: var(--dsw-alias-label-secondary, inherit); }
.wg-diff-banner-files {
  margin: 2px 0 0;
  padding-left: 16px;
  max-height: 96px;
  overflow: auto;
  list-style: disc;
}
.wg-diff-banner-file {
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 11px;
  color: var(--dsw-alias-label-secondary, inherit);
  overflow-wrap: anywhere;
}
.wg-plain { padding: 6px 8px; }
.wg-plain-line { white-space: pre; min-width: max-content; }

@media (prefers-reduced-motion: reduce) {
  .wg-icon, .wg-chev, .wg-check-input, .wg-star-link { transition: none; }
}

/* ---------- approval card: explicit remember opt-in ---------- */
.wg-remember {
  margin: 0 0 8px;
  padding: 6px 8px;
  border: 1px solid var(--dsw-alias-border-l2, rgba(128,128,128,0.32));
  border-radius: 8px;
  background: var(--dsw-alias-bg-layer-1, transparent);
}
.wg-remember-label {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  min-height: 24px;
  cursor: pointer;
}
.wg-remember-input { margin-top: 2px; }
.wg-remember-text { display: block; min-width: 0; }
.wg-remember-title {
  display: block;
  font-size: 12px;
  font-weight: 550;
  color: var(--dsw-alias-label-primary, inherit);
}
.wg-remember-hint {
  display: block;
  margin-top: 2px;
  font-size: 11px;
  line-height: 1.5;
  color: var(--dsw-alias-label-secondary, inherit);
}

/* ---------- settings ---------- */
.wg-form { display: flex; flex-direction: column; gap: 4px; max-width: 560px; font-size: 13px; }
.wg-field { padding: 7px 0; border-bottom: 1px solid var(--dsw-alias-border-l1, rgba(128,128,128,0.14)); }
.wg-field:last-of-type { border-bottom: 0; }
.wg-check { display: flex; gap: 8px; align-items: flex-start; cursor: pointer; }
.wg-check-input {
  appearance: none;
  -webkit-appearance: none;
  flex: none;
  width: 14px;
  height: 14px;
  margin: 3px 0 0;
  border: 1px solid var(--dsw-alias-border-l2, rgba(128,128,128,0.45));
  border-radius: 4px;
  background: transparent;
  cursor: pointer;
  transition: background-color 120ms ease, border-color 120ms ease;
}
.wg-check-input:checked {
  border-color: var(--dsw-alias-state-business-primary, #4c8dff);
  background-color: var(--dsw-alias-state-business-primary, #4c8dff);
  background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 12 12'%3E%3Cpath d='M2.6 6.3l2.3 2.3 4.5-4.6' fill='none' stroke='%23fff' stroke-width='1.8' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E");
  background-repeat: no-repeat;
  background-position: center;
  background-size: 11px 11px;
}
.wg-check-input:focus-visible { outline: 2px solid var(--dsw-alias-state-business-primary, #4c8dff); outline-offset: 1px; }
.wg-check-input:disabled { opacity: 0.5; cursor: default; }
.wg-field-title { display: block; font-weight: 550; }
.wg-field-hint { display: block; margin-top: 3px; line-height: 1.5; font-size: 11px; color: var(--dsw-alias-label-secondary, inherit); }
.wg-field-error {
  display: block;
  margin-top: 3px;
  padding-left: 6px;
  border-left: 2px solid var(--dsw-alias-state-error-primary, #ec1313);
  font-size: 11px;
  color: var(--dsw-alias-label-primary, inherit);
}
.wg-number-row { display: flex; align-items: center; gap: 8px; margin-top: 6px; }
.wg-input {
  width: 96px;
  padding: 3px 8px;
  border: 1px solid var(--dsw-alias-border-l2, rgba(128,128,128,0.36));
  border-radius: 6px;
  background: var(--dsw-alias-bg-layer-1, transparent);
  color: var(--dsw-alias-label-primary, inherit);
  font: inherit;
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}
.wg-input:focus-visible { outline: 2px solid var(--dsw-alias-state-business-primary, #4c8dff); outline-offset: 1px; }
.wg-input:disabled { opacity: 0.55; }
.wg-note { margin: 8px 0 0; font-size: 11px; color: var(--dsw-alias-label-secondary, inherit); }

/* ---------- star prompt ---------- */
/* A plain external link, independent of the form above it. It wraps on narrow sidebars
   (the container can be 320px wide or less) instead of scrolling horizontally, and it is
   never part of the save/error flow. Text stays label-primary so it clears AA; the
   business token only colours the hover border and the focus ring. */
.wg-star-section {
  max-width: 560px;
  margin-top: 16px;
  padding-top: 12px;
  border-top: 1px solid var(--dsw-alias-border-l1, rgba(128,128,128,0.16));
}
.wg-star-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 12px;
}
.wg-star-label {
  flex: 1 1 180px;
  min-width: 0;
  font-size: 12px;
  line-height: 1.5;
  color: var(--dsw-alias-label-primary, inherit);
  overflow-wrap: anywhere;
}
.wg-star-link {
  flex: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-height: 28px;
  padding: 0 12px;
  border: 1px solid var(--dsw-alias-border-l2, rgba(128,128,128,0.34));
  border-radius: 8px;
  background: transparent;
  color: var(--dsw-alias-label-primary, inherit);
  font: inherit;
  font-size: 12px;
  font-weight: 550;
  text-decoration: none;
  white-space: nowrap;
  transition: background 120ms ease, border-color 120ms ease;
}
.wg-star-link:hover {
  background: var(--dsw-alias-interactive-bg-hover, rgba(128,128,128,0.10));
  border-color: var(--dsw-alias-state-business-primary, #4c8dff);
}
.wg-star-link:focus-visible {
  outline: 2px solid var(--dsw-alias-state-business-primary, #4c8dff);
  outline-offset: 1px;
}
`

/**
 * Publish the sheet, once per page, and refresh it in place after a hot update.
 *
 * The old `<style>` element outlives a client bundle hot-swap, so an id-only guard would
 * keep the previous CSS in effect until a full page reload. When the tag exists but its
 * text is stale, it is rewritten; a call with the current sheet is a no-op, so a remount
 * or a second plugin instance cannot stack duplicate rules.
 */
export function injectStyles(): void {
  if (typeof document === 'undefined') return
  const existing = document.getElementById(STYLE_ID)
  if (existing !== null) {
    if (existing.textContent !== CSS) existing.textContent = CSS
    return
  }
  const style = document.createElement('style')
  style.id = STYLE_ID
  style.textContent = CSS
  document.head.appendChild(style)
}

/**
 * `+7 −2`, dropping a zero side.
 *
 * @param add - added line count.
 * @param del - removed line count.
 * @returns the text to render, or an empty string when nothing changed.
 */
export function diffStatText(add: number, del: number): string {
  return [add > 0 ? `+${String(add)}` : '', del > 0 ? `\u2212${String(del)}` : ''].filter((part) => part !== '').join(' ')
}

/**
 * The tone a decision is drawn in.
 *
 * @param outcome - audit outcome.
 * @returns the class suffix used by `.wg-out-*`.
 */
export function outcomeTone(outcome: string): 'ok' | 'bad' | 'warn' | 'info' | 'idle' {
  if (outcome === 'allowed-once') return 'ok'
  if (outcome === 'remembered') return 'ok'
  // Allowed only because nobody could be asked: visible, but not a clean success.
  if (outcome === 'allowed-degraded') return 'warn'
  if (outcome === 'rejected') return 'bad'
  if (outcome === 'cancelled') return 'warn'
  // `asked` is an in-progress state waiting on the user, not an ended neutral one.
  if (outcome === 'asked') return 'warn'
  return 'idle'
}

/**
 * Fill `{name}` placeholders in a locale template.
 *
 * The locale dictionaries are plain maps with no formatter, so the panel fills the counts
 * into the exported sentence here. An unknown placeholder stays verbatim instead of
 * rendering `undefined`.
 * @param template - locale string, for example `Exported {entries} entries.`
 * @param values - replacement values by placeholder name.
 * @returns the filled string.
 */
export function fill(template: string, values: Readonly<Record<string, string | number>>): string {
  return template.replace(/\{([A-Za-z][A-Za-z0-9]*)\}/gu, (match, name: string) => {
    const value = values[name]
    return value === undefined ? match : String(value)
  })
}

/**
 * Stable key for one audit row.
 *
 * A trailing entry starts as `asked` and then settles, which rewrites `at` to the decision
 * time. Keying the row by `at` would therefore remount it mid-interaction and drop keyboard
 * focus from the expanded row; the call id is the row's real identity. Rows without a call
 * id (older Hosts, calls the audit pair never reached) fall back to time plus position.
 * @param entry - audit entry being rendered.
 * @param index - position in the rendered list, used only by the fallback.
 * @returns a key that stays put when the outcome settles.
 */
export function entryKey(entry: { readonly at: number; readonly callId?: string }, index: number): string {
  return entry.callId === undefined || entry.callId === ''
    ? `at:${String(entry.at)}:${String(index)}`
    : `call:${entry.callId}`
}
