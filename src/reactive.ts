import { isDate, isPlainObject } from './equal'
import { isDevMode, warn } from './env'
import { batch, computed, signal, type RawSignal } from './reactivity'
import { getShared, type ReactiveNode } from './shared'

export type Reactive<T> = T

const { proxyNode, rawNode, markedRaw, readonlyViews, readonlySources } =
  getShared()
const ACCESSOR_CHANGED = Symbol('xinhao.accessorChanged')

/** Error thrown when user code tries to mutate store-owned state directly. */
export function readonlyError(key?: PropertyKey): TypeError {
  return new TypeError(
    `[xinhao] State is read-only${key === undefined ? '' : ` (cannot write "${String(key)}")`}. Change state through an action defined in defineStore().`,
  )
}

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
    const source = readonlySources.get(value as object)
    if (source !== undefined) return toRawValue(source as T)
    const node = proxyNode.get(value as object)
    if (node) return node.raw as T
  }
  return value
}

/** Unwraps a reactive proxy, returning the original object. */
export const toRaw: <T>(value: T) => T = toRawValue

/** Returns true when `value` is a reactive proxy or a read-only view. */
export function isReactive(value: unknown): boolean {
  return (
    value !== null &&
    typeof value === 'object' &&
    (proxyNode.has(value as object) || readonlySources.has(value as object))
  )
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

function bumpAccessorVersion(node: ReactiveNode): void {
  const versionSignal = (node.accessorVersionSignal ??= signal(0))
  versionSignal(++node.accessorVersion)
}

function trackAccessorVersion(node: ReactiveNode): void {
  ;(node.accessorVersionSignal ??= signal(0))()
}

function getValueSignal(
  node: ReactiveNode,
  key: PropertyKey,
): RawSignal<unknown> {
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
  if (
    isObservable(value) &&
    !markedRaw.has(toRawValue(value) as object)
  ) {
    const child = getNode(value)
    // Track deep changes: reading `state.user` must react to `state.user.name`.
    child.versionSignal()
    return child.proxy
  }
  return value
}

function getAccessorValue(node: ReactiveNode, key: PropertyKey): unknown {
  const values = (node.accessorValues ??= new Map())
  let accessor = values.get(key)
  if (accessor === undefined) {
    accessor = computed(() => {
      trackAccessorVersion(node)
      return Reflect.get(node.raw as object, key, node.proxy)
    })
    values.set(key, accessor)
  }
  // alien-signals' computed only propagates when its return value changes.
  // Wrap outside the computed so object results also subscribe to the child
  // node version directly from the effect.
  return wrapValue(accessor())
}

function wrapArrayResult(node: ReactiveNode, result: unknown): unknown {
  if (result === null || typeof result !== 'object') return result
  /* v8 ignore next -- array mutators only return arrays or numbers */
  if (!Array.isArray(result)) return wrapValue(result)
  if (result === node.raw) return node.proxy
  return result.map((value) => wrapValue(value))
}

function getArrayProperty(node: ReactiveNode, key: PropertyKey): unknown {
  const raw = node.raw as unknown[]

  if (key === Symbol.iterator) {
    return raw[Symbol.iterator]
  }

  if (key === 'length') {
    node.versionSignal()
    return raw.length
  }

  if (ARRAY_MUTATORS.has(key)) {
    const cache = (node.arrayMutators ??= new Map())
    let mutator = cache.get(key)
    if (mutator === undefined) {
      mutator = (...args: unknown[]) =>
        batch(() => {
          const result = (Array.prototype as unknown as Record<
            PropertyKey,
            (...values: unknown[]) => unknown
          >)[key]!.apply(node.raw, args.map(toRawValue))
          bumpVersion(node)
          bumpKeys(node)
          return wrapArrayResult(node, result)
        })
      cache.set(key, mutator)
    }
    return mutator
  }

  if (key === 'includes' || key === 'indexOf' || key === 'lastIndexOf') {
    const cache = (node.arrayMutators ??= new Map())
    let lookup = cache.get(key)
    if (lookup === undefined) {
      lookup = (...args: unknown[]) => {
        node.versionSignal()
        const method = (
          Array.prototype as unknown as Record<
            PropertyKey,
            (...values: unknown[]) => unknown
          >
        )[key]!
        const result = method.apply(node.proxy, args)
        return result === (key === 'includes' ? false : -1)
          ? method.apply(node.raw, [toRawValue(args[0]), ...args.slice(1)])
          : result
      }
      cache.set(key, lookup)
    }
    return lookup
  }

  const descriptor = Object.getOwnPropertyDescriptor(raw, key)
  if (
    descriptor !== undefined &&
    'value' in descriptor &&
    descriptor.configurable === false &&
    descriptor.writable === false
  ) {
    // Proxy invariants forbid returning a wrapped value for frozen properties.
    // They can never change, so skipping the child proxy loses no reactivity.
    return descriptor.value
  }

  if (!Object.prototype.hasOwnProperty.call(raw, key) && key in raw) {
    // Inherited array members (notably `__proto__`) must keep their real
    // identity instead of being wrapped as reactive state.
    return Reflect.get(raw, key, node.proxy)
  }

  const value = (raw as unknown as Record<PropertyKey, unknown>)[key]
  if (typeof value === 'function') {
    return value
  }

  node.versionSignal()
  return wrapValue(value)
}

const proxyHandler: ProxyHandler<Record<PropertyKey, unknown>> = {
  get(target, key, receiver) {
    const node = rawNode.get(target)
    /* v8 ignore next -- a proxy target always has a node */
    if (node === undefined) return Reflect.get(target, key, receiver)

    if (node.isArray) return getArrayProperty(node, key)

    const descriptor = Object.getOwnPropertyDescriptor(node.raw, key)
    if (descriptor === undefined) {
      const prototype = Object.getPrototypeOf(node.raw)
      if (prototype !== null && key in prototype) {
        return Reflect.get(node.raw as object, key, node.proxy)
      }
      // Track key additions so `in` / `Object.keys` consumers update.
      node.keySignal()
      return undefined
    }

    if (node.accessors?.has(key)) {
      return getAccessorValue(node, key)
    }

    if (
      'value' in descriptor &&
      descriptor.configurable === false &&
      descriptor.writable === false
    ) {
      return descriptor.value
    }

    return wrapValue(getValueSignal(node, key)())
  },

  set(target, key, value) {
    const node = rawNode.get(target)
    /* v8 ignore next -- a proxy target always has a node */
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
          bumpKeys(node)
          bumpVersion(node)
          return true
        })
      }
      const previousLength = raw.length
      const existed = Object.prototype.hasOwnProperty.call(raw, key)
      if (existed && Object.is(raw[key as unknown as number], rawValue)) return true
      return batch(() => {
        raw[key as unknown as number] = rawValue
        bumpVersion(node)
        if (!existed || raw.length !== previousLength) bumpKeys(node)
        return true
      })
    }

    if (node.accessors?.has(key)) {
      const descriptor = Object.getOwnPropertyDescriptor(node.raw, key)
      if (descriptor?.set === undefined) return false
      return batch(() => {
        const applied = Reflect.set(node.raw as object, key, rawValue, node.proxy)
        if (applied) {
          bumpAccessorVersion(node)
          bumpVersion(node)
        }
        return applied
      })
    }

    const existed = Object.prototype.hasOwnProperty.call(node.raw, key)
    if (existed && Object.is((node.raw as Record<PropertyKey, unknown>)[key], rawValue)) return true

    return batch(() => {
      ;(node.raw as Record<PropertyKey, unknown>)[key] = rawValue
      node.values?.get(key)?.(rawValue)
      if (!existed) bumpKeys(node)
      bumpVersion(node)
      return true
    })
  },

  deleteProperty(target, key) {
    const node = rawNode.get(target)
    /* v8 ignore next -- a proxy target always has a node */
    if (node === undefined) return Reflect.deleteProperty(target, key)

    if (node.lockedKeys !== undefined) {
      lockWarning(key)
      return true
    }

    if (node.isArray) {
      if (!Object.prototype.hasOwnProperty.call(node.raw, key)) return true
      return batch(() => {
        const deleted = Reflect.deleteProperty(node.raw as object, key)
        if (deleted) {
          bumpKeys(node)
          bumpVersion(node)
        }
        return deleted
      })
    }
    if (!Object.prototype.hasOwnProperty.call(node.raw, key)) return true

    const wasAccessor = node.accessors?.has(key) ?? false
    return batch(() => {
      const deleted = Reflect.deleteProperty(node.raw as object, key)
      if (!deleted) return false
      if (wasAccessor) {
        node.accessors?.delete(key)
        node.accessorValues?.delete(key)
        bumpAccessorVersion(node)
      }
      node.values?.get(key)?.(undefined)
      bumpKeys(node)
      bumpVersion(node)
      return true
    })
  },

  has(target, key) {
    const node = rawNode.get(target)
    /* v8 ignore next -- a proxy target always has a node */
    if (node === undefined) return Reflect.has(target, key)
    if (node.isArray) node.versionSignal()
    else node.keySignal()
    return Reflect.has(node.raw, key)
  },

  ownKeys(target) {
    const node = rawNode.get(target)
    /* v8 ignore next -- a proxy target always has a node */
    if (node === undefined) return Reflect.ownKeys(target)
    node.keySignal()
    return Reflect.ownKeys(node.raw)
  },

  getOwnPropertyDescriptor(target, key) {
    const node = rawNode.get(target)
    /* v8 ignore next -- a proxy target always has a node */
    if (node === undefined) return Reflect.getOwnPropertyDescriptor(target, key)
    return Reflect.getOwnPropertyDescriptor(node.raw, key)
  },

  defineProperty(target, key, descriptor) {
    const node = rawNode.get(target)
    /* v8 ignore next -- a proxy target always has a node */
    if (node === undefined) return Reflect.defineProperty(target, key, descriptor)
    if (node.lockedKeys !== undefined) {
      lockWarning(key)
      return true
    }
    if (key === '__proto__') {
      if (isDevMode()) warn('Refusing to define "__proto__" on reactive state.')
      return false
    }

    if (node.isArray) {
      const raw = node.raw as unknown[]
      const previousLength = raw.length
      const existed = Object.prototype.hasOwnProperty.call(raw, key)
      const success = Reflect.defineProperty(raw as object, key, descriptor)
      if (!success) return false
      return batch(() => {
        bumpVersion(node)
        if (!existed || raw.length !== previousLength) bumpKeys(node)
        return true
      })
    }

    const existed = Object.prototype.hasOwnProperty.call(node.raw, key)
    const wasAccessor = node.accessors?.has(key) ?? false
    const success = Reflect.defineProperty(node.raw, key, descriptor)
    if (!success) return false
    const resulting = Object.getOwnPropertyDescriptor(node.raw, key)
    /* v8 ignore next -- a successful defineProperty always leaves a descriptor */
    if (resulting === undefined) return true
    const isAccessor =
      resulting.get !== undefined || resulting.set !== undefined

    if (isAccessor) {
      return batch(() => {
        ;(node.accessors ??= new Set()).add(key)
        node.values?.get(key)?.(ACCESSOR_CHANGED)
        node.values?.delete(key)
        node.accessorValues?.delete(key)
        bumpAccessorVersion(node)
        if (!existed) bumpKeys(node)
        bumpVersion(node)
        return true
      })
    }

    return batch(() => {
      if (wasAccessor) {
        node.accessors?.delete(key)
        node.accessorValues?.delete(key)
        bumpAccessorVersion(node)
      }
      node.values?.get(key)?.(toRawValue(resulting.value))
      if (!existed) bumpKeys(node)
      bumpVersion(node)
      return true
    })
  },
}

