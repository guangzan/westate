import { isUnsafeKey } from './binding'
import { deepEqual, isPlainObject } from './equal'
import { isDevMode, reportError, warn } from './env'
import { setStoreMeta } from './meta'
import { getByPath } from './path'
import { batch, effect, untrack, type EffectStop } from './reactivity'
import {
  lockReactiveKeys,
  reactive,
  snapshot,
  trackReactiveValue,
} from './reactive'
import { queueTask } from './scheduler'
import {
  isComputedValue,
  isSignalValue,
  type Computed,
  type Signal,
} from './signals'

export type AnyFunction = (...args: any[]) => any

export type StoreSubscriber = (value: any, previous: any) => void

export interface SubscribeOptions<T = any> {
  /** Subscribe to specific paths instead of the whole state tree. */
  paths?: readonly string[]
  /** Custom selector. Takes precedence over `paths`. */
  selector?: (store: T) => any
  /** Call the subscriber synchronously with the initial value. */
  immediate?: boolean
  /**
   * `sync` (default) invokes the subscriber when the state changes.
   * `post` coalesces changes into the next microtask.
   */
  flush?: 'sync' | 'post'
  onError?: (error: unknown) => void
}

/** State keys of a setup return value. */
export type StateKeys<T> = {
  [K in keyof T]-?: T[K] extends Signal<any> ? K : never
}[keyof T]

/** Getter keys of a setup return value. */
export type GetterKeys<T> = {
  [K in keyof T]-?: T[K] extends Computed<any> ? K : never
}[keyof T]

/** Action keys of a setup return value. */
export type ActionKeys<T> = {
  [K in keyof T]-?: T[K] extends AnyFunction
    ? T[K] extends Signal<any> | Computed<any>
      ? never
      : K
    : never
}[keyof T]

/** Unwraps a signal/computed value; plain functions keep their signature. */
export type UnwrapStoreValue<V> =
  V extends Signal<infer T>
    ? T
    : V extends Computed<infer T>
      ? T
      : V extends AnyFunction
        ? V
        : never

/**
 * Members a setup function may return: state signals, computed getters and
 * plain functions. Written with `keyof T` so interface-typed setups are
 * accepted (an index signature would reject them).
 */
export type SetupMembers<T> = Record<
  keyof T,
  Signal<any> | Computed<any> | AnyFunction
>

declare const SETUP_MEMBER_ERROR: unique symbol

/**
 * Intersected into the setup return type when a member is not a `signal()`,
 * a `computed()` or a function, so the mistake is reported where the setup
 * object is written instead of silently degrading to `never`.
 */
type InvalidSetup<T> = {
  readonly [SETUP_MEMBER_ERROR]: T
}

export type StoreState<T> = {
  -readonly [K in StateKeys<T>]: UnwrapStoreValue<T[K]>
}

export type StoreGetters<T> = {
  readonly [K in GetterKeys<T>]: UnwrapStoreValue<T[K]>
}

export type StoreActions<T> = {
  [K in ActionKeys<T>]: T[K]
}

export interface StoreBase<T extends object> {
  readonly $id: string
  readonly $state: StoreState<T>
  readonly $disposed: boolean
  $patch(
    partial: Partial<StoreState<T>> | ((state: StoreState<T>) => void),
  ): void
  $subscribe(
    callback: StoreSubscriber,
    options?: SubscribeOptions<Store<T>>,
  ): EffectStop
  $dispose(): void
}

export type Store<T extends object> = StoreState<T> &
  StoreGetters<T> &
  StoreActions<T> &
  StoreBase<T>

const SPECIAL_KEYS = new Set<string>([
  '$id',
  '$state',
  '$patch',
  '$subscribe',
  '$dispose',
  '$disposed',
])

function assertId(id: unknown): asserts id is string {
  if (id !== null && typeof id === 'object') {
    throw new TypeError(
      '[westate] defineStore(id, setup) requires a non-empty string id; the options-object form is not supported.',
    )
  }
  if (typeof id !== 'string' || id.trim() === '') {
    throw new TypeError(
      '[westate] defineStore(id, setup) requires a non-empty string id.',
    )
  }
}

function assertKey(key: string): void {
  if (key.startsWith('$')) {
    throw new TypeError(`[westate] Store cannot use reserved key "${key}".`)
  }
  if (isUnsafeKey(key)) {
    throw new TypeError(
      `[westate] Store key "${key}" is not a valid top-level name.`,
    )
  }
}

