import { resolve } from 'node:path'
import { defineConfig } from 'vitest/config'

// Unit tests for main-process code that has no Electron dependency (database,
// repositories, migrations). The app itself is tested by test/*.mjs.
export default defineConfig({
  resolve: { alias: { '@shared': resolve('src/shared') } },
  test: { include: ['test/unit/**/*.test.ts'], environment: 'node' },
})
