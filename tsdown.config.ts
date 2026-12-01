/**
 * tsdown build: a single plain-node ESM artifact (`lib/index.js`).
 *
 * This plugin is host-only: it installs a `tools/pre-execute` waterfall listener and has no
 * browser bundle. Platform packages stay external — the DSH runtime resolves them from the
 * install tree, and bundling them would duplicate the Cordis/Typert identities.
 */
import type { UserConfig } from 'tsdown'

/** Must match `package.json` `name` and `src/shared.ts` `PACKAGE_NAME`. */
const ID = '@jiyr0119/dsh-write-gate'

const config: UserConfig = {
  name: ID,
  entry: ['src/index.ts'],
  outDir: 'lib',
  format: ['esm'],
  platform: 'node',
  target: 'es2022',
  fixedExtension: false,
  dts: false,
  deps: {
    neverBundle: ['@deepseek-ai/cordis', '@deepseek-ai/schemastery'],
  },
  // Declaration files come from `tsc -p tsconfig.build.json`; never clean `lib` here.
  clean: false,
}

export default config
