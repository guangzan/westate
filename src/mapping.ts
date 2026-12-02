import {
  assertDataKey,
  autoStateSources,
  isUnsafeKey,
  type ActionEntry,
  type SourceMap,
} from './binding'
import { isPlainObject } from './equal'
import { isDevMode, reportError, warn } from './env'
import { getStoreMeta } from './meta'
import { computed } from './reactivity'
import { snapshot } from './reactive'

/** A store view factory. The store itself is captured by the closure. */
export type StoreViewFactory = () => Record<string, unknown>

/** Either a store instance (automatic mode) or a view factory (explicit mode). */
export type StoreInput = Record<string, any> | StoreViewFactory

export interface ResolvedStoreMapping {
  /** Original store instance for automatic mode; undefined for view mode. */
  readonly instance: Record<string, any> | undefined
  readonly sources: SourceMap
  readonly initialData: Record<string, unknown>
  readonly dataKeys: readonly string[]
  readonly actions: readonly ActionEntry[]
}

export function isViewFactory(store: StoreInput): store is StoreViewFactory {
  return typeof store === 'function'
}

/**
 * Rejects store inputs that cannot be a store instance or a view factory.
 * Without this check a truthy primitive falls through to automatic mode and
 * silently produces data keys such as `"0"`, `"1"`, `"2"` from its characters.
 */
export function assertStoreInput(store: unknown): asserts store is StoreInput {
  if (typeof store === 'function') return
  if (isPlainObject(store)) return
  throw new TypeError(
    '[westate] `store` must be a store instance (a plain object) or a `() => view` function.',
  )
}

/**
 * Throws when a bound data key would overwrite a user-provided data field,
 * component property or other reserved storage location.
 */
export function assertDataKeyCollisions(
  dataKeys: readonly string[],
  existingKeys: Iterable<string>,
  target: string,
): void {
  const existing = new Set(existingKeys)
  for (const key of dataKeys) {
    if (existing.has(key)) {
      throw new Error(
        `[westate] Cannot bind data key "${key}": ${target} already defines it.`,
      )
    }
  }
}

/**
 * Values `setData` can never carry: non-plain objects (Map, Set, class
 * instances) and values JSON cannot express. Marked-raw values never reach
 * here because `snapshot()` returns them untouched.
 */
function isUnsendableValue(value: unknown): boolean {
  if (value === null) return false
  const type = typeof value
  if (type === 'function' || type === 'symbol' || type === 'bigint') return true
  if (type !== 'object') return false
  return (
    !Array.isArray(value) &&
    !(value instanceof Date) &&
    !isPlainObject(value)
  )
}

export function resolveInstanceMapping(
  store: Record<string, any>,
): ResolvedStoreMapping {
  const candidates = autoStateSources(store)
  const sources: SourceMap = Object.create(null)
  const initialData: Record<string, unknown> = {}

  for (const key of Object.keys(candidates)) {
    const source = candidates[key]!
    let value: unknown
    try {
      value = source()
    } catch (error) {
      // The getter may recover once its dependencies are ready; keep the key
      // so the binding can bind it later.
      reportError(error, `initial data for "${key}"`)
      initialData[key] = undefined
      sources[key] = source
      continue
    }

    try {
      initialData[key] = snapshot(value)
    } catch (error) {
      if (isUnsendableValue(value)) {
        // A Map/Set/class instance (or a function) would fail on every flush;
        // drop the key once instead of binding an always-`undefined` field.
        reportError(error, `data key "${key}"`)
        continue
      }
      // A plain value that `snapshot()` rejects now (a cycle, or an
      // unsendable child) keeps its key and recovers on a later change.
      reportError(error, `initial data for "${key}"`)
      initialData[key] = undefined
    }
    sources[key] = source
  }

  const meta = getStoreMeta(store)
  const actions: ActionEntry[] = meta
    ? meta.actionKeys.map((name) => [name, store[name]] as ActionEntry)
    : []

  return {
    instance: store,
    sources,
    initialData,
    dataKeys: Object.keys(sources),
    actions,
  }
}

