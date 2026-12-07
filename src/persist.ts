import { deepEqual, isDate, isPlainObject } from './equal'
import { reportError, warn } from './env'
import { getByPath, parsePath, setByPath } from './path'
import { batch, effect, type EffectStop } from './reactivity'
import { snapshot } from './reactive'
import { getHost, getShared } from './shared'
import type { DeepReadonly, DeepWritable } from './store'

/** A value that may be returned synchronously or asynchronously. */
export type MaybePromise<T> = T | PromiseLike<T>

export interface PersistStorage {
  get(key: string): MaybePromise<string | null | undefined>
  set(key: string, value: string): MaybePromise<void>
  remove?(key: string): MaybePromise<void>
}

type PersistState<S> = S extends { $state: infer State } ? State : S

type PersistRootKey<S extends object> = Extract<
  keyof PersistState<S>,
  string
>

/**
 * A state path accepted by `persistStore()`. The root key is checked against
 * the store's state; nested segments stay open because array indices are
 * runtime data.
 */
export type PersistPath<S extends object> =
  | PersistRootKey<S>
  | `${PersistRootKey<S>}.${string}`
  | `${PersistRootKey<S>}[${string}]`
  | `${PersistRootKey<S>}[${string}].${string}`

export interface PersistOptions<S extends object> {
  /** Storage key. Namespace it, e.g. `"my-app/cart"`. */
  key: string
  /**
   * Storage adapter. Defaults to `wx.*Storage`, then `wx.*StorageSync`,
   * then `localStorage`, then an in-memory map.
   */
  storage?: PersistStorage
  /** Persist only these paths. Root keys are checked against the state. */
  paths?: readonly PersistPath<S>[]
  /**
   * Custom selector over state only. Takes precedence over `paths` and must
   * return synchronously. Requires `apply`, because automatic restoration
   * only supports the whole state or `paths`.
   */
  selector?: (state: DeepReadonly<PersistState<S>>) => unknown
  /**
   * Custom restore function over state only. Takes precedence over automatic
   * restoration. This is the one place outside a store action where state may
   * be written; keep it to restoring saved data.
   */
  apply?: (
    state: DeepWritable<PersistState<S>>,
    saved: unknown,
  ) => MaybePromise<void>
  /** Debounce delay in milliseconds. Default 100. */
  debounce?: number
  /** Schema version written to storage. Default 1. */
  version?: number
  /** Migrates old persisted data before it is applied. */
  migrate?: (
    saved: unknown,
    version: number | undefined,
  ) => MaybePromise<unknown>
  onError?: (error: unknown) => void
}

export interface PersistHandle {
  /**
   * Whether saved data was read successfully (or there was nothing to read).
   * When restoration fails, automatic writes stay disabled until `clear()`.
   */
  readonly restored: boolean
  /** Stops syncing and flushes the pending write. */
  stop(): Promise<void>
  /** Writes the latest snapshot immediately. */
  flush(): Promise<void>
  /** Removes the persisted value and re-enables writes after a failed restore. */
  clear(): Promise<void>
}

interface Envelope {
  __xinhao__: 1
  v: number
  d: unknown
}

const TYPE_KEY = '__xinhao_type__'

function setRecordKey(
  target: Record<string, unknown>,
  key: string,
  value: unknown,
): void {
  if (key === '__proto__') {
    Object.defineProperty(target, key, {
      value,
      writable: true,
      enumerable: true,
      configurable: true,
    })
    return
  }
  target[key] = value
}

/**
 * Converts a snapshot into a JSON-safe tree without losing `undefined`,
 * non-finite numbers, `-0` or `Date`. Plain objects that already contain the
 * marker key are wrapped so user data cannot be mistaken for a tag.
 */
