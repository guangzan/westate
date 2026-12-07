import { defineConfig, type Options } from 'tsup'

// Both entries are self-contained and minified. WeChat's npm build does not
// consistently resolve an `exports`-only dependency, so alien-signals is
// inlined; minifying keeps the shipped `miniprogram_npm` copy small.
const shared = {
  entry: { index: 'src/index.ts' },
  sourcemap: true,
  clean: false,
  splitting: false,
  treeshake: true,
  // terser gets ~5% more gzip than esbuild on this bundle.
  minify: 'terser',
  target: 'es2018',
  platform: 'neutral',
  noExternal: ['alien-signals'],
} satisfies Options

export default defineConfig([
  {
    ...shared,
    format: ['esm'],
    dts: true,
    outExtension: () => ({ js: '.mjs' }),
  },
  {
    ...shared,
    format: ['cjs'],
    dts: false,
    outExtension: () => ({ js: '.cjs' }),
  },
])
