/**
 * WeChat's "构建 npm" reads `main`, appends `.js` when the entry does not
 * already end in `.js`, and never reads `exports`. A `main` of
 * `./dist/index.cjs` therefore makes it look for `dist/index.cjs.js` and drop
 * the package. Ship that exact filename next to the normal Node entry, which
 * keeps `main` valid CJS for Node and legacy bundlers.
 */
import { copyFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

await copyFile(
  path.join(root, 'dist/index.cjs'),
  path.join(root, 'dist/index.cjs.js'),
)
