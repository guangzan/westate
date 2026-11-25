import { deepEqual } from './equal'
import { reportError, warn } from './env'
import { getByPath, setByPath } from './path'
import { effect, untrack, type EffectStop } from './reactivity'
import { snapshot } from './reactive'

export interface PersistStorage {
  get(key: string): string | null | undefined
  set(key: string, value: string): void
  remove?(key: string): void
}

export interface PersistOptions<S extends object> {
  /** Storage key. Namespace it, e.g. `"my-app/cart"`. */
  key: string
  /** Storage adapter. Defaults to `wx.*StorageSync`, then `localStorage`. */
  storage?: PersistStorage
  /** Persist only these paths. */
  paths?: readonly string[]
  /** Custom selector. Takes precedence over `paths`. */
  selector?: (store: S) => unknown
  /** Custom restore function. Takes precedence over automatic restoration. */
  apply?: (store: S, saved: unknown) => void
  /** Debounce delay in milliseconds. Default 100. */
  debounce?: number
  /** Schema version written to storage. Default 1. */
  version?: number
  /** Migrates old persisted data before it is applied. */
  migrate?: (saved: unknown, version: number | undefined) => unknown
  onError?: (error: unknown) => void
}

export interface PersistHandle {
  /** Stops syncing and flushes the pending write. */
  stop(): void
  /** Writes the latest snapshot immediately. */
  flush(): void
  /** Removes the persisted value. */
  clear(): void
}

interface Envelope {
  __westate__: 1
  v: number
  d: unknown
}

const memoryStorage = new Map<string, string>()

function getDefaultStorage(): PersistStorage {
  const g = globalThis as unknown as {
    wx?: {
      getStorageSync?: (key: string) => unknown
      setStorageSync?: (key: string, value: unknown) => void
      removeStorageSync?: (key: string) => void
    }
    localStorage?: {
      getItem(key: string): string | null
      setItem(key: string, value: string): void
      removeItem(key: string): void
    }
  }

  if (g.wx?.getStorageSync && g.wx.setStorageSync) {
    return {
      get: (key) => g.wx!.getStorageSync!(key) as string | null | undefined,
      set: (key, value) => g.wx!.setStorageSync!(key, value),
      remove: (key) => g.wx!.removeStorageSync?.(key),
    }
  }

  if (g.localStorage) {
    return {
      get: (key) => g.localStorage!.getItem(key),
      set: (key, value) => g.localStorage!.setItem(key, value),
      remove: (key) => g.localStorage!.removeItem(key),
    }
  }

  return {
    get: (key) => memoryStorage.get(key) ?? null,
    set: (key, value) => {
      memoryStorage.set(key, value)
    },
    remove: (key) => {
      memoryStorage.delete(key)
    },
  }
}

function restore<S extends object>(
  store: S,
  saved: unknown,
  options: PersistOptions<S>,
): void {
  if (options.apply) {
    options.apply(store, saved)
    return
  }

  if (options.paths !== undefined) {
    if (saved === null || typeof saved !== 'object') return
    for (const path of options.paths) {
      if (Object.prototype.hasOwnProperty.call(saved, path)) {
        setByPath(store, path, (saved as Record<string, unknown>)[path])
      }
    }
    return
  }

  if (saved === null || typeof saved !== 'object' || Array.isArray(saved)) {
    warn('persistStore(): saved data is not an object; skipping restore.')
    return
  }

  const patch = (store as { $patch?: (value: Record<string, unknown>) => void })
    .$patch
  if (typeof patch === 'function') {
    patch.call(store, saved as Record<string, unknown>)
    return
  }

  for (const key of Object.keys(saved)) {
    ;(store as Record<string, unknown>)[key] = (
      saved as Record<string, unknown>
    )[key]
  }
}

function readEnvelope(raw: unknown): Envelope | undefined {
  if (typeof raw !== 'string' || raw === '') return undefined
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return undefined
  }
  if (
    parsed !== null &&
    typeof parsed === 'object' &&
    (parsed as Envelope).__westate__ === 1 &&
    'd' in (parsed as object)
  ) {
    return parsed as Envelope
  }
  // Legacy: a bare state object.
  return { __westate__: 1, v: 0, d: parsed }
}

/**
 * Persists a store to mini-program storage.
 *
 * ```ts
 * persistStore(cart, { key: 'cart', paths: ['items'] })
 * ```
 *
 * Restoration happens synchronously when this function is called, so create
 * the store (and apply persistence) before pages are registered.
 */
export function persistStore<S extends object>(
  store: S,
  options: PersistOptions<S>,
): PersistHandle {
  if (!options || typeof options.key !== 'string') {
    throw new TypeError('[westate] persistStore() requires a string `key`.')
  }

  const storage = options.storage ?? getDefaultStorage()
  const version = options.version ?? 1
  const debounce = options.debounce ?? 100
  const onError =
    options.onError ?? ((error: unknown) => reportError(error, 'persistStore'))

  const read = (): unknown => {
    if (options.selector) return options.selector(store)
    if (options.paths) {
      const selected: Record<string, unknown> = {}
      for (const path of options.paths) selected[path] = getByPath(store, path)
      return selected
    }
    return ((store as { $state?: unknown }).$state ?? store) as unknown
  }

  const write = (value: unknown): void => {
    const envelope: Envelope = {
      __westate__: 1,
      v: version,
      d: value,
    }
    try {
      storage.set(options.key, JSON.stringify(envelope))
    } catch (error) {
      onError(error)
    }
  }

  // Restore before subscribing so the restored state is the baseline.
  let envelope: Envelope | undefined
  try {
    envelope = readEnvelope(storage.get(options.key))
  } catch (error) {
    onError(error)
  }

  if (envelope !== undefined) {
    try {
      const saved = options.migrate
        ? options.migrate(envelope.d, envelope.v)
        : envelope.d
      restore(store, saved, options)
    } catch (error) {
      onError(error)
    }
  }

  let latest: unknown
  let hasLatest = false
  let timer: ReturnType<typeof setTimeout> | undefined
  let stopped = false

  const flush = (): void => {
    if (timer !== undefined) {
      clearTimeout(timer)
      timer = undefined
    }
    if (hasLatest) write(latest)
  }

  const scheduleWrite = (): void => {
    if (stopped) return
    if (debounce <= 0) {
      flush()
      return
    }
    if (timer !== undefined) clearTimeout(timer)
    timer = setTimeout(() => {
      timer = undefined
      flush()
    }, debounce)
  }

  let first = true
  const stopEffect: EffectStop = effect(() => {
    let next: unknown
    try {
      next = snapshot(read())
    } catch (error) {
      // A selector may throw, and `snapshot()` rejects functions, symbols,
      // BigInt and cycles. Report the failure instead of letting it escape the
      // effect, and drop the baseline so the next valid snapshot is written.
      first = false
      onError(error)
      return
    }
    if (first) {
      first = false
      latest = next
      hasLatest = true
      return
    }
    if (hasLatest && deepEqual(next, latest)) return
    latest = next
    hasLatest = true
    scheduleWrite()
  })

  return {
    stop(): void {
      if (stopped) return
      stopped = true
      stopEffect()
      untrack(flush)
    },
    flush,
    clear(): void {
      if (timer !== undefined) {
        clearTimeout(timer)
        timer = undefined
      }
      latest = undefined
      hasLatest = false
      try {
        if (storage.remove) storage.remove(options.key)
        else storage.set(options.key, '')
      } catch (error) {
        onError(error)
      }
    },
  }
}
