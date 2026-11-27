import { deepEqual, isPlainObject } from './equal'
import { reportError, warn } from './env'
import { getStoreMeta } from './meta'
import { effect, type EffectStop } from './reactivity'
import { snapshot } from './reactive'
import { queueTask } from './scheduler'
import { getShared, type BindingRecord } from './shared'

export interface SetDataInstance {
  data?: Record<string, any>
  setData(
    payload: Record<string, any>,
    callback?: () => void,
  ): void | PromiseLike<unknown>
  [key: string]: any
}

export type SourceMap = Record<string, () => unknown>

/** Public lifecycle handle for a manual binding. */
export interface DataBinding {
  /** Stops the binding and releases its effects. */
  dispose(): void
}

const { bindings } = getShared()

/** @internal Returns the live binding registered for an instance, if any. */
export function getBinding(
  instance: object,
): BindingRecord | undefined {
  return bindings.get(instance)
}

const UNKNOWN = Symbol('westate.unknown')

/**
 * Members provided by the mini-program runtime or by this library. Exposing an
 * action under one of these names would hijack a lifecycle hook or overwrite a
 * framework option, so registration fails instead.
 */
const RESERVED_ACTION_NAMES = new Set<string>([
  '$store',
  '$state',
  '$subscribe',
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
  'setData',
  'selectComponent',
  'selectAllComponents',
  'selectOwnerComponent',
  'createSelectorQuery',
  'createIntersectionObserver',
  'createMediaQueryObserver',
  'animate',
  'clearAnimation',
  'getTabBar',
  'getPageId',
  'groupSetData',
  'getOpenerEventChannel',
  'setUpdatePerformanceListener',
  'triggerEvent',
  'hasBehavior',
  'getRelationNodes',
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
): Record<string, unknown> {
  const data: Record<string, unknown> = {}
  for (const key of Object.keys(sources)) {
    try {
      data[key] = snapshot(sources[key]!())
    } catch (error) {
      reportError(error, `initial data for "${key}"`)
      data[key] = undefined
    }
  }
  return data
}

function hasOwn(object: Record<string, unknown>, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(object, key)
}

function isThenable(value: unknown): value is PromiseLike<unknown> {
  return (
    value !== null &&
    (typeof value === 'object' || typeof value === 'function') &&
    typeof (value as { then?: unknown }).then === 'function'
  )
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
  if (
    previous instanceof Date &&
    next instanceof Date &&
    !Number.isNaN(previous.getTime()) &&
    Object.is(previous.getTime(), next.getTime())
  ) {
    return
  }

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
): DataBinding {
  if (!instance || typeof instance.setData !== 'function') {
    throw new TypeError(
      '[westate] bindData() requires a Page/Component instance with setData().',
    )
  }
  if (bindings.has(instance)) {
    throw new Error(
      '[westate] bindData() found an existing binding; dispose it before rebinding.',
    )
  }

  const keys = Object.keys(sources)
  const reportBindingError = (error: unknown, key?: string): void => {
    reportError(error, key ? `binding "${key}"` : 'binding')
  }

  const lastSent: Record<string, unknown> = Object.create(null)
  const pending: Record<string, unknown> = Object.create(null)
  // Newest snapshot seen by a source effect. Rollback uses it instead of the
  // failed flush's own value, so changes made while setData was in flight (or
  // later failures) are never overwritten by an older snapshot.
  const observed: Record<string, unknown> = Object.create(null)
  const failed = new Map<string, unknown>()
  const stops: EffectStop[] = []

  let disposed = false
  let scheduled = false

  for (const key of keys) {
    assertDataKey(key)
    let initial: unknown
    try {
      initial = snapshot(instance.data?.[key])
    } catch (error) {
      reportBindingError(error, key)
      initial = UNKNOWN
    }
    lastSent[key] = initial
  }

  function flush(): void {
    if (disposed) return
    scheduled = false

    const dirtyKeys = new Set([...Object.keys(pending), ...failed.keys()])
    if (dirtyKeys.size === 0) return

    const payload: Record<string, unknown> = Object.create(null)
    const changes: Array<{ key: string; next: unknown }> = []

    for (const key of dirtyKeys) {
      const hasPending = Object.prototype.hasOwnProperty.call(pending, key)
      const next = hasPending ? pending[key] : failed.get(key)
      delete pending[key]
      const previous = lastSent[key]
      if (deepEqual(previous, next)) {
        failed.delete(key)
        continue
      }
      diffInto(payload, key, previous, next)
      changes.push({ key, next })
    }

    if (changes.length === 0) return

    for (const change of changes) lastSent[change.key] = change.next

    const rollback = (error: unknown): void => {
      if (disposed) return
      for (const change of changes) {
        const newest = hasOwn(observed, change.key)
          ? observed[change.key]
          : change.next
        lastSent[change.key] = UNKNOWN
        failed.set(change.key, newest)
      }
      // The page data is now in an unknown state: force a full refresh next time.
      reportBindingError(error)
    }

    try {
      const result = instance.setData(payload)
      for (const change of changes) failed.delete(change.key)
      // Some hosts return the instance itself for chaining. Ignore it even if
      // the instance happens to expose a `then` field.
      if (isThenable(result) && (result as unknown) !== instance) {
        void Promise.resolve(result).then(undefined, rollback)
      }
    } catch (error) {
      rollback(error)
    }
  }

  function schedule(): void {
    if (disposed) return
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
          reportBindingError(error, key)
          return
        }
        observed[key] = next
        pending[key] = next
        schedule()
      }),
    )
  }

  const binding: BindingRecord = {
    keys,
    get disposed() {
      return disposed
    },
    flush,
    dispose(): void {
      if (disposed) return
      disposed = true
      for (const stop of stops) stop()
      stops.length = 0
      for (const key of keys) delete pending[key]
      failed.clear()
      if (bindings.get(instance) === binding) bindings.delete(instance)
    },
  }

  bindings.set(instance, binding)
  return {
    dispose(): void {
      binding.dispose()
    },
  }
}
