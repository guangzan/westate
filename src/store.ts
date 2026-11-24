import { deepEqual } from './equal'
import { isDevMode, reportError, warn } from './env'
import { getByPath } from './path'
import { setStoreMeta } from './meta'
import { batch, computed, effect, untrack, type EffectStop } from './reactivity'
import { reactive, snapshot } from './reactive'
import { queueTask } from './scheduler'

export type AnyFunction = (...args: any[]) => any
export type StateRecord = Record<string, any>
export type GettersDefinition = Record<string, AnyFunction>
export type ActionsDefinition = Record<string, AnyFunction>

/** Resolved return types of getter definitions. */
export type GetterValues<G extends GettersDefinition> = {
  readonly [K in keyof G]: G[K] extends (...args: any[]) => infer R ? R : never
}

/** Actions with their original parameter and return types. */
export type BoundActions<A extends ActionsDefinition> = {
  [K in keyof A]: A[K] extends (...args: infer P) => infer R
    ? (...args: P) => R
    : never
}

export type StoreSubscriber = (value: any, previous: any) => void

export interface SubscribeOptions {
  /** Subscribe to specific paths instead of the whole state tree. */
  paths?: readonly string[]
  /** Custom selector. Takes precedence over `paths`. */
  selector?: (store: any) => any
  /** Call the subscriber synchronously with the initial value. */
  immediate?: boolean
  /**
   * `sync` (default) invokes the subscriber when the state changes.
   * `post` coalesces changes into the next microtask.
   */
  flush?: 'sync' | 'post'
  onError?: (error: unknown) => void
}

export interface StoreBase<S extends StateRecord> {
  readonly $state: S
  readonly $disposed: boolean
  $patch(partial: Partial<S> | ((state: S) => void)): void
  $reset(): void
  $subscribe(callback: StoreSubscriber, options?: SubscribeOptions): EffectStop
  $dispose(): void
}

export type Store<
  S extends StateRecord,
  G extends GettersDefinition = {},
  A extends ActionsDefinition = {},
> = S & GetterValues<G> & BoundActions<A> & StoreBase<S>

export type GettersFor<S extends StateRecord> = Record<
  string,
  (state: S) => any
>

export interface DefineStoreOptions<
  S extends StateRecord,
  G extends GettersFor<S> = {},
  A extends ActionsDefinition = {},
> {
  state: () => S
  getters?: G & GettersFor<S> & ThisType<Store<S, G, A>>
  actions?: A & ThisType<Store<S, G, A>>
}

const SPECIAL_KEYS = new Set<string>([
  '$state',
  '$patch',
  '$reset',
  '$subscribe',
  '$dispose',
  '$disposed',
])

/**
 * Defines a signal-backed store.
 *
 * It is a singleton instance by design: import the store and use it anywhere.
 * Call `$dispose()` in tests or when the module is hot-replaced.
 */
export function defineStore<
  S extends StateRecord,
  G extends GettersFor<S> = {},
  A extends ActionsDefinition = {},
