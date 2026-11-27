import { isPlainObject } from './equal'
import {
  computed as alienComputed,
  signal as alienSignal,
  untrack,
} from './reactivity'
import { reactive } from './reactive'
import { bumpMutationEpoch } from './shared'

/** Brand attached to `signal()` results. */
export const SIGNAL_BRAND = Symbol.for('westate.signal')
/** Brand attached to `computed()` results. */
export const COMPUTED_BRAND = Symbol.for('westate.computed')

/** A writable state signal. Values are deeply reactive for plain objects. */
export interface Signal<T> {
  (): T
  (value: T): void
  readonly [SIGNAL_BRAND]: true
}

/** A readonly derived value. */
export type Computed<T> = (() => T) & { readonly [COMPUTED_BRAND]: true }

function toStateValue(value: unknown): unknown {
  if (
    value !== null &&
    typeof value === 'object' &&
    (Array.isArray(value) || isPlainObject(value))
  ) {
    return reactive(value)
  }
  return value
}

/**
 * Creates a state signal. Plain objects and arrays are wrapped with
 * `reactive()` on creation and on every write; other objects (`Date`, `Map`,
 * `Set`, class instances) are stored as-is.
 */
export function signal<T>(): Signal<T | undefined>
export function signal<T>(initialValue: T): Signal<T>
export function signal<T>(...args: [] | [T]): Signal<T | undefined> {
  const initial =
    args.length === 0 ? undefined : toStateValue(args[0])
  const raw = alienSignal(initial)
  const wrapped = ((...next: unknown[]) => {
    if (next.length === 0) return raw()
    const value = toStateValue(next[0])
    if (Object.is(untrack(raw), value)) return
    raw(value)
    bumpMutationEpoch()
  }) as Signal<T | undefined>
  Object.defineProperty(wrapped, SIGNAL_BRAND, { value: true })
  return wrapped
}

/**
 * Creates a readonly derived value. The result is branded so `defineStore()`
 * can distinguish getters from zero-argument actions.
 */
export function computed<T>(
  getter: (previousValue?: T) => T,
): Computed<T> {
  const value = alienComputed(getter)
  const wrapped = (() => value()) as Computed<T>
  Object.defineProperty(wrapped, COMPUTED_BRAND, { value: true })
  return wrapped
}

/** @internal */
export function isSignalValue(value: unknown): value is Signal<unknown> {
  return (
    typeof value === 'function' &&
    (value as unknown as Record<PropertyKey, unknown>)[SIGNAL_BRAND] === true
  )
}

/** @internal */
export function isComputedValue(value: unknown): value is Computed<unknown> {
  return (
    typeof value === 'function' &&
    (value as unknown as Record<PropertyKey, unknown>)[COMPUTED_BRAND] === true
  )
}