/**
 * Defines a signal-backed setup store.
 *
 * ```ts
 * export const counter = defineStore('counter', () => {
 *   const count = signal(0)
 *   const double = computed(() => count() * 2)
 *   function increment(step = 1) {
 *     count(count() + step)
 *   }
 *   return { count, double, increment }
 * })
 * ```
 *
 * The setup runs synchronously once. State keys are fixed at definition.
 */
export function defineStore<T extends object>(
  id: string,
  setup: () => T & (T extends SetupMembers<T> ? unknown : InvalidSetup<T>),
): Store<T> {
  assertId(id)
  if (typeof setup !== 'function') {
    throw new TypeError(
      '[westate] defineStore(id, setup) requires a setup function; the options-object form is not supported.',
    )
  }

  const definition = setup()
  if (
    definition === null ||
    typeof definition !== 'object' ||
    Array.isArray(definition) ||
    !isPlainObject(definition)
  ) {
    throw new TypeError(
      '[westate] defineStore() setup must return a plain object.',
    )
  }

  const stateSignals = new Map<string, Signal<unknown>>()
  const getters = new Map<string, Computed<unknown>>()
  const actions = new Map<string, AnyFunction>()

  for (const key of Reflect.ownKeys(definition)) {
    if (typeof key !== 'string') {
      throw new TypeError(
        '[westate] defineStore() setup cannot return symbol keys.',
      )
    }
    assertKey(key)
    const value = (definition as Record<string, unknown>)[key]
    if (isSignalValue(value)) {
      stateSignals.set(key, value)
    } else if (isComputedValue(value)) {
      getters.set(key, value)
    } else if (typeof value === 'function') {
      actions.set(key, value as AnyFunction)
    } else {
      throw new TypeError(
        `[westate] Store member "${key}" must be a signal(), computed() or a function.`,
      )
    }
  }

  const stateKeys = new Set<string>(stateSignals.keys())
  const stateTarget: Record<string, unknown> = {}
  for (const [key, stateSignal] of stateSignals) {
    Object.defineProperty(stateTarget, key, {
      enumerable: true,
      configurable: true,
      get() {
        const value = stateSignal()
        trackReactiveValue(value)
        return value
      },
      set(value: unknown) {
        stateSignal(value)
      },
    })
  }
  const state = reactive(stateTarget)
  lockReactiveKeys(state, stateKeys)

  const stops = new Set<EffectStop>()
  const actionCache = new Map<string, AnyFunction>()
  let disposed = false
  let store!: Store<T>

  function patch(
    partial: Partial<StoreState<T>> | ((state: StoreState<T>) => void),
  ): void {
    if (typeof partial === 'function') {
      batch(() => partial(state as StoreState<T>))
      return
    }
    if (
      partial === null ||
      typeof partial !== 'object' ||
      Array.isArray(partial)
    ) {
      if (isDevMode()) warn('$patch() expects an object or a function.')
      return
    }
    batch(() => {
      for (const key of Object.keys(partial as Record<string, unknown>)) {
        if (key === '__proto__') {
          if (isDevMode()) warn('$patch() ignored a "__proto__" key.')
          continue
        }
        const stateSignal = stateSignals.get(key)
        if (stateSignal === undefined) {
          if (isDevMode()) {
            warn(
              `$patch() ignored unknown state key "${key}"; state keys are fixed at definition.`,
            )
          }
          continue
        }
        stateSignal((partial as Record<string, unknown>)[key])
      }
    })
  }

  function subscribe(
    callback: StoreSubscriber,
    subscribeOptions: SubscribeOptions<Store<T>> = {},
  ): EffectStop {
    if (typeof callback !== 'function') {
      throw new TypeError('[westate] $subscribe() expects a callback.')
    }
    if (disposed) {
      if (isDevMode()) warn('$subscribe() called on a disposed store.')
      return () => {}
    }

    const flushMode = subscribeOptions.flush ?? 'sync'
    const onError =
      subscribeOptions.onError ??
      ((error: unknown) => reportError(error, '$subscribe subscriber'))

    const select = (): unknown => {
      if (typeof subscribeOptions.selector === 'function') {
        return subscribeOptions.selector(store)
      }
      if (subscribeOptions.paths !== undefined) {
        const selected: Record<string, unknown> = {}
        for (const path of subscribeOptions.paths) {
          selected[path] = getByPath(store, path)
        }
        return selected
      }
      return state
    }

    let previous: unknown
    let latest: unknown
    let first = true
    let pending = false
    let stopped = false

    const notify = (): void => {
      const oldValue = previous
      previous = latest
      untrack(() => {
        try {
          callback(latest, oldValue)
        } catch (error) {
          onError(error)
        }
      })
    }

    const stop = effect(() => {
      if (stopped) return
      try {
        const next = snapshot(select())
        if (first) {
          first = false
          previous = next
          latest = next
          if (subscribeOptions.immediate) {
            untrack(() => {
              try {
                callback(next, undefined)
              } catch (error) {
                onError(error)
              }
            })
          }
          return
        }

        latest = next
        if (flushMode === 'sync') {
          if (!deepEqual(next, previous)) notify()
          else previous = next
          return
        }

        if (pending) return
        pending = true
        queueTask(() => {
          pending = false
          if (stopped || disposed) return
          if (deepEqual(latest, previous)) {
            previous = latest
            return
          }
          notify()
        })
      } catch (error) {
        // A selector may throw or `snapshot()` may reject the selected value.
        // Treat the failed run as past the initial baseline so the next valid
        // snapshot is still delivered to the subscriber.
        first = false
        onError(error)
      }
    })

    const disposeSubscription = (): void => {
      if (stopped) return
      stopped = true
      stop()
      stops.delete(disposeSubscription)
    }
    stops.add(disposeSubscription)
    return disposeSubscription
  }

  function dispose(): void {
    if (disposed) return
    disposed = true
    for (const stop of stops) stop()
    stops.clear()
  }

  const specials: Record<string, unknown> = {
    $id: id,
    $state: state,
    $patch: patch,
    $subscribe: subscribe,
    $dispose: dispose,
  }

  store = new Proxy(Object.create(null) as Store<T>, {
    get(target, key, receiver) {
      if (key === '$disposed') return disposed
      if (typeof key === 'string' && SPECIAL_KEYS.has(key)) return specials[key]
      if (typeof key === 'symbol') return Reflect.get(target, key, receiver)

      const getter = getters.get(key)
      if (getter !== undefined) return getter()

      const actionDefinition = actions.get(key)
      if (actionDefinition !== undefined) {
        let action = actionCache.get(key)
        if (action === undefined) {
          action = (...args: unknown[]) =>
            batch(() => actionDefinition.apply(undefined, args))
          actionCache.set(key, action)
        }
        return action
      }

      const stateSignal = stateSignals.get(key)
      if (stateSignal !== undefined) {
        const value = stateSignal()
        trackReactiveValue(value)
        return value
      }

      return undefined
    },

    set(_target, key, value) {
      if (typeof key === 'symbol') {
        if (isDevMode()) warn('Cannot assign to a symbol on a store.')
        return true
      }
      if (key === '__proto__') {
        if (isDevMode()) warn('Cannot assign to store.__proto__.')
        return true
      }
      if (SPECIAL_KEYS.has(key)) {
        if (isDevMode()) warn(`Cannot assign to store.${key}.`)
        return true
      }
      if (getters.has(key) || actions.has(key)) {
        if (isDevMode()) {
          warn(`Cannot assign to read-only store member "${key}".`)
        }
        return true
      }
      const stateSignal = stateSignals.get(key)
      if (stateSignal === undefined) {
        if (isDevMode()) {
          warn(
            `Cannot add unknown state key "${key}"; state keys are fixed at definition.`,
          )
        }
        return true
      }
      stateSignal(value)
      return true
    },

    deleteProperty(_target, key) {
      if (isDevMode()) warn(`Cannot delete store.${String(key)}.`)
      return true
    },

    defineProperty(_target, key) {
      if (isDevMode()) warn(`Cannot define store.${String(key)}.`)
      return true
    },

    has(target, key) {
      if (typeof key === 'string' && SPECIAL_KEYS.has(key)) return true
      if (typeof key === 'symbol') return Reflect.has(target, key)
      return getters.has(key) || actions.has(key) || stateSignals.has(key)
    },

    ownKeys(target) {
      const keys = new Set<string | symbol>([
        ...stateSignals.keys(),
        ...getters.keys(),
        ...actions.keys(),
        ...SPECIAL_KEYS,
        ...Reflect.ownKeys(target),
      ])
      return [...keys]
    },

    getOwnPropertyDescriptor(target, key) {
      const own = Reflect.getOwnPropertyDescriptor(target, key)
      if (own !== undefined) return own
      return {
        configurable: true,
        enumerable: typeof key !== 'string' || !SPECIAL_KEYS.has(key),
      }
    },
  })

  setStoreMeta(store, {
    getterKeys: [...getters.keys()],
    actionKeys: [...actions.keys()],
  })

  return store
}
