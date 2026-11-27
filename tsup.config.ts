import { defineConfig } from 'tsup'

export default defineConfig([
  {
    entry: { index: 'src/index.ts' },
    format: ['esm'],
    dts: true,
    sourcemap: true,
    clean: false,
    splitting: false,
    treeshake: true,
    target: 'es2018',
    platform: 'neutral',
    // Both entries are self-contained. WeChat's npm build does not
    // consistently resolve the dependency's `exports`-only package, and
    // inlining keeps ESM and CJS behaviorally identical.
    noExternal: ['alien-signals'],
    outExtension: () => ({ js: '.mjs' }),
  },
  {
    entry: { index: 'src/index.ts' },
    format: ['cjs'],
    dts: false,
    sourcemap: true,
    clean: false,
    splitting: false,
    treeshake: true,
    target: 'es2018',
    platform: 'neutral',
    // Keep the CJS entry self-contained even if the ESM settings change:
    // WeChat's npm build may not resolve an `exports`-only dependency.
    noExternal: ['alien-signals'],
    outExtension: () => ({ js: '.cjs' }),
  },
])
