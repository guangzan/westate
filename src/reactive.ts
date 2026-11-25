import { isPlainObject } from './equal'
import { isDevMode, warn } from './env'
import { batch, signal, type Signal } from './reactivity'
import { getShared, type ReactiveNode } from './shared'

/** Returns the raw object behind a reactive proxy. */
export const RAW: unique symbol = Symbol.for('westate.raw')
/** Brand used to detect reactive proxies without triggering traps. */
export const IS_REACTIVE: unique symbol = Symbol.for('westate.isReactive')

export type Reactive<T> = T

const { proxyNode, rawNode, markedRaw } = getShared()

const ARRAY_MUTATORS = new Set<PropertyKey>([
  'push',
  'pop',
  'shift',
  'unshift',
  'splice',
  'sort',
  'reverse',
  'fill',
  'copyWithin',
])

function isObservable(value: unknown): value is object {
  return Array.isArray(value) || isPlainObject(value)
}

function toRawValue<T>(value: T): T {
  if (value !== null && typeof value === 'object') {
    const node = proxyNode.get(value as object)
    if (node) return node.raw as T
  }
  return value
}

/** Unwraps a reactive proxy, returning the original object. */
export const toRaw: <T>(value: T) => T = toRawValue

/** Returns true when `value` is a reactive proxy created by `reactive()`. */
export function isReactive(value: unknown): boolean {
  return value !== null && typeof value === 'object' && proxyNode.has(value as object)
}

/**
 * Marks an object as non-reactive. `reactive()` and `snapshot()` will leave it
 * untouched. Use it for third-party instances and expensive immutable data.
 */
export function markRaw<T>(value: T): T {
  if (value !== null && typeof value === 'object') {
    markedRaw.add(toRawValue(value as object))
  }
  return value
}

function bumpVersion(node: ReactiveNode): void {
  node.versionSignal(++node.version)
}

function bumpKeys(node: ReactiveNode): void {
  node.keySignal(++node.keyVersion)
}

function getValueSignal(
  node: ReactiveNode,
  key: PropertyKey,
): Signal<unknown> {
  const values = node.values!
  let existing = values.get(key)
  if (existing === undefined) {
    existing = signal(
      (node.raw as Record<PropertyKey, unknown>)[key],
    )
    values.set(key, existing)
  }
  return existing
}

function lockWarning(key: PropertyKey): void {
  if (isDevMode()) {
    warn(
      `Cannot use top-level state key "${String(key)}"; state keys are fixed at definition.`,
    )
  }
}

function wrapValue(value: unknown): unknown {
  if (isObservable(value) && !markedRaw.has(value)) {
    const child = getNode(value)
    // Track deep changes: reading `state.user` must react to `state.user.name`.
    child.versionSignal()
    return child.proxy
  }
  return value
}

function getArrayProperty(node: ReactiveNode, key: PropertyKey): unknown {
  const raw = node.raw as unknown[]

  if (key === Symbol.iterator) {
    return function* iterator() {
      for (let i = 0; i < raw.length; i++) {
        node.versionSignal()
        yield wrapValue(raw[i])
      }
    }
  }

  if (key === 'length') {
    node.versionSignal()
    return raw.length
  }

  if (ARRAY_MUTATORS.has(key)) {
    return (...args: unknown[]) => {
      return batch(() => {
        const result = (Array.prototype as unknown as Record<
          PropertyKey,
          (...values: unknown[]) => unknown
        >)[key]!.apply(node.raw, args.map(toRawValue))
        bumpVersion(node)
        bumpKeys(node)
        return result
      })
    }
  }

  const value = (raw as unknown as Record<PropertyKey, unknown>)[key]
  if (typeof value === 'function') {
    return (...args: unknown[]) => Reflect.apply(value, node.proxy, args)
  }

  node.versionSignal()
  return wrapValue(value)
}

