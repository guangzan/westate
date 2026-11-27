import { readFile, readdir } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const srcDir = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../src',
)

const BACKEND_IMPORT = /(?:from\s*['"]alien-signals['"]|require\(['"]alien-signals['"]\))/

describe('reactive core seam', () => {
  it('only lets the adapter module import the backend', async () => {
    const entries = await readdir(srcDir)
    const offenders: string[] = []

    for (const entry of entries) {
      if (!entry.endsWith('.ts') || entry === 'alien-core.ts') continue
      const source = await readFile(path.join(srcDir, entry), 'utf8')
      if (BACKEND_IMPORT.test(source)) offenders.push(entry)
    }

    expect(offenders).toEqual([])
  })
})