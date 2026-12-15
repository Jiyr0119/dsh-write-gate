/**
 * Browser globals for the screenshot harness.
 *
 * React 19 ships no UMD build, so the harness cannot `<script src="…/react.production.min.js">`
 * any more. This entry is bundled by `tsdown` into `tools/screenshot/.cache/vendor.js` (IIFE)
 * and publishes exactly the two globals `harness.js` expects — `React` and `ReactDOM.createRoot`
 * — taken from the installed React 19, so the screenshots render with the same runtime the
 * DSH client gives a plugin.
 *
 * Dev-only: never published (`files` in package.json), never part of `lib/`.
 */
import * as React from 'react'
import { createRoot, hydrateRoot } from 'react-dom/client'

declare global {
  interface Window {
    React: typeof React
    ReactDOM: { createRoot: typeof createRoot; hydrateRoot: typeof hydrateRoot }
  }
}

window.React = React
window.ReactDOM = { createRoot, hydrateRoot }