function encodePersistValue(value: unknown, path = 'root'): unknown {
  if (value === undefined) return { [TYPE_KEY]: 'undefined' }
  if (value === null) return null
  if (typeof value === 'string' || typeof value === 'boolean') return value
  if (typeof value === 'number') {
    if (Number.isNaN(value)) return { [TYPE_KEY]: 'number', value: 'NaN' }
    if (value === Infinity) {
      return { [TYPE_KEY]: 'number', value: 'Infinity' }
    }
    if (value === -Infinity) {
      return { [TYPE_KEY]: 'number', value: '-Infinity' }
    }
    if (Object.is(value, -0)) {
      return { [TYPE_KEY]: 'number', value: '-0' }
    }
    return value
  }
  if (isDate(value)) {
    // `toISOString()` throws a RangeError for invalid dates; encode them with a
    // null payload so one bad date cannot disable persistence entirely.
    return {
      [TYPE_KEY]: 'date',
      value: Number.isNaN(value.getTime()) ? null : value.toISOString(),
    }
  }
  if (Array.isArray(value)) {
    return value.map((item, index) =>
      encodePersistValue(item, `${path}[${index}]`),
    )
  }
  // `snapshot()` has already rejected non-plain values, so anything left is a
  // plain object.
  const record = value as Record<string, unknown>
  const entries: Array<[string, unknown]> = []
  for (const key of Object.keys(record)) {
    entries.push([
      key,
      encodePersistValue(record[key], path === 'root' ? key : `${path}.${key}`),
    ])
  }
  if (Object.prototype.hasOwnProperty.call(record, TYPE_KEY)) {
    return { [TYPE_KEY]: 'object', value: entries }
  }
  const output: Record<string, unknown> = {}
  for (const [key, item] of entries) setRecordKey(output, key, item)
  return output
}

function decodePersistValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => decodePersistValue(item))
  }
  if (!isPlainObject(value)) return value

  if (Object.prototype.hasOwnProperty.call(value, TYPE_KEY)) {
    const type = value[TYPE_KEY]
    if (type === 'undefined') return undefined
    if (type === 'date') {
      if (value.value === null) return new Date(Number.NaN)
      if (typeof value.value !== 'string') {
        throw new TypeError('[xinhao] Invalid persisted Date value.')
      }
      return new Date(value.value)
    }
    if (type === 'number') {
      const raw = value.value
      if (raw === 'NaN') return NaN
      if (raw === 'Infinity') return Infinity
      if (raw === '-Infinity') return -Infinity
      if (raw === '-0') return -0
      throw new TypeError('[xinhao] Invalid persisted number value.')
    }
    if (type === 'object') {
      if (!Array.isArray(value.value)) {
        throw new TypeError('[xinhao] Invalid persisted object value.')
      }
      const output: Record<string, unknown> = {}
      for (const entry of value.value) {
        if (
          !Array.isArray(entry) ||
          entry.length !== 2 ||
          typeof entry[0] !== 'string'
        ) {
          throw new TypeError('[xinhao] Invalid persisted object entry.')
        }
        setRecordKey(output, entry[0], decodePersistValue(entry[1]))
      }
      return output
    }
  }

  const output: Record<string, unknown> = {}
  for (const key of Object.keys(value)) {
    setRecordKey(output, key, decodePersistValue(value[key]))
  }
  return output
}

interface WxStorageApi {
  getStorage?: (options: Record<string, unknown>) => unknown
  setStorage?: (options: Record<string, unknown>) => unknown
  removeStorage?: (options: Record<string, unknown>) => unknown
  getStorageSync?: (key: string) => unknown
  setStorageSync?: (key: string, value: unknown) => void
  removeStorageSync?: (key: string) => void
}

const memoryStorage = new Map<string, string>()

function getState<S extends object>(store: S): PersistState<S> {
  return ((store as { $state?: unknown }).$state ?? store) as PersistState<S>
}

/**
 * Returns the writable state used by restoration. Stores expose a read-only
 * `$state`; the internal writable proxy is registered when they are defined.
 */
