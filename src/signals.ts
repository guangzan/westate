import { isPlainObject } from './equal'
import { reportError } from './env'
import {
  computed as rawComputed,
  effect,
  signal as rawSignal,
  untracked,
  type RawComputed,
  type RawSignal,
} from './reactivity'
import { reactive } from './reactive'
import { bumpMutationEpoch } from './shared'

/** Brand attached to `signal()` results. */
export const SIGNAL_BRAND = Symbol.for('westate.signal')
/** Brand attached to `computed()` results. */
export const COMPUTED_BRAND = Symbol.for('westate.computed')

/**
 * A readonly derived value. Mirrors Preact Signals' `ReadonlySignal`:
 * the current value is read through `.value`, without a subscription.
 */
export interface ReadonlySignal<T> {
  readonly value: T
  /** Reads the current value without creating a dependency. */
  peek(): T
  /** Runs `fn` with the current value and on every change; returns a stop. */
  subscribe(fn: (value: T) => void): () => void
  valueOf(): T
  toString(): string
  toJSON(): T
  readonly brand: string
}

/**
 * A writable state signal. Mirrors Preact Signals' `Signal`: assign
 * `.value` to write, read `.value` to subscribe the current effect.
 *
 * Plain objects and arrays are wrapped in a deep reactive proxy on creation
 * and on every write.
 */
export interface Signal<T> extends ReadonlySignal<T> {
  value: T
  readonly [SIGNAL_BRAND]: true
}

/** A readonly derived signal produced by `computed()`. */
export interface Computed<T> extends ReadonlySignal<T> {
  readonly [COMPUTED_BRAND]: true
}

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

/** Subscribes `fn` to `read`'s value; returns a stop function. */
function subscribeTo<T>(read: () => T, fn: (value: T) => void): () => void {
  if (typeof fn !== 'function') {
    throw new TypeError('[westate] signal.subscribe() expects a function.')
  }
  return effect(() => {
    const value = read()
    untracked(() => {
      try {
        fn(value)
      } catch (error) {
        reportError(error, 'signal.subscribe subscriber')
      }
    })
  })
}

class WritableSignal<T> implements Signal<T> {
  readonly brand = 'Signal'
  readonly [SIGNAL_BRAND] = true as const

  constructor(private readonly raw: RawSignal<unknown>) {}

  get value(): T {
    return this.raw() as T
  }

  set value(next: T) {
    const wrapped = toStateValue(next) as unknown
    if (Object.is(untracked(() => this.raw()), wrapped)) return
    this.raw(wrapped)
    bumpMutationEpoch()
  }

  peek(): T {
    return untracked(() => this.raw()) as T
  }

  subscribe(fn: (value: T) => void): () => void {
    return subscribeTo<T>(() => this.value, fn)
  }

  valueOf(): T {
    return this.value
  }

  toString(): string {
    return String(this.value)
  }

  toJSON(): T {
    return this.value
  }
}

class DerivedSignal<T> implements Computed<T> {
  readonly brand = 'Computed'
  readonly [COMPUTED_BRAND] = true as const

  constructor(private readonly raw: RawComputed<unknown>) {}

  get value(): T {
    return this.raw() as T
  }

  peek(): T {
    return untracked(() => this.raw()) as T
  }

  subscribe(fn: (value: T) => void): () => void {
    return subscribeTo<T>(() => this.value, fn)
  }

  valueOf(): T {
    return this.value
  }

  toString(): string {
    return String(this.value)
  }

  toJSON(): T {
    return this.value
  }
}

/**
 * Creates a writable signal.
 *
 * ```ts
 * const count = signal(0)
 * count.value // 0
 * count.value = 1
 * count.peek() // 1, without subscribing
 * ```
 */
export function signal<T>(): Signal<T | undefined>
export function signal<T>(initialValue: T): Signal<T>
export function signal<T>(...args: [] | [T]): Signal<T | undefined> {
  const initial = args.length === 0 ? undefined : toStateValue(args[0])
  return new WritableSignal<T | undefined>(rawSignal(initial))
}

/**
 * Creates a readonly derived signal. It is lazy and cached: reading `.value`
 * recomputes only when a dependency changed.
 *
 * ```ts
 * const double = computed(() => count.value * 2)
 * double.value // readonly
 * ```
 */
export function computed<T>(
  getter: (previousValue?: T) => T,
): Computed<T> {
  if (typeof getter !== 'function') {
    throw new TypeError('[westate] computed() expects a getter function.')
  }
  return new DerivedSignal<T>(rawComputed(getter))
}

/** @internal */
export function isSignalValue(value: unknown): value is Signal<unknown> {
  return (
    value !== null &&
    typeof value === 'object' &&
    (value as Record<PropertyKey, unknown>)[SIGNAL_BRAND] === true
  )
}

/** @internal */
export function isComputedValue(value: unknown): value is Computed<unknown> {
  return (
    value !== null &&
    typeof value === 'object' &&
    (value as Record<PropertyKey, unknown>)[COMPUTED_BRAND] === true
  )
}
