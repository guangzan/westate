import { access, cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const dist = path.join(root, 'dist')
const npmDir = path.join(root, 'example', 'miniprogram', 'miniprogram_npm')
const target = path.join(npmDir, 'westate')
const alienTarget = path.join(npmDir, 'alien-signals')

try {
  await access(path.join(dist, 'index.cjs'))
  await access(path.join(dist, 'advanced.cjs'))
  await access(path.join(dist, 'persist.cjs'))
} catch {
  console.error('dist/ is missing. Run `pnpm build` first.')
  process.exit(1)
}

await rm(target, { recursive: true, force: true })
await rm(alienTarget, { recursive: true, force: true })
await mkdir(path.join(target, 'persist'), { recursive: true })
await mkdir(alienTarget, { recursive: true })

await cp(path.join(dist, 'index.cjs'), path.join(target, 'index.js'))
await cp(path.join(dist, 'advanced.cjs'), path.join(target, 'advanced.js'))
await cp(path.join(dist, 'persist.cjs'), path.join(target, 'persist.js'))
await writeFile(
  path.join(target, 'persist', 'index.js'),
  "module.exports = require('../persist.js')\n",
)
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

// alien-signals stays external so index/advanced/persist share one runtime.
// WeChat's npm build would copy the dependency itself; vendoring it here keeps
// the example runnable without running a separate npm build.
const alienEntry = require.resolve('alien-signals')
const alienRoot = path.resolve(path.dirname(alienEntry), '..')
const alienPkg = JSON.parse(
  await readFile(path.join(alienRoot, 'package.json'), 'utf8'),
)
const alienCode = await readFile(alienEntry, 'utf8')
await writeFile(
  path.join(alienTarget, 'index.js'),
  alienCode.replaceAll('./system.cjs', './system.js'),
)
await cp(
  path.join(alienRoot, 'cjs', 'system.cjs'),
  path.join(alienTarget, 'system.js'),
)
await writeFile(
  path.join(alienTarget, 'package.json'),
  `${JSON.stringify(
    {
      name: alienPkg.name,
      version: alienPkg.version,
      license: alienPkg.license,
      main: 'index.js',
    },
    null,
    2,
  )}\n`,
)

console.log(`Prepared ${path.relative(root, target)} and ${path.relative(root, alienTarget)}`)
console.log('Open the example/ directory with WeChat DevTools.')
