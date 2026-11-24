import { defineConfig } from 'tsup'

export default defineConfig({
  entry: {
    index: 'src/index.ts',
    advanced: 'src/advanced.ts',
    persist: 'src/persist.ts',
  },
  format: ['esm', 'cjs'],
  dts: true,
  sourcemap: true,
  clean: true,
  splitting: false,
  treeshake: true,
  target: 'es2018',
  platform: 'neutral',
  // Keep alien-signals external so every entry (index/advanced/persist)
  // shares one signal runtime. Bundling it into each entry would give each
  // entry its own batch/effect state, breaking cross-entry `batch()`.
  external: ['alien-signals'],
  outExtension({ format }) {
    return { js: format === 'cjs' ? '.cjs' : '.mjs' }
  },
})
