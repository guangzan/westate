import { deepEqual, isPlainObject } from './equal'
import { reportError, warn } from './env'
import { getStoreMeta } from './meta'
import { effect, type EffectStop } from './reactivity'
import { snapshot } from './reactive'
import { queueTask } from './scheduler'

export interface SetDataInstance {
  data?: Record<string, any>
  setData(payload: Record<string, any>, callback?: () => void): void
  [key: string]: any
}

export type SourceMap = Record<string, () => unknown>

export interface BindOptions {
  /**
   * `microtask` (default) coalesces all writes in the current tick into one
   * setData call. `sync` flushes on every signal write.
   */
  scheduler?: 'microtask' | 'sync'
  /** Upper bound for a single setData payload, in bytes. Default 512 KiB. */
  maxPayloadBytes?: number
  onError?: (error: unknown, key?: string) => void
}

export interface DataBinding {
  readonly keys: readonly string[]
  readonly disposed: boolean
  /** Flushes pending changes immediately. */
  flush(): void
  /** Forces a full value refresh for every key. */
  refresh(): void
  dispose(): void
}

/** Key under which `defineConfig()` stores its binding on the page/component. */
export const BINDING_KEY: unique symbol = Symbol.for('westate.binding')

/** Returns the binding created by `defineConfig()`, if any. */
export function getBinding(
  instance: object,
): DataBinding | undefined {
  return (instance as { [BINDING_KEY]?: DataBinding })[BINDING_KEY]
}

const UNKNOWN = Symbol('westate.unknown')
const DEFAULT_MAX_PAYLOAD_BYTES = 512 * 1024

/**
 * Members provided by the mini-program runtime or by this library. Exposing an
 * action under one of these names would hijack a lifecycle hook or overwrite a
 * framework option, so registration fails instead.
 */
const RESERVED_ACTION_NAMES = new Set<string>([
  '$store',
  '$state',
  '$patch',
  '$reset',
  '$subscribe',
  '$dispose',
  '$disposed',
  'data',
  'properties',
  'methods',
  'behaviors',
  'observers',
  'lifetimes',
  'pageLifetimes',
  'relations',
  'externalClasses',
  'options',
  'definitionFilter',
  'onLoad',
  'onShow',
  'onReady',
  'onHide',
  'onUnload',
  'onPullDownRefresh',
  'onReachBottom',
  'onShareAppMessage',
  'onShareTimeline',
  'onAddToFavorites',
  'onPageScroll',
  'onResize',
  'onTabItemTap',
  'onSaveExitState',
  'onRouteDone',
  'onThemeChange',
  'onUnhandledRejection',
  'attached',
  'detached',
  'created',
  'moved',
  'error',
])

export function isUnsafeKey(key: string): boolean {
  return (
    key === '' ||
    key === '__proto__' ||
    key === 'constructor' ||
    key === 'prototype' ||
    /[.[\]]/.test(key)
  )
}

export function assertDataKey(key: string): void {
  if (isUnsafeKey(key)) {
    throw new TypeError(
      `[westate] Invalid data key "${key}". Data keys are top-level WXML fields and cannot contain ".", "[" or "]".`,
    )
  }
}

export function autoStateSources<S extends object>(store: S): SourceMap {
  const sources: SourceMap = Object.create(null)
  const meta = getStoreMeta(store)
  const keys: string[] = []

  if (meta) {
    const state = (store as { $state?: object }).$state
    if (state !== undefined && state !== null && typeof state === 'object') {
      keys.push(...Object.keys(state))
    }
    keys.push(...meta.getterKeys)
  } else {
    const record = store as Record<string, unknown>
    for (const key of Object.keys(store)) {
      if (key.startsWith('$')) continue
      if (typeof record[key] === 'function') continue
      keys.push(key)
    }
  }

  for (const key of new Set(keys)) {
    if (isUnsafeKey(key)) {
      warn(
        `Skipping state key "${key}": data keys are top-level WXML fields and cannot contain ".", "[" or "]".`,
      )
      continue
    }
    sources[key] = () => (store as Record<string, unknown>)[key]
  }

  return sources
}

export type ActionEntry = readonly [
  name: string,
  action: (...args: any[]) => any,
]