function getWritableState<S extends object>(
  store: S,
): DeepWritable<PersistState<S>> {
  const internal = getShared().storeStates.get(store as object)
  if (internal !== undefined) {
    return internal as DeepWritable<PersistState<S>>
  }
  return ((store as { $state?: unknown }).$state ??
    store) as DeepWritable<PersistState<S>>
}

function hasOwn(target: object, key: PropertyKey): boolean {
  return Object.prototype.hasOwnProperty.call(target, key)
}

function assertPathRoot(state: unknown, path: string): void {
  const segments = parsePath(path)
  if (segments.length === 0) {
    throw new TypeError(
      '[xinhao] persistStore(): `paths` cannot contain an empty path.',
    )
  }
  if (
    state === null ||
    (typeof state !== 'object' && typeof state !== 'function')
  ) {
    throw new TypeError(
      `[xinhao] persistStore(): cannot resolve path "${path}" on a non-object state.`,
    )
  }
  const root = segments[0]!
  if (!hasOwn(state as object, root)) {
    // Keep an effect subscribed to key additions so a later successful read
    // can recover instead of failing forever.
    void (state as Record<PropertyKey, unknown>)[root]
    throw new TypeError(
      `[xinhao] persistStore(): path "${path}" has no root key "${String(root)}" in state.`,
    )
  }
}

function validatePaths(store: object, paths: readonly string[]): void {
  const state = getState(store)
  for (const path of paths) assertPathRoot(state, path)
}

function isThenable(value: unknown): value is PromiseLike<unknown> {
  return (
    value !== null &&
    (typeof value === 'object' || typeof value === 'function') &&
    typeof (value as { then?: unknown }).then === 'function'
  )
}

function isStorageNotFound(error: unknown): boolean {
  if (error === null || typeof error !== 'object') return false
  const record = error as { errMsg?: unknown; message?: unknown }
  const message =
    typeof record.errMsg === 'string'
      ? record.errMsg
      : typeof record.message === 'string'
        ? record.message
        : ''
  return /not found/i.test(message)
}

function callWx<T>(
  api: (options: Record<string, unknown>) => unknown,
  options: Record<string, unknown>,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    let settled = false
    const succeed = (value: T): void => {
      if (settled) return
      settled = true
      resolve(value)
    }
    const fail = (error: unknown): void => {
      if (settled) return
      settled = true
      reject(error)
    }

    try {
      const result = api({
        ...options,
        success: succeed,
        fail,
      })
      if (isThenable(result)) {
        ;(result as PromiseLike<T>).then(succeed, fail)
      }
    } catch (error) {
      fail(error)
    }
  })
}

function createWxStorage(wx: WxStorageApi): PersistStorage | undefined {
  const getStorage = wx.getStorage
  const setStorage = wx.setStorage
  const removeStorage = wx.removeStorage
  if (getStorage && setStorage) {
    return {
      async get(key) {
        try {
          const result = await callWx<{ data?: unknown }>(getStorage, {
            key,
          })
          return result?.data as string | null | undefined
        } catch (error) {
          if (isStorageNotFound(error)) return null
          throw error
        }
      },
      async set(key, value) {
        await callWx(setStorage, { key, data: value })
      },
      remove: removeStorage
        ? async (key) => {
            try {
              await callWx(removeStorage, { key })
            } catch (error) {
              if (!isStorageNotFound(error)) throw error
            }
          }
        : undefined,
    }
  }

  if (wx.getStorageSync && wx.setStorageSync) {
    return {
      get: (key) => wx.getStorageSync!(key) as string | null | undefined,
      set: (key, value) => {
        wx.setStorageSync!(key, value)
      },
      remove: wx.removeStorageSync
        ? (key) => {
            wx.removeStorageSync!(key)
          }
        : undefined,
    }
  }

  return undefined
}