function getNode(raw: object): ReactiveNode {
  const proxied = proxyNode.get(raw)
  if (proxied !== undefined) return proxied

  const existing = rawNode.get(raw)
  if (existing !== undefined) return existing

  let accessors: Set<PropertyKey> | undefined
  if (!Array.isArray(raw)) {
    for (const key of Reflect.ownKeys(raw)) {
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
    accessorValues: undefined,
    accessorVersion: 0,
    accessorVersionSignal: undefined,
    accessors,
    arrayMutators: undefined,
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

function toReadonlyValue(value: unknown): unknown {
  if (value === null || typeof value !== 'object') return value
  if (!isObservable(value)) return value
  return readonlyView(value)
}

const readonlyHandler: ProxyHandler<object> = {
  get(target, key, receiver) {
    if (Array.isArray(target) && ARRAY_MUTATORS.has(key)) {
      return () => {
        throw readonlyError(key)
      }
    }
    const value = Reflect.get(target, key, receiver)
    if (key === '__proto__' || typeof value === 'function') return value
    const descriptor = Reflect.getOwnPropertyDescriptor(target, key)
    if (descriptor !== undefined && descriptor.configurable === false) {
      // Proxy invariants: a non-configurable property must report the exact
      // target value, so it cannot be replaced by a wrapped view.
      return value
    }
    return toReadonlyValue(value)
  },
  set(_target, key) {
    throw readonlyError(key)
  },
  deleteProperty(_target, key) {
    throw readonlyError(key)
  },
  defineProperty(_target, key) {
    throw readonlyError(key)
  },
  setPrototypeOf() {
    throw readonlyError()
  },
  preventExtensions() {
    throw readonlyError()
  },
  getOwnPropertyDescriptor(target, key) {
    const descriptor = Reflect.getOwnPropertyDescriptor(target, key)
    if (descriptor === undefined || descriptor.configurable === false) {
      return descriptor
    }
    if ('value' in descriptor) {
      return {
        ...descriptor,
        writable: false,
        value: toReadonlyValue(descriptor.value),
      }
    }
    if (typeof descriptor.get === 'function') {
      const getter = descriptor.get
      return {
        ...descriptor,
        get() {
          return toReadonlyValue(getter.call(this))
        },
        set: undefined,
      }
    }
    return descriptor
  },
}

/**
 * Returns a deeply read-only view over a reactive object. Reads stay reactive;
 * every write, delete, redeclare or array mutation throws. The same view object
 * is returned for repeated calls on the same value.
 *
 * @internal
 */
export function readonlyView<T>(target: T): T {
  if (target === null || typeof target !== 'object') return target
  if (readonlySources.has(target as object)) return target

  let reactiveTarget: object
  if (proxyNode.has(target as object)) {
    reactiveTarget = target as object
  } else {
    const source = toRawValue(target as object)
    if (markedRaw.has(source as object) || !isObservable(source)) return target
    reactiveTarget = reactive(source)
  }

  const existing = readonlyViews.get(reactiveTarget)
  if (existing !== undefined) return existing as T

  const view = new Proxy(reactiveTarget, readonlyHandler)
  readonlyViews.set(reactiveTarget, view)
  readonlySources.set(view, reactiveTarget)
  return view as T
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
        `[xinhao] State value at "${path || 'root'}" is a ${typeof value} and cannot be sent with setData.`,
      )
    }
    return value
  }

  const raw = toRawValue(value as object)

  if (markedRaw.has(raw)) return raw

  if (Array.isArray(value)) {
    if (seen.has(raw)) {
      throw new TypeError(
        `[xinhao] Circular state detected at "${path}". setData requires a JSON-like tree.`,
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
        `[xinhao] Circular state detected at "${path}". setData requires a JSON-like tree.`,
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

  if (isDate(raw)) return new Date(raw.getTime())

  const tag = Object.prototype.toString.call(raw).slice(8, -1)
  throw new TypeError(
    `[xinhao] State value at "${path || 'root'}" is a ${tag} and cannot be sent with setData; use plain objects, arrays, Date or primitives.`,
  )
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