const proxyHandler: ProxyHandler<Record<PropertyKey, unknown>> = {
  get(target, key, receiver) {
    const node = rawNode.get(target)
    if (node === undefined) {
      // The target is used by a second proxy layer (should not happen).
      return Reflect.get(target, key, receiver)
    }

    if (key === RAW) return node.raw
    if (key === IS_REACTIVE) return true
    if (node.isArray) return getArrayProperty(node, key)
    if (typeof key === 'symbol') {
      return Reflect.get(node.raw as object, key, node.raw as object)
    }

    if (!Object.prototype.hasOwnProperty.call(node.raw, key)) {
      const prototype = Object.getPrototypeOf(node.raw)
      if (prototype !== null && key in prototype) {
        return Reflect.get(node.raw as object, key, node.proxy)
      }
      // Track key additions so `in` / `Object.keys` consumers update.
      node.keySignal()
      return undefined
    }

    if (node.accessors?.has(key)) {
      node.versionSignal()
      return Reflect.get(node.raw as object, key, node.proxy)
    }

    return wrapValue(getValueSignal(node, key)())
  },

  set(target, key, value) {
    const node = rawNode.get(target)
    if (node === undefined) return Reflect.set(target, key, value)

    const rawValue = toRawValue(value)

    if (node.lockedKeys !== undefined && !node.lockedKeys.has(key)) {
      lockWarning(key)
      return true
    }

    if (key === '__proto__') {
      if (isDevMode()) warn('Refusing to assign "__proto__" on reactive state.')
      return false
    }

    if (node.isArray) {
      const raw = node.raw as unknown[]
      if (key === 'length') {
        const nextLength = Number(rawValue)
        if (raw.length === nextLength) return true
        return batch(() => {
          raw.length = nextLength
          bumpVersion(node)
          bumpKeys(node)
          return true
        })
      }
      if (typeof key === 'symbol') {
        return batch(() => {
          Reflect.set(raw as object, key, rawValue, raw as object)
          bumpVersion(node)
          return true
        })
      }
      const previousLength = raw.length
      if (Object.is(raw[key as unknown as number], rawValue)) return true
      return batch(() => {
        raw[key as unknown as number] = rawValue
        bumpVersion(node)
        if (raw.length !== previousLength) bumpKeys(node)
        return true
      })
    }

    if (typeof key === 'symbol') {
      return batch(() => {
        Reflect.set(node.raw as object, key, rawValue, node.raw as object)
        bumpVersion(node)
        return true
      })
    }

    const existed = Object.prototype.hasOwnProperty.call(node.raw, key)
    if (existed && Object.is((node.raw as Record<PropertyKey, unknown>)[key], rawValue)) return true

    return batch(() => {
      ;(node.raw as Record<PropertyKey, unknown>)[key] = rawValue
      node.values!.get(key)?.(rawValue)
      if (!existed) bumpKeys(node)
      bumpVersion(node)
      return true
    })
  },

  deleteProperty(target, key) {
    const node = rawNode.get(target)
    if (node === undefined) return Reflect.deleteProperty(target, key)

    if (node.lockedKeys !== undefined) {
      lockWarning(key)
      return true
    }

    if (typeof key === 'symbol') {
      const deleted = Reflect.deleteProperty(node.raw as object, key)
      if (deleted) bumpVersion(node)
      return deleted
    }
    if (!Object.prototype.hasOwnProperty.call(node.raw, key)) return true

    return batch(() => {
      delete (node.raw as Record<PropertyKey, unknown>)[key]
      node.accessors?.delete(key)
      node.values!.get(key)?.(undefined)
      bumpKeys(node)
      bumpVersion(node)
      return true
    })
  },

  has(target, key) {
    const node = rawNode.get(target)
    if (node === undefined) return Reflect.has(target, key)
    if (node.isArray) node.versionSignal()
    else node.keySignal()
    return Reflect.has(node.raw, key)
  },

  ownKeys(target) {
    const node = rawNode.get(target)
    if (node === undefined) return Reflect.ownKeys(target)
    node.keySignal()
    return Reflect.ownKeys(node.raw)
  },

  getOwnPropertyDescriptor(target, key) {
    const node = rawNode.get(target)
    if (node === undefined) return Reflect.getOwnPropertyDescriptor(target, key)
    return Reflect.getOwnPropertyDescriptor(node.raw, key)
  },

  defineProperty(target, key, descriptor) {
    const node = rawNode.get(target)
    if (node === undefined) return Reflect.defineProperty(target, key, descriptor)
    if (node.lockedKeys !== undefined) {
      lockWarning(key)
      return true
    }
    if (key === '__proto__') {
      if (isDevMode()) warn('Refusing to define "__proto__" on reactive state.')
      return false
    }

    const existed = Object.prototype.hasOwnProperty.call(node.raw, key)
    const success = Reflect.defineProperty(node.raw, key, descriptor)
    if (!success) return false
    if (descriptor.get !== undefined) {
      ;(node.accessors ??= new Set()).add(key)
      node.values!.delete(key)
      return batch(() => {
        bumpVersion(node)
        return true
      })
    }
    if ('value' in descriptor) {
      node.accessors?.delete(key)
      return batch(() => {
        node.values!.get(key)?.(toRawValue(descriptor.value))
        if (!existed) bumpKeys(node)
        bumpVersion(node)
        return true
      })
    }
    return true
  },
}

