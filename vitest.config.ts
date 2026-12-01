import { defineConfig } from 'vitest/config'
import ts from 'typescript'

/**
 * Downlevel standard TypeScript decorators before esbuild sees them.
 *
 * Vitest transforms TS with esbuild, which does not understand `@Remote`. Without this
 * pre-transform, importing `src/host/remote.ts` (or `src/index.ts`) is a syntax error.
 * Same transformation as `tsdown.config.ts`.
 */
const standardDecorators = {
  name: 'dsh-standard-decorators',
  enforce: 'pre' as const,
  transform(code: string, id: string) {
    if (!id.endsWith('.ts') || !/^\s*@[A-Za-z_$][\w$]*/mu.test(code)) return undefined
    const result = ts.transpileModule(code, {
      fileName: id,
      compilerOptions: { target: ts.ScriptTarget.ES2024, module: ts.ModuleKind.ESNext, sourceMap: true },
    })
    return { code: result.outputText.replace(/\n?\/\/# sourceMappingURL=.*$/mu, '\n'), map: result.sourceMapText }
  },
}

/** Host-only plugin: one node project, no DOM (the client bundle is smoke-tested separately). */
export default defineConfig({
  plugins: [standardDecorators],
  test: {
    environment: 'node',
    include: ['test/**/*.test.ts'],
  },
})