/**
 * Exposes actions on a page options object or a component `methods` map.
 * Every collision or reserved name is an error: action exposure is explicit
 * for view stores and automatic mode must fail loudly rather than skip.
 */
export function attachActions(
  target: Record<string, any>,
  actions: readonly ActionEntry[],
): void {
  for (const [name, action] of actions) {
    if (isUnsafeKey(name)) {
      throw new TypeError(
        `[westate] Cannot expose action "${name}": the name is not a valid method name.`,
      )
    }
    if (RESERVED_ACTION_NAMES.has(name)) {
      throw new Error(
        `[westate] Cannot expose action "${name}": the name is reserved by the mini-program runtime or this library.`,
      )
    }
    if (typeof action !== 'function') {
      throw new TypeError(
        `[westate] Action "${name}" is not a function.`,
      )
    }
    if (Object.prototype.hasOwnProperty.call(target, name)) {
      throw new Error(
        `[westate] Cannot expose action "${name}": the page/component already defines it.`,
      )
    }
    target[name] = action
  }
}

/** Computes the initial page/component data for a mapping. */
export function resolveInitialData(
  sources: SourceMap,
  onError?: (error: unknown, key?: string) => void,
): Record<string, unknown> {
  const data: Record<string, unknown> = {}
  for (const key of Object.keys(sources)) {
    try {
      data[key] = snapshot(sources[key]!())
    } catch (error) {
      if (onError) onError(error, key)
      else reportError(error, `initial data for "${key}"`)
      data[key] = undefined
    }
  }
  return data
}

function utf8Length(text: string): number {
  let bytes = 0
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i)
    if (code < 0x80) bytes += 1
    else if (code < 0x800) bytes += 2
    else if (code >= 0xd800 && code <= 0xdbff) {
      bytes += 4
      i++
    } else bytes += 3
  }
  return bytes
}

function valueBytes(value: unknown): number {
  try {
    const json = JSON.stringify(value)
    return json === undefined ? 0 : utf8Length(json)
  } catch {
    // Fall back to a conservative estimate for values JSON cannot encode.
    return 1024
  }
}

function splitPayload(
  payload: Record<string, unknown>,
  maxBytes: number,
): Array<Record<string, unknown>> {
  const totalBytes = utf8Length(JSON.stringify(payload) ?? '')
  if (totalBytes <= maxBytes) return [payload]

  const chunks: Array<Record<string, unknown>> = []
  let current: Record<string, unknown> = {}
  let currentBytes = 0

  for (const key of Object.keys(payload)) {
    const value = payload[key]
    const entryBytes = utf8Length(key) + valueBytes(value) + 4
    if (currentBytes > 0 && currentBytes + entryBytes > maxBytes) {
      chunks.push(current)
      current = {}
      currentBytes = 0
    }
    if (entryBytes > maxBytes) {
      warn(
        `setData payload for "${key}" is ${entryBytes} bytes, exceeding the ${maxBytes}-byte limit.`,
      )
    }
    current[key] = value
    currentBytes += entryBytes
  }

  if (currentBytes > 0 || Object.keys(payload).length === 0) chunks.push(current)
  return chunks
}

function hasOwn(object: Record<string, unknown>, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(object, key)
}

/**
 * Appends the minimal setData patches needed to turn `previous` into `next`.
 * Values that cannot be addressed safely by path (removed keys, unsafe key
 * names, array length changes) are replaced wholesale.
 */
