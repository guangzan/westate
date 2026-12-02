import { alienCore } from './alien-core'
import type { EffectStop, RawComputed, RawSignal } from './core'
import { reportError } from './env'
import { getReactiveCore } from './shared'

export type { EffectStop, RawComputed, RawSignal } from './core'

/**
 * Internal, function-style wrappers over the active `ReactiveCore`.
 *
 * The public API (`src/signals.ts`) exposes object-shaped signals with a
 * `.value` property, matching Preact Signals. The proxy graph and the binding
 * layer read and write raw signals on hot paths, so they keep the cheaper
 * callable form.
 */

const core = getReactiveCore(alienCore)

// The core compares signal values with `!==`, which treats +0 and -0 as
// equal. A singleton box keeps the two values distinct without allocating on
// every write.
const NEGATIVE_ZERO = Object.freeze({ negativeZero: true })

function encodeValue(value: unknown): unknown {
  return Object.is(value, -0) ? NEGATIVE_ZERO : value
}

function decodeValue(value: unknown): unknown {
  return value === NEGATIVE_ZERO ? -0 : value
}

export const signal: {
  <T>(): RawSignal<T | undefined>
  <T>(initialValue: T): RawSignal<T>
} = ((...args: unknown[]) => {
  const raw = core.signal(encodeValue(args[0]))
  return ((...next: unknown[]) => {
    if (next.length === 0) return decodeValue(raw())
    raw(encodeValue(next[0]))
  }) as RawSignal<unknown>
}) as never

export const computed: <T>(getter: (previousValue?: T) => T) => RawComputed<T> = ((
  getter: (previousValue?: unknown) => unknown,
) => {
  const value = core.computed<unknown>((previousValue) =>
    encodeValue(getter(decodeValue(previousValue))),
  )
  return (() => decodeValue(value())) as RawComputed<unknown>
}) as never

/**
 * Runs `fn`, re-running it whenever a signal it read changes.
 *
 * An exception thrown by `fn` is reported and contained: letting it escape
 * would abort the current flush, so every effect queued after it would miss
 * this notification, and the write that triggered the flush would throw at
 * the caller's assignment.
 */
export const effect: (fn: () => void | EffectStop) => EffectStop = (fn) => {
  if (typeof fn !== 'function') {
    throw new TypeError('[westate] effect() expects a function.')
  }
  return core.effect(() => {
    try {
      return fn()
    } catch (error) {
      reportError(error, 'effect')
      return undefined
    }
  })
}

/**
 * Runs `fn` while batching signal writes. Effects are flushed once after the
 * outermost batch ends.
 */
export function batch<T>(fn: () => T): T {
  core.startBatch()
  try {
    return fn()
  } finally {
    core.endBatch()
  }
}

/**
 * Runs `fn` without tracking any signal reads into the current effect.
 */
export function untracked<T>(fn: () => T): T {
  const previous = core.setActiveSub(undefined)
  try {
    return fn()
  } finally {
    core.setActiveSub(previous)
  }
}

/**
 * Wraps `fn` so it runs batched and untracked: writes are committed once when
 * the call returns, and reads do not subscribe the calling effect.
 */
export function action<F extends (...args: any[]) => any>(fn: F): F {
  if (typeof fn !== 'function') {
    throw new TypeError('[westate] action() expects a function.')
  }
  const wrapped = function (this: unknown, ...args: unknown[]): unknown {
    return batch(() => untracked(() => fn.apply(this, args)))
  }
  return wrapped as F
}
