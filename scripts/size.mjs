import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { gzipSync, brotliCompressSync, constants } from 'node:zlib'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const files = [
  { name: 'dist/index.mjs', limit: 15 * 1024 },
  { name: 'dist/advanced.mjs', limit: 12 * 1024 },
  { name: 'dist/persist.mjs', limit: 6 * 1024 },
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

if (failed) process.exit(1)
