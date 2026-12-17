/**
 * Minimal typings for the test-only `react-dom/server` import.
 *
 * `@types/react-dom` is not a dependency of this package: the browser half is built as a
 * bundle and smoke-tested through it, and the unit tests only need `renderToStaticMarkup`
 * to assert the tab's rendered alert markup. Declaring exactly the used surface keeps the
 * host-only dependency set untouched.
 */
declare module 'react-dom/server' {
  import type { ReactElement } from 'react'

  /** Render one element to static HTML (no effects run). */
  export function renderToStaticMarkup(element: ReactElement): string
}
