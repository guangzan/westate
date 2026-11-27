import { access, cp, mkdir, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const dist = path.join(root, 'dist')
const npmDir = path.join(root, 'example', 'miniprogram', 'miniprogram_npm')
const target = path.join(npmDir, 'westate')
const alienTarget = path.join(npmDir, 'alien-signals')

try {
  await access(path.join(dist, 'index.cjs'))
} catch {
  console.error('dist/ is missing. Run `pnpm build` first.')
  process.exit(1)
}

await rm(target, { recursive: true, force: true })
await rm(alienTarget, { recursive: true, force: true })
await mkdir(target, { recursive: true })

await cp(path.join(dist, 'index.cjs'), path.join(target, 'index.js'))
await writeFile(
  path.join(target, 'package.json'),
  `${JSON.stringify(
    {
      name: 'westate',
      version: '0.1.0',
      main: 'index.js',
    },
    null,
    2,
  )}\n`,
)

// The CJS entry is self-contained, so the example needs no alien-signals
// directory. This mirrors what WeChat's npm build sees for the published
// CommonJS package.
console.log(`Prepared ${path.relative(root, target)}`)
console.log('Open the example/ directory with WeChat DevTools.')