function diffInto(
  payload: Record<string, unknown>,
  path: string,
  previous: unknown,
  next: unknown,
): void {
  if (Object.is(previous, next)) return

  if (previous === UNKNOWN || previous === undefined) {
    payload[path] = next
    return
  }

  if (Array.isArray(previous) && Array.isArray(next)) {
    if (previous.length !== next.length) {
      payload[path] = next
      return
    }
    let changed = 0
    for (let i = 0; i < next.length; i++) {
      if (!deepEqual(previous[i], next[i])) changed++
    }
    if (changed === 0) return
    if (changed > Math.max(4, next.length * 0.3)) {
      payload[path] = next
      return
    }
    for (let i = 0; i < next.length; i++) {
      if (!deepEqual(previous[i], next[i])) {
        diffInto(payload, `${path}[${i}]`, previous[i], next[i])
      }
    }
    return
  }

  if (isPlainObject(previous) && isPlainObject(next)) {
    const previousKeys = Object.keys(previous)
    const nextKeys = Object.keys(next)
    if (
      previousKeys.length !== nextKeys.length ||
      nextKeys.some((key) => !hasOwn(previous as Record<string, unknown>, key))
    ) {
      payload[path] = next
      return
    }
    for (const key of nextKeys) {
      if (isUnsafeKey(key)) {
        payload[path] = next
        return
      }
    }
    for (const key of nextKeys) {
      diffInto(
        payload,
        `${path}.${key}`,
        (previous as Record<string, unknown>)[key],
        (next as Record<string, unknown>)[key],
      )
    }
    return
  }

  payload[path] = next
}

/**
 * Binds reactive sources to a Page/Component instance and sends minimal
 * `setData` patches.
 *
 * Each source is read inside its own effect. Changes made in the same tick are
 * coalesced into one setData call on the microtask queue.
 */
export function bindData(
  instance: SetDataInstance,
  sources: SourceMap,
  options: BindOptions = {},
): DataBinding {
  if (!instance || typeof instance.setData !== 'function') {
    throw new TypeError(
      '[westate] bindData() requires a Page/Component instance with setData().',
    )
  }

  const keys = Object.keys(sources)
  const maxPayloadBytes = options.maxPayloadBytes ?? DEFAULT_MAX_PAYLOAD_BYTES
  const scheduler = options.scheduler ?? 'microtask'
  const onError =
    options.onError ??
    ((error: unknown, key?: string) =>
      reportError(error, key ? `binding "${key}"` : 'binding'))

  const lastSent: Record<string, unknown> = Object.create(null)
  const pending: Record<string, unknown> = Object.create(null)
  const stops: EffectStop[] = []

  let disposed = false
  let scheduled = false

  for (const key of keys) {
    assertDataKey(key)
    let initial: unknown
    try {
      initial = snapshot(instance.data?.[key])
    } catch (error) {
      onError(error, key)
      initial = UNKNOWN
    }
    lastSent[key] = initial
  }

  function flush(): void {
    if (disposed) return
    scheduled = false

    const dirtyKeys = Object.keys(pending)
    if (dirtyKeys.length === 0) return

    const payload: Record<string, unknown> = Object.create(null)
    const changes: Array<{ key: string; next: unknown }> = []

    for (const key of dirtyKeys) {
      const next = pending[key]
      delete pending[key]
      const previous = lastSent[key]
      if (deepEqual(previous, next)) continue
      diffInto(payload, key, previous, next)
      changes.push({ key, next })
    }

    if (changes.length === 0) return

    for (const change of changes) lastSent[change.key] = change.next

    const chunks = splitPayload(payload, maxPayloadBytes)
    try {
      for (const chunk of chunks) {
        instance.setData(chunk)
      }
    } catch (error) {
      // The page data is now in an unknown state: force a full refresh next time.
      for (const change of changes) lastSent[change.key] = UNKNOWN
      onError(error)
    }
  }

  function schedule(): void {
    if (disposed) return
    if (scheduler === 'sync') {
      flush()
      return
    }
    if (scheduled) return
    scheduled = true
    queueTask(() => {
      if (disposed) return
      scheduled = false
      flush()
    })
  }

  for (const key of keys) {
    const source = sources[key]!
    stops.push(
      effect(() => {
        if (disposed) return
        let next: unknown
        try {
          next = snapshot(source())
        } catch (error) {
          onError(error, key)
          return
        }
        pending[key] = next
        schedule()
      }),
    )
  }

  function refresh(): void {
    if (disposed) return
    for (const key of keys) {
      lastSent[key] = UNKNOWN
      try {
        pending[key] = snapshot(sources[key]!())
      } catch (error) {
        onError(error, key)
      }
    }
    flush()
  }

  return {
    keys,
    get disposed() {
      return disposed
    },
    flush,
    refresh,
    dispose(): void {
      if (disposed) return
      disposed = true
      for (const stop of stops) stop()
      stops.length = 0
      for (const key of keys) delete pending[key]
    },
  }
}