>(options: DefineStoreOptions<S, G, A>): Store<S, G, A> {
  if (!options || typeof options !== 'object' || typeof options.state !== 'function') {
    throw new TypeError(
      '[westate] defineStore() requires an options object with a state() factory.',
    )
  }

  const state = reactive(options.state())
  const getters = (options.getters ?? {}) as G
  const actions = (options.actions ?? {}) as A

  for (const key of Object.keys(getters)) {
    if (key.startsWith('$')) {
      throw new Error(
        `[westate] Store cannot use reserved getter name "${key}".`,
      )
    }
    if (key in state) {
      throw new Error(
        `[westate] Store has both state and getter named "${key}".`,
      )
    }
    if (Object.prototype.hasOwnProperty.call(actions, key)) {
      throw new Error(
        `[westate] Store has both a getter and an action named "${key}".`,
      )
    }
  }
  for (const key of Object.keys(actions)) {
    if (key.startsWith('$')) {
      throw new Error(
        `[westate] Store cannot use reserved action name "${key}".`,
      )
    }
    if (key in state) {
      throw new Error(
        `[westate] Store has both state and action named "${key}".`,
      )
    }
  }
  const initialSnapshot = snapshot(state)
  const getterCache = new Map<PropertyKey, () => unknown>()
  const actionCache = new Map<PropertyKey, AnyFunction>()
  const stops = new Set<EffectStop>()
  let disposed = false

  function patch(partial: Partial<S> | ((state: S) => void)): void {
    if (typeof partial === 'function') {
      batch(() => partial(state as S))
      return
    }
    if (partial === null || typeof partial !== 'object') {
      if (isDevMode()) warn('$patch() expects an object or a function.')
      return
    }
    batch(() => {
      for (const key of Object.keys(partial)) {
        if (key === '__proto__') {
          if (isDevMode()) warn('$patch() ignored a "__proto__" key.')
          continue
        }
        ;(state as StateRecord)[key] = (partial as StateRecord)[key]
      }
    })
  }

  function reset(): void {
    const initial = snapshot(initialSnapshot)
    batch(() => {
      for (const key of Object.keys(state)) {
        if (!Object.prototype.hasOwnProperty.call(initial, key)) {
          delete (state as StateRecord)[key]
        }
      }
      for (const key of Object.keys(initial)) {
        ;(state as StateRecord)[key] = initial[key]
      }
    })
  }

  function subscribe(
    callback: StoreSubscriber,
    subscribeOptions: SubscribeOptions = {},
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

  const specials: Record<PropertyKey, unknown> = {
    $state: state,
    $patch: patch,
    $reset: reset,
    $subscribe: subscribe,
    $dispose: dispose,
  }

  const store = new Proxy(Object.create(null) as Store<S, G, A>, {
    get(target, key, receiver) {
      if (key === '$disposed') return disposed
      if (typeof key === 'string' && SPECIAL_KEYS.has(key)) return specials[key]
      if (typeof key === 'symbol') return Reflect.get(target, key, receiver)

      if (Object.prototype.hasOwnProperty.call(getters, key)) {
        let getter = getterCache.get(key)
        if (getter === undefined) {
          const definition = getters[key as keyof G] as AnyFunction
          getter = computed(() => definition.call(store, state))
          getterCache.set(key, getter)
        }
        return getter()
      }

      if (Object.prototype.hasOwnProperty.call(actions, key)) {
        let action = actionCache.get(key)
        if (action === undefined) {
          const definition = actions[key as keyof A] as AnyFunction
          action = (...args: unknown[]) =>
            batch(() => definition.apply(store, args))
          actionCache.set(key, action)
        }
        return action
      }

      return (state as StateRecord)[key]
    },

    set(_target, key, value) {
      if (typeof key === 'symbol' || SPECIAL_KEYS.has(key)) {
        if (isDevMode()) warn(`Cannot assign to store.${String(key)}.`)
        return false
      }
      if (key === '__proto__') {
        if (isDevMode()) warn('Cannot assign to store.__proto__.')
        return false
      }
      if (
        Object.prototype.hasOwnProperty.call(getters, key) ||
        Object.prototype.hasOwnProperty.call(actions, key)
      ) {
        if (isDevMode()) {
          warn(`Cannot assign to getter or action "${String(key)}".`)
        }
        return false
      }
      ;(state as StateRecord)[key] = value
      return true
    },

    deleteProperty(_target, key) {
      if (isDevMode()) warn(`Cannot delete store.${String(key)}.`)
      return false
    },

    has(target, key) {
      if (typeof key === 'string' && SPECIAL_KEYS.has(key)) return true
      if (typeof key === 'symbol') return Reflect.has(target, key)
      return (
        Object.prototype.hasOwnProperty.call(getters, key) ||
        Object.prototype.hasOwnProperty.call(actions, key) ||
        key in state
      )
    },

    ownKeys(target) {
      const keys = new Set<string | symbol>([
        ...Reflect.ownKeys(state as object),
        ...Reflect.ownKeys(getters),
        ...Reflect.ownKeys(actions),
        ...SPECIAL_KEYS,
        ...Reflect.ownKeys(target),
      ])
      return [...keys]
    },

    getOwnPropertyDescriptor(target, key) {
      if (Reflect.getOwnPropertyDescriptor(target, key) !== undefined) {
        return Reflect.getOwnPropertyDescriptor(target, key)
      }
      return {
        configurable: true,
        enumerable: typeof key !== 'string' || !SPECIAL_KEYS.has(key),
      }
    },
  })

  setStoreMeta(store, {
    getterKeys: Object.keys(getters),
    actionKeys: Object.keys(actions),
  })

  return store
}
