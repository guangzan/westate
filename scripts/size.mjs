import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { gzipSync, brotliCompressSync, constants } from 'node:zlib'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
// Both entries inline the alien-signals runtime and are minified. WeChat's
// "构建 npm" copies `dist/index.cjs` into `miniprogram_npm` verbatim, so the
// CJS entry is the size users actually ship. Keep a realistic ceiling on both
// so a regression (such as dropping `minify`) fails CI.
const files = [
  { name: 'dist/index.mjs', limit: 13 * 1024 },
  { name: 'dist/index.cjs', limit: 13 * 1024 },
]

let failed = false

for (const file of files) {
  const buffer = await readFile(path.join(root, file.name))
  const gzip = gzipSync(buffer, { level: 9 }).length
  const brotli = brotliCompressSync(buffer, {
    params: { [constants.BROTLI_PARAM_QUALITY]: 11 },
  }).length
  const pass = gzip <= file.limit
  if (!pass) failed = true
  console.log(
    `${file.name.padEnd(20)} raw ${(buffer.length / 1024).toFixed(1)} KiB  gzip ${(gzip / 1024).toFixed(1)} KiB  brotli ${(brotli / 1024).toFixed(1)} KiB  limit ${(file.limit / 1024).toFixed(0)} KiB  ${pass ? '✓' : '✗'}`,
  )
}

const IMPORT_RE = /(?:from\s*['"]alien-signals['"]|require\(['"]alien-signals['"]\))/

for (const name of ['dist/index.mjs', 'dist/index.cjs']) {
  const source = await readFile(path.join(root, name), 'utf8')
  if (IMPORT_RE.test(source)) {
    failed = true
    console.error(
      `${name} still imports alien-signals; both entries must be self-contained.`,
    )
  }
}

if (failed) process.exit(1)
