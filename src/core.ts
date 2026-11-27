/**
 * The reactive backend contract.
 *
 * Everything outside `src/alien-core.ts` depends only on this interface, so
 * swapping the underlying signal implementation means replacing one adapter
 * file rather than touching the proxy graph, binding layer or public API.
 *
 * The contract is intentionally primitive: scheduling (`batch`, `untracked`)
 * and equality normalization (`-0`) are westate concerns and live in
 * `src/reactivity.ts`.
 */

/** A writable signal in its callable, allocation-free form. */
export interface RawSignal<T> {
  (): T
  (value: T): void
}

/** A lazy, cached derived value in its callable form. */
export type RawComputed<T> = () => T

/** Stops an effect; calling it twice must be safe. */
export type EffectStop = () => void

/**
 * A minimal signal runtime. Implementations must:
 *
 * - compare values with `!==` (westate normalizes `-0` around this);
 * - let `effect` re-run on dependency changes and return a stop function;
 * - support nested `startBatch` / `endBatch` pairs with a single flush;
 * - treat `setActiveSub(undefined)` as "stop tracking reads" and return the
 *   previous subscriber so it can be restored.
 */
export interface ReactiveCore {
  signal<T>(initialValue: T): RawSignal<T>
  computed<T>(getter: (previousValue?: T) => T): RawComputed<T>
  effect(fn: () => void | EffectStop): EffectStop
  startBatch(): void
  endBatch(): void
  setActiveSub(sub: unknown): unknown
}