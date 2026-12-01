import { defineConfig } from 'vitest/config'

/** Host-only plugin: one node project, no DOM. */
export default defineConfig({
  test: {
    environment: 'node',
    include: ['test/**/*.test.ts'],
  },
})
