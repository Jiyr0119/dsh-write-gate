/**
 * tsdown build: Host half (`lib/index.js`, plain-node ESM) + browser client bundle
 * (`lib/client.js`, a CommonJS closure handed to `window.__ModuleLoader__`).
 *
 * Two rules this file enforces:
 *
 * 1. The bundle id MUST equal the npm package name (with scope); a mismatch mounts nothing.
 * 2. Platform modules stay external. Bundling `react` or `@deepseek-ai/cordis` would
 *    duplicate the runtime and break the host's single-instance guarantees.
 *
 * The client half imports only relative modules and `react`, so there is nothing to
 * inline aliasing for; the browser bundle is our code plus the externals above.
 */
import ts from 'typescript'
import type { UserConfig } from 'tsdown'

/** Must match `package.json` `name` and `src/shared.ts` `PACKAGE_NAME`. */
const ID = '@jiyr0119/dsh-write-gate'

/** Loader module-table seed: everything the client may `import` at runtime. */
const CLIENT_EXTERNALS: readonly string[] = [
  'react',
  'react/jsx-runtime',
  'react-dom',
  'react-dom/client',
  '@deepseek-ai/cordis',
]

/**
 * Lower standard TypeScript decorators before bundling.
 *
 * DSH's `@Remote` is a standard decorator; rolldown/oxc and esbuild do not downlevel
 * decorator syntax, and the Host half must run as plain-node ESM.
 */
const TYPESCRIPT_MODULE = /^[^?]*\.[cm]?tsx?(?:\?|$)/
const DECORATOR_SYNTAX = /^\s*@[A-Za-z_$][\w$]*/mu
const standardDecorators = {
  name: 'dsh-standard-decorators',
  transform: {
    filter: { id: TYPESCRIPT_MODULE },
    handler(code: string, id: string) {
      if (!TYPESCRIPT_MODULE.test(id) || !DECORATOR_SYNTAX.test(code)) return
      const file = id.replace(/\?.*$/su, '')
      const result = ts.transpileModule(code, {
        fileName: file,
        compilerOptions: {
          target: ts.ScriptTarget.ES2024,
          module: ts.ModuleKind.ESNext,
          ...(file.endsWith('x') ? { jsx: ts.JsxEmit.ReactJSX } : {}),
          sourceMap: true,
        },
      })
      return {
        code: result.outputText.replace(/\n?\/\/# sourceMappingURL=.*$/mu, '\n'),
        map: result.sourceMapText,
      }
    },
  },
}

const nodeLib: UserConfig = {
  name: ID,
  entry: ['src/index.ts'],
  outDir: 'lib',
  format: ['esm'],
  platform: 'node',
  target: 'es2022',
  fixedExtension: false,
  dts: false,
  // Platform packages are resolved by the DSH runtime from the install tree, not by this
  // package. Bundling them would duplicate protocol objects (especially Typert identity).
  deps: {
    neverBundle: ['@deepseek-ai/cordis', '@deepseek-ai/dsh-typert-protocol', '@deepseek-ai/schemastery'],
  },
  plugins: [standardDecorators],
  // Declaration files come from `tsc -p tsconfig.build.json`; never clean `lib` here.
  clean: false,
}

const client: UserConfig = {
  name: `${ID}/client`,
  entry: { client: 'src/client/index.tsx' },
  outDir: 'lib',
  format: 'cjs',
  platform: 'browser',
  dts: false,
  sourcemap: false,
  clean: false,
  deps: { neverBundle: [...CLIENT_EXTERNALS] },
  define: {
    'process.env.NODE_ENV': JSON.stringify(process.env.NODE_ENV ?? 'production'),
  },
  outputOptions: {
    entryFileNames: 'client.js',
    banner: `window.__ModuleLoader__.load({ id: ${JSON.stringify(ID)}, factory: (require) => {`,
    footer: 'return module.exports; } });',
    intro: 'var module = { exports: {} }; var exports = module.exports;',
  },
}

/**
 * Screenshot harness globals (dev-only, never published).
 *
 * React 19 has no UMD build, so the harness gets `window.React` / `window.ReactDOM` from
 * the installed React 19 through this IIFE instead of a `<script src="…/umd/…">` tag.
 */
const vendor: UserConfig = {
  name: 'screenshot-vendor',
  entry: { vendor: 'tools/screenshot/vendor.ts' },
  outDir: 'tools/screenshot/.cache',
  format: ['iife'],
  platform: 'browser',
  target: 'es2022',
  dts: false,
  sourcemap: false,
  clean: false,
  // `react` is also a peer dependency, which tsdown would externalize; the harness needs
  // the real code, so force these into the bundle.
  noExternal: ['react', 'react-dom', 'scheduler'],
  outputOptions: {
    entryFileNames: 'vendor.js',
    name: 'ScreenshotVendor',
  },
}

export default [nodeLib, client, vendor]
