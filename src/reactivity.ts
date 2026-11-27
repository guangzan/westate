import {
  computed as alienComputed,
  effect as alienEffect,
  endBatch as alienEndBatch,
  setActiveSub as alienSetActiveSub,
  signal as alienSignal,
  startBatch as alienStartBatch,
} from 'alien-signals'
import { getAlienRuntime, type AlienRuntime } from './shared'

/** A writable alien-signals signal. */
export interface Signal<T> {
  (): T
  (value: T): void
}

/** A readonly alien-signals computed value. */
export type Computed<T> = () => T

/** Stops an effect or an effect scope. */
export type EffectStop = () => void

const runtime = getAlienRuntime({
  signal: alienSignal as AlienRuntime['signal'],
  computed: alienComputed as AlienRuntime['computed'],
  effect: alienEffect as AlienRuntime['effect'],
  startBatch: alienStartBatch,
  endBatch: alienEndBatch,
  setActiveSub: alienSetActiveSub as AlienRuntime['setActiveSub'],
})

const rawSignal = runtime.signal as (value: unknown) => (...args: unknown[]) => unknown
const rawComputed = runtime.computed as (
  getter: (previousValue?: unknown) => unknown,
) => () => unknown

// alien-signals compares signal values with `!==`, which treats +0 and -0 as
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
  <T>(): Signal<T | undefined>
  <T>(initialValue: T): Signal<T>
} = ((...args: unknown[]) => {
  const raw = rawSignal(encodeValue(args[0]))
  return ((...next: unknown[]) => {
    if (next.length === 0) return decodeValue(raw())
    raw(encodeValue(next[0]))
  }) as Signal<unknown>
}) as never

export const computed: <T>(getter: (previousValue?: T) => T) => Computed<T> = ((
  getter: (previousValue?: unknown) => unknown,
) => {
  const value = rawComputed((previousValue) =>
    encodeValue(getter(decodeValue(previousValue))),
  )
  return (() => decodeValue(value())) as Computed<unknown>
}) as never

export const effect: (fn: () => void | EffectStop) => EffectStop =
  runtime.effect as (fn: () => void | EffectStop) => EffectStop

/**
 * Runs `fn` while batching signal writes. Effects are flushed once after the
 * outermost batch ends.
 */
export function batch<T>(fn: () => T): T {
  runtime.startBatch()
  try {
    return fn()
  } finally {
    runtime.endBatch()
  }
}

/**
 * Runs `fn` without tracking any signal reads into the current effect.
 */
export function untrack<T>(fn: () => T): T {
  const previous = runtime.setActiveSub(undefined)
  try {
    return fn()
  } finally {
    runtime.setActiveSub(previous)
  }
}
