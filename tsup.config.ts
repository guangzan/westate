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
    // Node/ESM consumers can share one alien-signals runtime.
    external: ['alien-signals'],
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
    // WeChat's npm build does not consistently resolve the dependency's
    // `exports`-only package, so the CJS entry is self-contained.
    noExternal: ['alien-signals'],
    outExtension: () => ({ js: '.cjs' }),
  },
])
