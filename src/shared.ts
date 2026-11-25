/**
 * Process-wide singleton state.
 *
 * The package ships three independently bundled entries (`index`, `advanced`
 * and `persist`). Without a shared registry each entry would carry its own
 * reactive node maps, scheduler queue and dev-mode flag, so an effect created
 * by one entry would be invisible to the others. Keeping the mutable state on
 * `globalThis` makes every entry (and any duplicated copy of this module)
 * observe the same runtime.
 */
import type { StoreMeta } from './meta'
import type { Signal } from './reactivity'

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
  /** Accessor properties are invoked with the proxy as `this`. */
  accessors: Set<PropertyKey> | undefined
  /** When set, only these keys may be written; other keys are ignored. */
  lockedKeys: Set<PropertyKey> | undefined
}

export interface SharedState {
  proxyNode: WeakMap<object, ReactiveNode>
  rawNode: WeakMap<object, ReactiveNode>
  markedRaw: WeakSet<object>
  storeMeta: WeakMap<object, StoreMeta>
  taskQueue: Array<() => void>
  taskScheduled: boolean
  devMode: boolean
}

const KEY = Symbol.for('westate.shared.v1')

export function getShared(): SharedState {
  const host = globalThis as unknown as Record<symbol, SharedState | undefined>
  let shared = host[KEY]
  if (shared === undefined) {
    shared = {
      proxyNode: new WeakMap(),
      rawNode: new WeakMap(),
      markedRaw: new WeakSet(),
      storeMeta: new WeakMap(),
      taskQueue: [],
      taskScheduled: false,
      devMode: false,
    }
    host[KEY] = shared
  }
  return shared
}
