import { isUnsafeKey } from './binding'
import { deepEqual, isPlainObject } from './equal'
import { isDevMode, reportError, warn } from './env'
import { setStoreMeta } from './meta'
import { getByPath } from './path'
import { action, effect, untracked, type EffectStop } from './reactivity'
import {
  lockReactiveKeys,
  reactive,
  snapshot,
  trackReactiveValue,
} from './reactive'
import { queueTask } from './scheduler'
import { getMutationEpoch } from './shared'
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
  /** Custom selector over state only. Takes precedence over `paths`. */
  selector?: (state: T) => any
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
  readonly $state: StoreState<T>
  $subscribe(
    callback: StoreSubscriber,
    options?: SubscribeOptions<StoreState<T>>,
  ): EffectStop
}

export type Store<T extends object> = StoreState<T> &
  StoreGetters<T> &
  StoreActions<T> &
  StoreBase<T>

const SPECIAL_KEYS = new Set<string>(['$state', '$subscribe'])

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
 * export const counter = defineStore(() => {
 *   const count = signal(0)
 *   const double = computed(() => count.value * 2)
 *   function increment(step = 1) {
 *     count.value += step
 *   }
 *   return { count, double, increment }
 * })
 * ```
 *
 * The setup runs synchronously once. State keys are fixed at definition.
 */
export function defineStore<T extends object>(
  setup: () => T & (T extends SetupMembers<T> ? unknown : InvalidSetup<T>),
): Store<T> {
  if (typeof setup !== 'function') {
    throw new TypeError(
      '[westate] defineStore(setup) requires a setup function; the options-object form is not supported.',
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
        const value = stateSignal.value
        trackReactiveValue(value)
        return value
      },
      set(value: unknown) {
        stateSignal.value = value
      },
    })
  }
  const state = reactive(stateTarget)
  lockReactiveKeys(state, stateKeys)

  const actionCache = new Map<string, AnyFunction>()
  let store!: Store<T>

  function subscribe(
    callback: StoreSubscriber,
    subscribeOptions: SubscribeOptions<StoreState<T>> = {},
  ): EffectStop {
    if (typeof callback !== 'function') {
      throw new TypeError('[westate] $subscribe() expects a callback.')
    }

    const flushMode = subscribeOptions.flush ?? 'sync'
    const onError =
      subscribeOptions.onError ??
      ((error: unknown) => reportError(error, '$subscribe subscriber'))
    const handleError = (error: unknown): void => {
      try {
        onError(error)
      } catch (handlerError) {
        reportError(handlerError, '$subscribe onError')
      }
    }

    const select = (): unknown => {
      if (typeof subscribeOptions.selector === 'function') {
        return subscribeOptions.selector(state as unknown as StoreState<T>)
      }
      if (subscribeOptions.paths !== undefined) {
        const selected: Record<string, unknown> = {}
        for (const path of subscribeOptions.paths) {
          selected[path] = getByPath(state, path)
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
    let checking = false
    let recheckRuns = 0

    const notify = (): void => {
      const oldValue = previous
      previous = latest
      const epoch = getMutationEpoch()
      untracked(() => {
        try {
          callback(latest, oldValue)
        } catch (error) {
          handleError(error)
        }
      })
      if (getMutationEpoch() !== epoch) scheduleRecheck()
    }

    const deliver = (): void => {
      if (deepEqual(latest, previous)) {
        previous = latest
        return
      }
      notify()
    }

    const scheduleRecheck = (): void => {
      if (checking) return
      if (recheckRuns >= 100) {
        warn('$subscribe() re-entered too many times.')
        return
      }
      checking = true
      queueTask(() => {
        checking = false
        if (stopped) return
        recheckRuns++
        let next: unknown
        try {
          next = untracked(() => snapshot(select()))
        } catch (error) {
          handleError(error)
          return
        }
        if (deepEqual(next, latest)) return
        latest = next
        deliver()
      })
    }

    const stop = effect(() => {
      if (stopped) return
      recheckRuns = 0
      try {
        const next = snapshot(select())
        if (first) {
          first = false
          previous = next
          latest = next
          if (subscribeOptions.immediate) {
            const epoch = getMutationEpoch()
            untracked(() => {
              try {
                callback(next, undefined)
              } catch (error) {
                handleError(error)
              }
            })
            if (getMutationEpoch() !== epoch) scheduleRecheck()
          }
          return
        }

        latest = next
        if (flushMode === 'sync') {
          deliver()
          return
        }

        if (pending) return
        pending = true
        queueTask(() => {
          pending = false
          if (stopped) return
          deliver()
        })
      } catch (error) {
        // A selector may throw or `snapshot()` may reject the selected value.
        // Treat the failed run as past the initial baseline so the next valid
        // snapshot is still delivered to the subscriber.
        first = false
        handleError(error)
      }
    })

    const disposeSubscription = (): void => {
      if (stopped) return
      stopped = true
      stop()
    }
    return disposeSubscription
  }

  const specials: Record<string, unknown> = {
    $state: state,
    $subscribe: subscribe,
  }

  store = new Proxy(Object.create(null) as Store<T>, {
    get(target, key, receiver) {
      if (typeof key === 'string' && SPECIAL_KEYS.has(key)) return specials[key]
      if (typeof key === 'symbol') return Reflect.get(target, key, receiver)

      const getter = getters.get(key)
      if (getter !== undefined) {
        const value = getter.value
        trackReactiveValue(value)
        return value
      }

      const actionDefinition = actions.get(key)
      if (actionDefinition !== undefined) {
        let storeAction = actionCache.get(key)
        if (storeAction === undefined) {
          storeAction = action((...args: unknown[]) =>
            actionDefinition.apply(undefined, args),
          )
          actionCache.set(key, storeAction)
        }
        return storeAction
      }

      const stateSignal = stateSignals.get(key)
      if (stateSignal !== undefined) {
        const value = stateSignal.value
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
      stateSignal.value = value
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
      if (typeof key === 'symbol') return undefined
      if (SPECIAL_KEYS.has(key)) {
        return {
          configurable: true,
          enumerable: false,
          get() {
            return specials[key]
          },
        }
      }
      const writable = stateSignals.has(key)
      if (!writable && !getters.has(key) && !actions.has(key)) {
        return undefined
      }
      return {
        configurable: true,
        enumerable: true,
        get() {
          return (store as Record<PropertyKey, unknown>)[key]
        },
        set: writable
          ? (value: unknown) => {
              ;(store as Record<PropertyKey, unknown>)[key] = value
            }
          : undefined,
      }
    },
  })

  setStoreMeta(store, {
    getterKeys: [...getters.keys()],
    actionKeys: [...actions.keys()],
  })

  return store
}
