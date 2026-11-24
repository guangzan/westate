#!/usr/bin/env node
/**
 * Loads the example mini program in a stubbed host and exercises the main
 * flows. This catches integration mistakes without launching DevTools.
 */
const Module = require('node:module')
const path = require('node:path')

const root = path.resolve(__dirname, '..')
const npmDir = path.join(root, 'example/miniprogram/miniprogram_npm')
const libDir = path.join(npmDir, 'westate')
const alienDir = path.join(npmDir, 'alien-signals')

if (
  !require('node:fs').existsSync(path.join(libDir, 'index.js')) ||
  !require('node:fs').existsSync(path.join(alienDir, 'index.js'))
) {
  console.error('Example dependencies missing. Run `pnpm example:prepare` first.')
  process.exit(1)
}

const originalResolve = Module._resolveFilename
Module._resolveFilename = function resolve(request, ...args) {
  if (request === 'westate') return path.join(libDir, 'index.js')
  if (request === 'westate/advanced') return path.join(libDir, 'advanced.js')
  if (request === 'westate/persist') return path.join(libDir, 'persist.js')
  if (request === 'alien-signals') return path.join(alienDir, 'index.js')
  return originalResolve.call(this, request, ...args)
}

const { flushTaskQueue } = require(path.join(libDir, 'advanced.js'))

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

// Stores load cleanly.
const { counterStore } = requireFile('stores/counter.js')
requireFile('stores/todos.js')
requireFile('stores/user.js')

// Counter page.
const counterOptions = load('pages/counter/index.js')
assert(counterOptions.data.count === 0, 'counter initial data')
assert(typeof counterOptions.onIncrement === 'function', 'counter action injected')
const counter = instantiate(counterOptions)
counterOptions.onLoad.call(counter)
counter.onIncrement()
counter.onIncrementFive()
flushTaskQueue()
assert(counter.data.count === 6, `counter count is ${counter.data.count}`)
assert(counter.data.double === 12, `counter double is ${counter.data.double}`)
assert(counter.$store !== undefined, 'page exposes $store')
counterOptions.onUnload.call(counter)

// Todos page.
const todoOptions = load('pages/todos/index.js')
assert(todoOptions.data.todos.length === 3, 'todo initial data')
const todos = instantiate(todoOptions)
todoOptions.onLoad.call(todos)
todos.setData({ draft: '集成测试' })
todos.onAdd()
flushTaskQueue()
assert(todos.data.todos.length === 4, `todo length is ${todos.data.todos.length}`)
const added = todos.data.todos.find((item) => item.title === '集成测试')
assert(added !== undefined, 'added todo present')
todos.onToggle({ currentTarget: { dataset: { id: added.id } } })
flushTaskQueue()
assert(
  todos.data.todos.find((item) => item.id === added.id).done === true,
  'todo toggled',
)
todos.onFilter({ currentTarget: { dataset: { filter: 'done' } } })
flushTaskQueue()
assert(todos.data.todos.every((item) => item.done), 'done filter applied')
todoOptions.onUnload.call(todos)

// Profile page + shared component.
const profileOptions = load('pages/profile/index.js')
assert(profileOptions.data.name === 'Ada Lovelace', 'profile initial data')
const profile = instantiate(profileOptions)
profileOptions.onLoad.call(profile)
profile.onFollow()
flushTaskQueue()
assert(profile.data.followers === 129, `profile followers ${profile.data.followers}`)

const cardOptions = load('components/user-card/index.js')
const card = instantiate(cardOptions)
cardOptions.lifetimes.attached.call(card)
assert(card.data.name === 'Ada Lovelace', 'component shares store')
card.onFollow()
flushTaskQueue()
assert(card.data.followers === 130, `component followers ${card.data.followers}`)
assert(
  profile.data.followers === 130,
  'page observes component mutation',
)
cardOptions.lifetimes.detached.call(card)
profileOptions.onUnload.call(profile)

// The advanced entry must share one alien-signals instance with the main
// entry, otherwise batch() would not coalesce store writes.
const { batch } = require(path.join(libDir, 'advanced.js'))
let notifications = 0
const stop = counterStore.$subscribe(() => {
  notifications += 1
})
batch(() => {
  counterStore.count = 10
  counterStore.count = 20
})
stop()
assert(
  notifications === 1,
  `cross-entry batch produced ${notifications} notifications`,
)

// persistStore lives in its own bundle but must observe the main entry's store.
const { persistStore } = require(path.join(libDir, 'persist.js'))
const storageData = new Map()
const persistHandle = persistStore(counterStore, {
  key: 'check',
  storage: {
    get: (key) => storageData.get(key) ?? null,
    set: (key, value) => storageData.set(key, value),
    remove: (key) => storageData.delete(key),
  },
  selector: (store) => store.count,
  debounce: 0,
})
counterStore.count = 30
assert(
  JSON.parse(storageData.get('check')).d === 30,
  `cross-entry persist saved ${storageData.get('check')}`,
)
persistHandle.stop()

console.log('Example integration check passed.')
