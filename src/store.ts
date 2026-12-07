import { isUnsafeKey } from './binding'
import { isPlainObject } from './equal'
import { action } from './reactivity'
import {
  lockReactiveKeys,
  reactive,
  readonlyError,
  readonlyView,
  trackReactiveValue,
} from './reactive'
import { registerStoreAction } from './selection'
import { getShared } from './shared'
import {
  isComputedValue,
  isSignalValue,
  type Computed,
  type Signal,
} from './signals'

export type AnyFunction = (...args: any[]) => any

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

type BuiltinObject =
  | Date
  | RegExp
  | Error
  | Map<any, any>
  | Set<any>
  | WeakMap<any, any>
  | WeakSet<any>
  | Promise<any>

/** Recursively marks every property readonly; arrays become `readonly`. */
export type DeepReadonly<T> = T extends (...args: any[]) => any
  ? T
  : T extends BuiltinObject
    ? T
    : T extends readonly (infer U)[]
      ? readonly DeepReadonly<U>[]
      : T extends object
        ? { readonly [K in keyof T]: DeepReadonly<T[K]> }
        : T

/** Recursively removes `readonly`; used by persistence `apply`. */
export type DeepWritable<T> = T extends (...args: any[]) => any
  ? T
  : T extends BuiltinObject
    ? T
    : T extends readonly (infer U)[]
      ? DeepWritable<U>[]
      : T extends object
        ? { -readonly [K in keyof T]: DeepWritable<T[K]> }
        : T

export type StoreState<T> = {
  readonly [K in StateKeys<T>]: DeepReadonly<UnwrapStoreValue<T[K]>>
}

export type StoreGetters<T> = {
  readonly [K in GetterKeys<T>]: DeepReadonly<UnwrapStoreValue<T[K]>>
}

export type StoreActions<T> = {
  [K in ActionKeys<T>]: T[K]
}

export interface StoreBase<T extends object> {
  readonly $state: StoreState<T>
}

export type Store<T extends object> = StoreState<T> &
  StoreGetters<T> &
  StoreActions<T> &
  StoreBase<T>

const SPECIAL_KEYS = new Set<string>(['$state'])

function assertKey(key: string): void {
  if (key.startsWith('$')) {
    throw new TypeError(`[xinhao] Store cannot use reserved key "${key}".`)
  }
  if (isUnsafeKey(key)) {
    throw new TypeError(
      `[xinhao] Store key "${key}" is not a valid top-level name.`,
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
      '[xinhao] defineStore(setup) requires a setup function.',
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
      '[xinhao] defineStore() setup must return a plain object.',
    )
  }

  const stateSignals = new Map<string, Signal<unknown>>()
  const getters = new Map<string, Computed<unknown>>()
  const actions = new Map<string, AnyFunction>()

  for (const key of Reflect.ownKeys(definition)) {
    if (typeof key !== 'string') {
      throw new TypeError(
        '[xinhao] defineStore() setup cannot return symbol keys.',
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
        `[xinhao] Store member "${key}" must be a signal(), computed() or a function.`,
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

  const specials: Record<string, unknown> = {
    $state: readonlyView(state),
  }

  store = new Proxy(Object.create(null) as Store<T>, {
    get(target, key, receiver) {
      if (typeof key === 'string' && SPECIAL_KEYS.has(key)) return specials[key]
      if (typeof key === 'symbol') return Reflect.get(target, key, receiver)

      const getter = getters.get(key)
      if (getter !== undefined) {
        const value = getter.value
        trackReactiveValue(value)
        return readonlyView(value)
      }

      const actionDefinition = actions.get(key)
      if (actionDefinition !== undefined) {
        let storeAction = actionCache.get(key)
        if (storeAction === undefined) {
          storeAction = action((...args: unknown[]) =>
            actionDefinition.apply(undefined, args),
          )
          actionCache.set(key, storeAction)
          registerStoreAction(storeAction)
        }
        return storeAction
      }

      const stateSignal = stateSignals.get(key)
      if (stateSignal !== undefined) {
        const value = stateSignal.value
        trackReactiveValue(value)
        return readonlyView(value)
      }

      return undefined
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
      /* v8 ignore next -- the store proxy target is always empty */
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
      if (!stateSignals.has(key) && !getters.has(key) && !actions.has(key)) {
        return undefined
      }
      return {
        configurable: true,
        enumerable: true,
        get() {
          return (store as Record<PropertyKey, unknown>)[key]
        },
      }
    },
  })

  getShared().storeStates.set(store, state)

  return store
}