function evaluateView(factory: StoreViewFactory): Record<string, unknown> {
  const view = factory()
  if (!isPlainObject(view)) {
    throw new TypeError(
      '[westate] The store view function must return a plain object.',
    )
  }
  return view
}

function initialValue(value: unknown, key: string): unknown {
  try {
    return snapshot(value)
  } catch (error) {
    reportError(error, `initial data for "${key}"`)
    return undefined
  }
}

/**
 * Resolves an explicit store view. Data keys and actions are frozen at
 * registration; later runs only refresh values for the registered data keys.
 */
export function resolveViewMapping(
  factory: StoreViewFactory,
): ResolvedStoreMapping {
  const initialView = evaluateView(factory)
  const dataKeys: string[] = []
  const actions: ActionEntry[] = []
  const initialData: Record<string, unknown> = {}
  const lastKnown: Record<string, unknown> = {}

  for (const key of Object.keys(initialView)) {
    const value = initialView[key]
    if (typeof value === 'function') {
      if (isUnsafeKey(key)) {
        throw new TypeError(
          `[westate] Invalid action key "${key}": the name is not a valid method name.`,
        )
      }
      actions.push([key, value as (...args: any[]) => any])
      continue
    }
    assertDataKey(key)
    dataKeys.push(key)
    lastKnown[key] = value
    initialData[key] = initialValue(value, key)
  }

  const actionKeys = new Set(actions.map(([name]) => name))
  const recognized = new Set([...dataKeys, ...actionKeys])
  const warnedMissing = new Set<string>()
  const warnedExtra = new Set<string>()
  const warnedShape = new Set<string>()
  const warnedDataShape = new Set<string>()
  const warnedMissingAction = new Set<string>()

  interface ViewResult {
    readonly view: Record<string, unknown> | undefined
    readonly error: unknown
    readonly failed: boolean
  }

  const viewValue = computed<ViewResult>(() => {
    try {
      return { view: evaluateView(factory), error: undefined, failed: false }
    } catch (error) {
      return { view: undefined, error, failed: true }
    }
  })
  let lastFailure: ViewResult | undefined

  function reportFailure(result: ViewResult): void {
    if (result === lastFailure) return
    lastFailure = result
    reportError(result.error, 'store view')
  }

  function inspectShape(view: Record<string, unknown>): void {
    if (!isDevMode()) return
    for (const key of Object.keys(view)) {
      if (recognized.has(key) || warnedExtra.has(key)) continue
      warnedExtra.add(key)
      warn(
        `store view returned a new key "${key}" after registration; it is ignored.`,
      )
    }
    for (const key of actionKeys) {
      if (!Object.prototype.hasOwnProperty.call(view, key)) {
        if (!warnedMissingAction.has(key)) {
          warnedMissingAction.add(key)
          warn(
            `store view no longer returns action "${key}"; keeping its last definition.`,
          )
        }
        continue
      }
      if (typeof view[key] === 'function') continue
      if (warnedShape.has(key)) continue
      warnedShape.add(key)
      warn(
        `store view key "${key}" is no longer a function; the registered action is kept.`,
      )
    }
  }

  const sources: SourceMap = Object.create(null)
  for (const key of dataKeys) {
    sources[key] = () => {
      const result = viewValue()
      if (result.failed || result.view === undefined) {
        reportFailure(result)
        return lastKnown[key]
      }
      const view = result.view
      inspectShape(view)
      if (!Object.prototype.hasOwnProperty.call(view, key)) {
        if (isDevMode() && !warnedMissing.has(key)) {
          warnedMissing.add(key)
          warn(`store view no longer returns "${key}"; keeping its last value.`)
        }
        return lastKnown[key]
      }
      const next = view[key]
      if (typeof next === 'function') {
        if (!warnedDataShape.has(key)) {
          warnedDataShape.add(key)
          warn(
            `store view key "${key}" became a function; keeping its last value.`,
          )
        }
        return lastKnown[key]
      }
      lastKnown[key] = next
      return next
    }
  }

  return {
    instance: undefined,
    sources,
    initialData,
    dataKeys,
    actions,
  }
}
