import {
  computed as alienComputed,
  effect as alienEffect,
  endBatch as alienEndBatch,
  setActiveSub,
  signal as alienSignal,
  startBatch as alienStartBatch,
} from 'alien-signals'

/** A writable alien-signals signal. */
export interface Signal<T> {
  (): T
  (value: T): void
}

/** A readonly alien-signals computed value. */
export type Computed<T> = () => T

/** Stops an effect or an effect scope. */
export type EffectStop = () => void

export const signal: {
  <T>(): Signal<T | undefined>
  <T>(initialValue: T): Signal<T>
} = alienSignal as never

export const computed: <T>(getter: (previousValue?: T) => T) => Computed<T> =
  alienComputed

export const effect: (fn: () => void | EffectStop) => EffectStop = alienEffect

/**
 * Runs `fn` while batching signal writes. Effects are flushed once after the
 * outermost batch ends.
 */
export function batch<T>(fn: () => T): T {
  alienStartBatch()
  try {
    return fn()
  } finally {
    alienEndBatch()
  }
}

/**
 * Runs `fn` without tracking any signal reads into the current effect.
 */
export function untrack<T>(fn: () => T): T {
  const previous = setActiveSub(undefined)
  try {
    return fn()
  } finally {
    setActiveSub(previous)
  }
}