function getDefaultStorage(): PersistStorage {
  const g = getHost() as unknown as {
    wx?: WxStorageApi
    localStorage?: {
      getItem(key: string): string | null
      setItem(key: string, value: string): void
      removeItem(key: string): void
    }
  }
  const wxApi = g.wx
  const localStorageApi = g.localStorage

  if (wxApi) {
    const storage = createWxStorage(wxApi)
    if (storage) return storage
  }

  if (localStorageApi) {
    return {
      get: (key) => localStorageApi.getItem(key),
      set: (key, value) => localStorageApi.setItem(key, value),
      remove: (key) => localStorageApi.removeItem(key),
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

async function restore<S extends object>(
  store: S,
  saved: unknown,
  options: PersistOptions<S>,
): Promise<void> {
  if (options.apply) {
    await options.apply(getWritableState(store), saved)
    return
  }

  if (options.paths !== undefined) {
    if (saved === null || typeof saved !== 'object' || Array.isArray(saved)) {
      throw new TypeError(
        '[xinhao] persistStore(): saved data for `paths` is not an object.',
      )
    }
    const state = getWritableState(store)
    const pending: Array<{ path: string; value: unknown }> = []
    for (const path of options.paths!) {
      if (Object.prototype.hasOwnProperty.call(saved, path)) {
        assertPathRoot(state, path)
        pending.push({ path, value: (saved as Record<string, unknown>)[path] })
      }
    }

    // Restore is all-or-nothing: a path that cannot be written rolls back the
    // paths already applied, so state stays at its previous value instead of
    // keeping a half-restored mix when `handle.restored` is false.
    interface PathWrite {
      parent: Record<PropertyKey, unknown>
      leaf: string | number
      hadLeaf: boolean
      previous: unknown
    }
    const writes: PathWrite[] = []
    batch(() => {
      try {
        for (const { path, value } of pending) {
          const segments = parsePath(path)
          let parent: unknown = state
          for (let i = 0; i < segments.length - 1; i++) {
            if (parent === null || typeof parent !== 'object') {
              parent = undefined
              break
            }
            parent = (parent as Record<PropertyKey, unknown>)[segments[i]!]
          }
          if (parent === null || typeof parent !== 'object') {
            throw new TypeError(
              `[xinhao] persistStore(): path "${path}" could not be restored because an intermediate segment is missing or not an object in the current state.`,
            )
          }
          const target = parent as Record<PropertyKey, unknown>
          const leaf = segments[segments.length - 1]!
          writes.push({
            parent: target,
            leaf,
            hadLeaf: Object.prototype.hasOwnProperty.call(target, leaf),
            previous: target[leaf],
          })
          if (!setByPath(state, path, value, { create: false })) {
            throw new TypeError(
              `[xinhao] persistStore(): path "${path}" could not be restored because an intermediate segment is missing or not an object in the current state.`,
            )
          }
          if (!deepEqual(getByPath(state, path), value)) {
            throw new TypeError(
              `[xinhao] persistStore(): path "${path}" could not be restored.`,
            )
          }
        }
      } catch (error) {
        for (let i = writes.length - 1; i >= 0; i--) {
          const write = writes[i]!
          if (write.hadLeaf) write.parent[write.leaf] = write.previous
          else delete write.parent[write.leaf]
        }
        throw error
      }
    })
    return
  }

  if (saved === null || typeof saved !== 'object' || Array.isArray(saved)) {
    throw new TypeError(
      '[xinhao] persistStore(): saved data is not a state object.',
    )
  }

  const state = getWritableState(store)
  if (state !== null && typeof state === 'object') {
    const target = state as Record<string, unknown>
    batch(() => {
      for (const key of Object.keys(saved)) {
        if (key === '__proto__') {
          warn('persistStore(): ignored "__proto__" while restoring.')
          continue
        }
        if (!Object.prototype.hasOwnProperty.call(target, key)) {
          warn(
            `persistStore(): ignored unknown state key "${key}" while restoring.`,
          )
          continue
        }
        target[key] = (saved as Record<string, unknown>)[key]
      }
    })
    return
  }

  for (const key of Object.keys(saved)) {
    if (key === '__proto__') {
      warn('persistStore(): ignored "__proto__" while restoring.')
      continue
    }
    ;(store as Record<string, unknown>)[key] = (
      saved as Record<string, unknown>
    )[key]
  }
}

function readEnvelope(
  raw: unknown,
  onError: (error: unknown) => void,
): Envelope | undefined {
  if (raw === null || raw === undefined || raw === '') return undefined

  if (typeof raw !== 'string') {
    onError(
      new TypeError(
        '[xinhao] persistStore(): stored value is not a string.',
      ),
    )
    return undefined
  }

  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch (error) {
    onError(error)
    return undefined
  }

  if (
    parsed !== null &&
    typeof parsed === 'object' &&
    (parsed as Envelope).__xinhao__ === 1
  ) {
    if ('d' in (parsed as object)) return parsed as Envelope
    onError(
      new TypeError(
        '[xinhao] persistStore(): stored envelope is missing its data field.',
      ),
    )
    return undefined
  }

  onError(
    new TypeError(
      '[xinhao] persistStore(): stored value is not a xinhao envelope.',
    ),
  )
  return undefined
}

/**
 * Persists a store to mini-program storage.
 *
 * ```ts
 * const handle = await persistStore(cart, { key: 'cart', paths: ['items'] })
 * ```
 *
 * Restoration is asynchronous. Pages may render with initial state before
 * restoration completes; await this function before interaction if changes
 * made during the restore window must not be overwritten.
 */
export async function persistStore<S extends object>(
  store: S,
  options: PersistOptions<S>,
): Promise<PersistHandle> {
  if (
    store === null ||
    (typeof store !== 'object' && typeof store !== 'function')
  ) {
    throw new TypeError('[xinhao] persistStore() requires a store object.')
  }
  if (!options || typeof options.key !== 'string') {
    throw new TypeError('[xinhao] persistStore() requires a string `key`.')
  }
  if (options.paths !== undefined) {
    if (!Array.isArray(options.paths)) {
      throw new TypeError(
        '[xinhao] persistStore() `paths` must be an array of strings.',
      )
    }
    for (const path of options.paths) {
      if (typeof path !== 'string' || path === '') {
        throw new TypeError(
          '[xinhao] persistStore() `paths` must be an array of non-empty strings.',
        )
      }
    }
  }
  if (options.selector && !options.apply) {
    throw new TypeError(
      '[xinhao] persistStore() requires `apply` when `selector` is used; automatic restore only supports the whole state or `paths`.',
    )
  }

  const storage = options.storage ?? getDefaultStorage()
  const version = options.version ?? 1
  const debounce = options.debounce ?? 100
  const configuredOnError = options.onError

  const report = (error: unknown): void => {
    try {
      if (configuredOnError) configuredOnError(error)
      else reportError(error, 'persistStore')
    } catch (handlerError) {
      reportError(handlerError, 'persistStore onError')
    }
  }
  let restoreFailed = false
  const reportRestoreError = (error: unknown): void => {
    restoreFailed = true
    report(error)
  }

  if (options.paths !== undefined && !options.selector) {
    try {
      validatePaths(store, options.paths)
    } catch (error) {
      reportRestoreError(error)
    }
  }

  const read = (): unknown => {
    if (options.selector) {
      return options.selector(
        getState(store) as DeepReadonly<PersistState<S>>,
      )
    }
    if (options.paths) {
      const state = getState(store)
      const selected: Record<string, unknown> = {}
      for (const path of options.paths) {
        assertPathRoot(state, path)
        selected[path] = getByPath(state, path)
      }
      return selected
    }
    return getState(store) as unknown
  }

  const write = async (value: unknown): Promise<boolean> => {
    // `snapshot()` has already rejected anything JSON cannot encode.
    const envelope: Envelope = {
      __xinhao__: 1,
      v: version,
      d: encodePersistValue(value),
    }
    const serialized = JSON.stringify(envelope)

    try {
      await storage.set(options.key, serialized)
      return true
    } catch (error) {
      report(error)
      return false
    }
  }

  // Restore before subscribing so the restored state is the baseline.
  let envelope: Envelope | undefined
  if (!restoreFailed) {
    try {
      envelope = readEnvelope(await storage.get(options.key), reportRestoreError)
    } catch (error) {
      reportRestoreError(error)
    }

    if (envelope !== undefined) {
      try {
        const decoded = decodePersistValue(envelope.d)
        const saved = options.migrate
          ? await options.migrate(decoded, envelope.v)
          : decoded
        await restore(store, saved, options)
      } catch (error) {
        reportRestoreError(error)
      }
    }
  }

  let latest: unknown
  let hasLatest = false
  let latestVersion = 0
  let timer: ReturnType<typeof setTimeout> | undefined
  let stopped = false
  let writing = false
  let writeWaiters: Array<() => void> = []

  const drain = async (): Promise<void> => {
    writing = true

    try {
      while (hasLatest) {
        const value = latest
        const versionAtWrite = latestVersion
        hasLatest = false

        const succeeded = await write(value)
        if (!succeeded) {
          if (versionAtWrite === latestVersion) {
            hasLatest = true
            break
          }
          continue
        }
      }
    } finally {
      writing = false
      const waiters = writeWaiters
      writeWaiters = []
      for (const resolve of waiters) resolve()
    }
  }

  const requestWrite = (): Promise<void> =>
    new Promise<void>((resolve) => {
      writeWaiters.push(resolve)
      if (!writing) void drain()
    })

  const flush = async (): Promise<void> => {
    if (timer !== undefined) {
      clearTimeout(timer)
      timer = undefined
    }
    if (restoreFailed || (!hasLatest && !writing)) return
    await requestWrite()
  }

  const scheduleWrite = (): void => {
    if (stopped || restoreFailed) return
    if (debounce <= 0) {
      void flush()
      return
    }
    if (timer !== undefined) clearTimeout(timer)
    timer = setTimeout(() => {
      timer = undefined
      void flush()
    }, debounce)
  }

  let first = true
  const stopEffect: EffectStop = effect(() => {
    let next: unknown
    try {
      const selected = read()
      if (isThenable(selected)) {
        throw new TypeError(
          '[xinhao] persistStore() selector must return synchronously; received a Promise.',
        )
      }
      next = snapshot(selected)
    } catch (error) {
      // A selector may throw, and `snapshot()` rejects functions, symbols,
      // BigInt and cycles. Report the failure instead of letting it escape the
      // effect, and drop the baseline so the next valid snapshot is written.
      first = false
      if (!restoreFailed) report(error)
      return
    }

    if (first) {
      first = false
      latest = next
      hasLatest = true
      latestVersion++
      return
    }
    if (hasLatest && deepEqual(next, latest)) return
    latest = next
    hasLatest = true
    latestVersion++
    scheduleWrite()
  })

  const stop = async (): Promise<void> => {
    if (!stopped) {
      stopped = true
      stopEffect()
    }
    await flush()
  }

  const clear = async (): Promise<void> => {
    if (timer !== undefined) {
      clearTimeout(timer)
      timer = undefined
    }
    latest = undefined
    hasLatest = false
    latestVersion++

    if (writing) await requestWrite()

    let cleared = false
    try {
      if (storage.remove) await storage.remove(options.key)
      else await storage.set(options.key, '')
      cleared = true
    } catch (error) {
      report(error)
    }
    if (cleared) {
      restoreFailed = false
      // `clear()` cannot fix a path configuration error; re-check so writes
      // stay disabled instead of failing (and reporting) on every change.
      if (options.paths !== undefined && !options.selector) {
        try {
          validatePaths(store, options.paths)
        } catch (error) {
          reportRestoreError(error)
        }
      }
    }
  }

  return {
    get restored() {
      return !restoreFailed
    },
    stop,
    flush,
    clear,
  }
}
