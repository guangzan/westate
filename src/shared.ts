/**
 * Process-wide singleton state.
 *
 * Keeping the mutable state on the host global object makes duplicate copies
 * of this module (for example two bundled versions of the package in one app)
 * observe the same reactive node maps, scheduler queue and dev-mode flag.
 */
import type { StoreMeta } from './meta'
import type { Signal } from './reactivity'

/** Narrow, internal view of a live page/component binding. */
export interface BindingRecord {
  readonly keys: readonly string[]
  readonly disposed: boolean
  flush(): void
  dispose(): void
}

/**
 * The subset of the alien-signals runtime that must be shared between
 * duplicate copies of westate. Signal and effect functions carry the runtime's
 * module-local dependency graph, so sharing only the node maps is not enough.
 */
export interface AlienRuntime {
  signal(...args: unknown[]): unknown
  computed(getter: (...args: unknown[]) => unknown): () => unknown
  effect(fn: () => unknown): () => void
  startBatch(): void
  endBatch(): void
  setActiveSub(sub: unknown): unknown
}

export interface ReactiveNode {
  raw: Record<PropertyKey, unknown> | unknown[]
  proxy: object
  isArray: boolean
  version: number
  versionSignal: Signal<number>
  keyVersion: number
  keySignal: Signal<number>
  /** Per-property signals for plain objects. Arrays rely on `versionSignal`. */
  values: Map<PropertyKey, Signal<unknown>> | undefined
  /** Lazily-created computed values for accessor properties. */
  accessorValues: Map<PropertyKey, () => unknown> | undefined
  /** Invalidates accessor computeds when an accessor is redefined or removed. */
  accessorVersion: number
  accessorVersionSignal: Signal<number> | undefined
  /** Accessor properties are invoked with the proxy as `this`. */
  accessors: Set<PropertyKey> | undefined
  /** Cached instrumented array mutators, so method identity stays stable. */
  arrayMutators: Map<PropertyKey, (...args: unknown[]) => unknown> | undefined
  /** When set, only these keys may be written; other keys are ignored. */
  lockedKeys: Set<PropertyKey> | undefined
}

export interface SharedState {
  proxyNode: WeakMap<object, ReactiveNode>
  rawNode: WeakMap<object, ReactiveNode>
  markedRaw: WeakSet<object>
  storeMeta: WeakMap<object, StoreMeta>
  bindings: WeakMap<object, BindingRecord>
  taskQueue: Array<() => void>
  taskScheduled: boolean
  devMode: boolean
  /** Shared alien-signals runtime; whichever copy loads first provides it. */
  alienRuntime?: AlienRuntime
  /** Monotonic counter bumped on every observed state write. */
  mutationEpoch: number
}

const KEY = Symbol.for('westate.shared.v1')

let cachedHost: Record<PropertyKey, unknown> | undefined
let localShared: SharedState | undefined

/**
 * Resolves the host global object without assuming `globalThis` exists.
 * Some older mini-program base libraries do not expose `globalThis`.
 */
export function getHost(): Record<PropertyKey, unknown> {
  if (cachedHost !== undefined) return cachedHost
  if (typeof globalThis !== 'undefined') {
    cachedHost = globalThis as unknown as Record<PropertyKey, unknown>
  } else if (typeof global !== 'undefined') {
    cachedHost = global as unknown as Record<PropertyKey, unknown>
  } else if (typeof self !== 'undefined') {
    cachedHost = self as unknown as Record<PropertyKey, unknown>
  } else if (typeof window !== 'undefined') {
    cachedHost = window as unknown as Record<PropertyKey, unknown>
  } else {
    try {
      const resolved = Function('return this')() as unknown
      cachedHost =
        resolved !== null &&
        (typeof resolved === 'object' || typeof resolved === 'function')
          ? (resolved as Record<PropertyKey, unknown>)
          : {}
    } catch {
      cachedHost = {}
    }
  }
  return cachedHost
}

function createShared(): SharedState {
  return {
    proxyNode: new WeakMap(),
    rawNode: new WeakMap(),
    markedRaw: new WeakSet(),
    storeMeta: new WeakMap(),
    bindings: new WeakMap(),
    taskQueue: [],
    taskScheduled: false,
    devMode: false,
    mutationEpoch: 0,
  }
}

export function getShared(): SharedState {
  const host = getHost() as Record<symbol, SharedState | undefined>
  let shared = host[KEY]
  if (shared === undefined) {
    shared = localShared ?? createShared()
    localShared = shared
    try {
      host[KEY] = shared
    } catch {
      // A frozen/non-extensible host still works, but without cross-copy
      // sharing. Keep the module-local instance alive.
    }
  }
  return shared
}

/**
 * Returns the one alien-signals runtime shared by every westate copy on this
 * host. `fallback` is only installed by the first copy to initialise.
 */
export function getAlienRuntime(fallback: AlienRuntime): AlienRuntime {
  const shared = getShared()
  return (shared.alienRuntime ??= fallback)
}

/** Marks observable state as changed. Cheap enough for every write path. */
export function bumpMutationEpoch(): void {
  getShared().mutationEpoch++
}

/** Reads the current write counter. */
export function getMutationEpoch(): number {
  return getShared().mutationEpoch
}
