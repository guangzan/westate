/**
 * Process-wide singleton state.
 *
 * Keeping the mutable state on the host global object makes duplicate copies
 * of this module (for example two bundled versions of the package in one app)
 * observe the same reactive node maps, scheduler queue and dev-mode flag.
 */
import type { ReactiveCore, RawSignal } from './core'

/** Narrow, internal view of a live page/component binding. */
export interface BindingRecord {
  readonly keys: readonly string[]
  readonly disposed: boolean
  flush(): void
  dispose(): void
}

export interface ReactiveNode {
  raw: Record<PropertyKey, unknown> | unknown[]
  proxy: object
  isArray: boolean
  version: number
  versionSignal: RawSignal<number>
  keyVersion: number
  keySignal: RawSignal<number>
  /** Per-property signals for plain objects. Arrays rely on `versionSignal`. */
  values: Map<PropertyKey, RawSignal<unknown>> | undefined
  /** Lazily-created computed values for accessor properties. */
  accessorValues: Map<PropertyKey, () => unknown> | undefined
  /** Invalidates accessor computeds when an accessor is redefined or removed. */
  accessorVersion: number
  accessorVersionSignal: RawSignal<number> | undefined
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
  /** Read-only views keyed by their reactive proxy. */
  readonlyViews: WeakMap<object, object>
  /** The reactive proxy behind each read-only view. */
  readonlySources: WeakMap<object, object>
  /** Writable `$state` proxies keyed by their store. */
  storeStates: WeakMap<object, object>
  /** `selectState()` markers mapped to their reader closures. */
  selections: WeakMap<object, () => unknown>
  /** Markers awaiting a Page/Component registration in the current tick. */
  pendingSelections: Set<object>
  /** Whether a pending-marker check is already queued. */
  selectionCheckScheduled: boolean
  /** Incremented to invalidate a previously queued pending-marker check. */
  selectionCheckGeneration: number
  /** Cached store action functions, used to recognize explicit action refs. */
  storeActions: WeakSet<Function>
  /** Instances bound by a `selectState` lifecycle, with their source maps. */
  selectionSources: WeakMap<object, object>
  /** `selectState()` sources contributed by each wrapped Behavior. */
  behaviorSources: WeakMap<object, Record<string, () => unknown>>
  /** Whether this app has ever called `selectState()`. */
  selectionUsed: boolean
  bindings: WeakMap<object, BindingRecord>
  taskQueue: Array<() => void>
  taskScheduled: boolean
  devMode: boolean
  /**
   * Reactive runtime shared between duplicate copies of xinhao. Signal and
   * effect functions carry the backend's module-local dependency graph, so
   * sharing only the node maps is not enough.
   */
  reactiveCore?: ReactiveCore
}

const KEY = Symbol.for('xinhao.shared.v1')

let cachedHost: Record<PropertyKey, unknown> | undefined
let localShared: SharedState | undefined

/**
 * Resolves the host global object without assuming `globalThis` exists.
 * Some older mini-program base libraries do not expose `globalThis`.
 */
/** @internal Test helper: clears the cached host resolution. */
export function resetHostCache(): void {
  cachedHost = undefined
}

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
      if (
        resolved !== null &&
        (typeof resolved === 'object' || typeof resolved === 'function')
      ) {
        cachedHost = resolved as Record<PropertyKey, unknown>
      } else {
        cachedHost = {}
      }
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
    readonlyViews: new WeakMap(),
    readonlySources: new WeakMap(),
    storeStates: new WeakMap(),
    selections: new WeakMap(),
    pendingSelections: new Set(),
    selectionCheckScheduled: false,
    selectionCheckGeneration: 0,
    storeActions: new WeakSet(),
    selectionSources: new WeakMap(),
    behaviorSources: new WeakMap(),
    selectionUsed: false,
    bindings: new WeakMap(),
    taskQueue: [],
    taskScheduled: false,
    devMode: false,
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
 * Returns the one reactive runtime shared by every xinhao copy on this host.
 * `fallback` is only installed by the first copy to initialise.
 */
export function getReactiveCore(fallback: ReactiveCore): ReactiveCore {
  const shared = getShared()
  return (shared.reactiveCore ??= fallback)
}
