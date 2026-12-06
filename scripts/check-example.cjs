#!/usr/bin/env node
/**
 * Loads the example mini program in a stubbed host and exercises the main
 * flows. This catches integration mistakes without launching DevTools.
 */
const Module = require('node:module')
const path = require('node:path')
const vm = require('node:vm')

const root = path.resolve(__dirname, '..')
const npmDir = path.join(root, 'example/miniprogram/miniprogram_npm')
const libDir = path.join(npmDir, 'westate')
const libEntry = path.join(libDir, 'index.js')
const fs = require('node:fs')

if (!fs.existsSync(libEntry)) {
  console.error('Example dependencies missing. Run `pnpm example:prepare` first.')
  process.exit(1)
}

const libSource = fs.readFileSync(libEntry, 'utf8')
if (/require\(['"]alien-signals['"]\)/.test(libSource)) {
  console.error(
    'CJS bundle still requires alien-signals; WeChat npm build may not resolve it.',
  )
  process.exit(1)
}

function checkHostFallback() {
  const module = { exports: {} }
  const context = {
    console,
    module,
    exports: module.exports,
    setTimeout,
    clearTimeout,
  }
  context.globalThis = undefined
  vm.createContext(context)
  vm.runInContext(libSource, context)
  vm.runInContext(
    `
      const westate = module.exports
      const store = westate.defineStore(() => {
        const count = westate.signal(1)
        function setCount(value) {
          count.value = value
        }
        return { count, setCount }
      })
      store.setCount(2)
      __westateFallback = westate.snapshot(store.$state).count === 2
    `,
    context,
  )
  if (context.__westateFallback !== true) {
    throw new Error('CJS host fallback failed without globalThis')
  }
}

const originalResolve = Module._resolveFilename
Module._resolveFilename = function resolve(request, ...args) {
  if (request === 'westate') return libEntry
  if (request === 'alien-signals') {
    throw new Error('CJS bundle must not require alien-signals')
  }
  return originalResolve.call(this, request, ...args)
}

function setByPath(target, pathValue, value) {
  const parts = pathValue.replace(/\[(\d+)\]/g, '.$1').split('.')
  let cursor = target
  for (let i = 0; i < parts.length - 1; i++) {
    const key = parts[i]
    if (cursor[key] === undefined || cursor[key] === null) {
      cursor[key] = /^\d+$/.test(parts[i + 1]) ? [] : {}
    }
    cursor = cursor[key]
  }
  cursor[parts[parts.length - 1]] = value
}

let captured
globalThis.Page = (options) => {
  captured = options
  return options
}
globalThis.Component = (options) => {
  captured = options
  return options
}
globalThis.App = (options) => options
globalThis.wx = {
  getStorageSync: () => '',
  setStorageSync: () => {},
  removeStorageSync: () => {},
  showToast: () => {},
  getAccountInfoSync: () => ({ miniProgram: { envVersion: 'develop' } }),
}

// app.js does this in DevTools; loading it here also verifies that every
// import in the demo app resolves against the built entries.
requireFile('app.js')

function clone(value) {
  if (value === null || typeof value !== 'object') return value
  if (Array.isArray(value)) return value.map(clone)
  if (value instanceof Date) return new Date(value.getTime())
  const result = {}
  for (const key of Object.keys(value)) result[key] = clone(value[key])
  return result
}

function requireFile(file) {
  return require(path.join(root, 'example/miniprogram', file))
}

function load(file) {
  captured = undefined
  requireFile(file)
  if (captured === undefined) throw new Error(`No Page/Component captured for ${file}`)
  return captured
}

function instantiate(options) {
  const instance = {
    data: clone(options.data || {}),
    calls: [],
    setData(payload) {
      this.calls.push(clone(payload))
      for (const key of Object.keys(payload)) {
        setByPath(this.data, key, clone(payload[key]))
      }
    },
  }
  for (const key of Object.keys(options)) {
    if (key === 'data' || key === 'methods' || key === 'lifetimes') continue
    if (typeof options[key] === 'function') instance[key] = options[key]
  }
  if (options.methods) Object.assign(instance, options.methods)
  return instance
}

function assert(condition, message) {
  if (!condition) throw new Error(`Assertion failed: ${message}`)
}

function flushUpdates() {
  return new Promise((resolve) => setTimeout(resolve, 0))
}

async function main() {
  checkHostFallback()

  // Stores load cleanly.
  const { counterStore } = requireFile('stores/counter.js')
  requireFile('stores/todos.js')
  requireFile('stores/user.js')

  // Counter page.
  const counterOptions = load('pages/counter/index.js')
  assert(counterOptions.data.count === 0, 'counter initial data')
  assert(
    typeof counterOptions.onIncrement === 'function',
    'counter page method exists',
  )
  assert(
    typeof counterOptions.increment === 'function',
    'counter action referenced',
  )
  const counter = instantiate(counterOptions)
  counterOptions.onLoad.call(counter)
  counter.onIncrement()
  counter.onIncrementFive()
  await flushUpdates()
  assert(counter.data.count === 6, `counter count is ${counter.data.count}`)
  assert(counter.data.double === 12, `counter double is ${counter.data.double}`)
  counterOptions.onUnload.call(counter)

  // Todos page.
  const todoOptions = load('pages/todos/index.js')
  assert(todoOptions.data.todos.length === 3, 'todo initial data')
  const todos = instantiate(todoOptions)
  todoOptions.onLoad.call(todos)
  todos.setData({ draft: '集成测试' })
  todos.onAdd()
  await flushUpdates()
  assert(
    todos.data.todos.length === 4,
    `todo length is ${todos.data.todos.length}`,
  )
  const added = todos.data.todos.find((item) => item.title === '集成测试')
  assert(added !== undefined, 'added todo present')
  todos.onToggle({ currentTarget: { dataset: { id: added.id } } })
  await flushUpdates()
  assert(
    todos.data.todos.find((item) => item.id === added.id).done === true,
    'todo toggled',
  )
  todos.onFilter({ currentTarget: { dataset: { filter: 'done' } } })
  await flushUpdates()
  assert(todos.data.todos.every((item) => item.done), 'done filter applied')
  todoOptions.onUnload.call(todos)

  // Profile page + shared component.
  const profileOptions = load('pages/profile/index.js')
  assert(profileOptions.data.name === 'Ada Lovelace', 'profile initial data')
  const profile = instantiate(profileOptions)
  profileOptions.onLoad.call(profile)
  profile.onFollow()
  await flushUpdates()
  assert(
    profile.data.followers === 129,
    `profile followers ${profile.data.followers}`,
  )

  const cardOptions = load('components/user-card/index.js')
  const card = instantiate(cardOptions)
  cardOptions.lifetimes.attached.call(card)
  assert(card.data.name === 'Ada Lovelace', 'component shares store')
  card.onFollow()
  await flushUpdates()
  assert(card.data.followers === 130, `component followers ${card.data.followers}`)
  assert(profile.data.followers === 130, 'page observes component mutation')
  cardOptions.lifetimes.detached.call(card)
  profileOptions.onUnload.call(profile)

  // persistStore must observe the same store runtime as the rest of the bundle.
  const { persistStore } = require(path.join(libDir, 'index.js'))
  const storageData = new Map()
  const persistHandle = await persistStore(counterStore, {
    key: 'check',
    storage: {
      get: (key) => storageData.get(key) ?? null,
      set: (key, value) => storageData.set(key, value),
      remove: (key) => storageData.delete(key),
    },
    selector: (state) => state.count,
    apply: (state, saved) => {
      if (typeof saved === 'number') state.count = saved
    },
    debounce: 0,
  })
  counterStore.reset()
  counterStore.increment(30)
  await persistHandle.flush()
  assert(
    JSON.parse(storageData.get('check')).d === 30,
    `persist saved ${storageData.get('check')}`,
  )
  await persistHandle.stop()

  console.log('Example integration check passed.')
}

main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