function getNode(raw: object): ReactiveNode {
  const existing = rawNode.get(raw)
  if (existing !== undefined) return existing

  let accessors: Set<PropertyKey> | undefined
  if (!Array.isArray(raw)) {
    for (const key of Object.getOwnPropertyNames(raw)) {
      const descriptor = Object.getOwnPropertyDescriptor(raw, key)
      if (descriptor !== undefined && (descriptor.get || descriptor.set)) {
        ;(accessors ??= new Set()).add(key)
      }
    }
  }

  const node: ReactiveNode = {
    raw: raw as Record<PropertyKey, unknown>,
    proxy: undefined as never,
    isArray: Array.isArray(raw),
    version: 0,
    versionSignal: signal(0),
    keyVersion: 0,
    keySignal: signal(0),
    values: Array.isArray(raw) ? undefined : new Map(),
    accessors,
    lockedKeys: undefined,
  }

  node.proxy = new Proxy(raw as Record<PropertyKey, unknown>, proxyHandler)
  rawNode.set(raw, node)
  proxyNode.set(node.proxy, node)
  return node
}

/**
 * Creates a deeply reactive proxy backed by per-property alien-signals.
 *
 * - Plain objects: one signal per property, lazily created.
 * - Arrays: a version signal per array; mutators are instrumented.
 * - Dates, Maps, Sets, class instances and `markRaw()` values are left as-is.
 */
export function reactive<T>(target: T): Reactive<T> {
  if (target === null || typeof target !== 'object') {
    if (isDevMode()) warn('reactive() expects an object or array.')
    return target
  }
  if (isReactive(target) || markedRaw.has(target as object)) return target
  if (!isObservable(target)) {
    if (isDevMode()) {
      warn(
        'reactive() received a non-plain object; it will be returned untouched.',
        target,
      )
    }
    return target
  }
  return getNode(target).proxy as unknown as Reactive<T>
}

/**
 * Restricts a reactive object to a fixed set of top-level keys. Writes,
 * deletes and redefinitions of other keys are ignored (and warned about in
 * development). Used for a store's `$state` proxy.
 *
 * @internal
 */
export function lockReactiveKeys(
  proxy: object,
  keys: Iterable<PropertyKey>,
): void {
  const node = rawNode.get(toRawValue(proxy))
  if (node === undefined) return
  node.lockedKeys = new Set(keys)
}

/**
 * Subscribes the current effect to an object's deep version. Reading a state
 * object as a whole should react to nested mutations, matching the proxy's
 * own `wrapValue()` behavior.
 *
 * @internal
 */
export function trackReactiveValue(value: unknown): void {
  if (value === null || typeof value !== 'object') return
  const node = rawNode.get(toRawValue(value))
  if (node !== undefined) node.versionSignal()
}

function cloneSnapshot(
  value: unknown,
  seen: WeakSet<object>,
  path: string,
): unknown {
  if (value === null || typeof value !== 'object') {
    if (
      typeof value === 'function' ||
      typeof value === 'symbol' ||
      typeof value === 'bigint'
    ) {
      throw new TypeError(
        `[westate] State value at "${path || 'root'}" is a ${typeof value} and cannot be sent with setData.`,
      )
    }
    return value
  }

  const raw = toRawValue(value as object)

  if (markedRaw.has(raw)) return raw

  if (Array.isArray(value)) {
    if (seen.has(raw)) {
      throw new TypeError(
        `[westate] Circular state detected at "${path || 'root'}". setData requires a JSON-like tree.`,
      )
    }
    seen.add(raw)
    const length = value.length
    const output = new Array(length)
    for (let i = 0; i < length; i++) {
      output[i] = cloneSnapshot(
        value[i],
        seen,
        path === '' ? `[${i}]` : `${path}[${i}]`,
      )
    }
    seen.delete(raw)
    return output
  }

  if (isPlainObject(raw)) {
    if (seen.has(raw)) {
      throw new TypeError(
        `[westate] Circular state detected at "${path || 'root'}". setData requires a JSON-like tree.`,
      )
    }
    seen.add(raw)
    const output: Record<string, unknown> = {}
    const keys = Object.keys(value)
    for (const key of keys) {
      const cloned = cloneSnapshot(
        (value as Record<string, unknown>)[key],
        seen,
        path === '' ? key : `${path}.${key}`,
      )
      if (key === '__proto__') {
        Object.defineProperty(output, key, {
          value: cloned,
          writable: true,
          enumerable: true,
          configurable: true,
        })
      } else {
        output[key] = cloned
      }
    }
    seen.delete(raw)
    return output
  }

  if (raw instanceof Date) return new Date(raw.getTime())
  return raw
}

/**
 * Produces a plain, JSON-like deep copy suitable for `setData`.
 *
 * Reading a reactive proxy tracks every property it traverses, so calling
 * `snapshot(state.user)` inside an effect subscribes to the whole subtree.
 *
 * @throws when state contains functions, symbols, BigInt, or cycles.
 */
export function snapshot<T>(value: T): T {
  return cloneSnapshot(value, new WeakSet(), '') as T
}
