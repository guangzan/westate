import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { gzipSync, brotliCompressSync, constants } from 'node:zlib'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
// The shared alien-signals runtime and `-0` encoding add a few hundred gzip
// bytes; keep a small but realistic ceiling so regressions still fail CI.
const files = [{ name: 'dist/index.mjs', limit: 15 * 1024 }]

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

const cjs = await readFile(path.join(root, 'dist/index.cjs'), 'utf8')
if (/require\(['"]alien-signals['"]\)/.test(cjs)) {
  failed = true
  console.error(
    'dist/index.cjs still requires alien-signals; CJS must be self-contained for WeChat npm builds.',
  )
}

if (failed) process.exit(1)
