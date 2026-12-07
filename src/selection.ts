import { assertDataKey, isUnsafeKey } from './binding'
import { isPlainObject } from './equal'
import { reportError } from './env'
import { snapshot } from './reactive'
import { queueTask } from './scheduler'
import { getShared } from './shared'

/** A reader closure for one `selectState()` data field. @internal */
export type SelectionReader = () => unknown

/**
 * Names provided by the mini-program runtime or by this library. An action
 * exposed under one of these names would hijack a lifecycle hook or a
 * framework option.
 */
const RESERVED_ACTION_NAMES = new Set<string>([
  '$state',
  'data',
  'properties',
  'methods',
  'behaviors',
  'observers',
  'lifetimes',
  'pageLifetimes',
  'relations',
  'externalClasses',
  'options',
  'definitionFilter',
  'onLoad',
  'onShow',
  'onReady',
  'onHide',
  'onUnload',
  'onPullDownRefresh',
  'onReachBottom',
  'onShareAppMessage',
  'onShareTimeline',
  'onAddToFavorites',
  'onPageScroll',
  'onResize',
  'onTabItemTap',
  'onSaveExitState',
  'onRouteDone',
  'onThemeChange',
  'onUnhandledRejection',
  'setData',
  'selectComponent',
  'selectAllComponents',
  'selectOwnerComponent',
  'createSelectorQuery',
  'createIntersectionObserver',
  'createMediaQueryObserver',
  'animate',
  'clearAnimation',
  'getTabBar',
  'getPageId',
  'groupSetData',
  'getOpenerEventChannel',
  'setUpdatePerformanceListener',
  'triggerEvent',
  'hasBehavior',
  'getRelationNodes',
  'attached',
  'detached',
  'created',
  'moved',
  'error',
])

/**
 * Declares one reactive page/component data field.
 *
 * ```ts
 * Page({
 *   data: {
 *     count: selectState(() => counter.count),
 *   },
 * })
 * ```
 *
 * `selectState` must be used at the top level of `data`; the patched
 * `Page`/`Component` replaces the returned marker with an initial snapshot in
 * the constructor options and binds the reader after the page loads. The
 * returned value is typed as `T`, so `this.data.count` is inferred without any
 * handwritten namespace. The data field is a readonly snapshot: write state
 * through an action, not through `this.data`.
 */
export function selectState<T>(read: () => T): T {
  if (typeof read !== 'function') {
    throw new TypeError('[xinhao] selectState() expects a reader function.')
  }

  const shared = getShared()
  const marker: Record<string, never> = {}
  shared.selections.set(marker, read as SelectionReader)
  shared.selectionUsed = true

  // Page modules may be evaluated before app.ts runs `defineConfig()` when
  // they are statically imported, and a missing patch silently turns every
  // marker into `{}` in data. Track newly created markers and verify after the
  // current turn that a patched constructor consumed them.
  shared.pendingSelections.add(marker)
  if (!shared.selectionCheckScheduled) {
    shared.selectionCheckScheduled = true
    const generation = ++shared.selectionCheckGeneration
    queueTask(() => flushSelectionCheck(generation))
  }

  return marker as T
}

function flushSelectionCheck(generation: number): void {
  const shared = getShared()
  // A newer check (or a test reset) superseded this one.
  if (shared.selectionCheckGeneration !== generation) return
  shared.selectionCheckScheduled = false
  const pending = shared.pendingSelections
  if (pending.size === 0) return

  const count = pending.size
  pending.clear()
  reportError(
    new Error(
      `selectState() created ${count} data selection(s) that were not consumed by Page/Component. Call defineConfig() in app.ts before pages are registered, and only use selectState() directly inside a top-level \`data\` field.`,
    ),
    'selectState',
  )
}

/** @internal Marks a marker as consumed by a patched constructor. */
export function consumeSelection(marker: object): void {
  getShared().pendingSelections.delete(marker)
}

/** @internal Records the cached action function a store exposes. */
export function registerStoreAction(action: Function): void {
  getShared().storeActions.add(action)
}

/** @internal Whether `value` is a cached action function from a store. */
export function isStoreAction(value: unknown): value is Function {
  return typeof value === 'function' && getShared().storeActions.has(value)
}

/** @internal Test helper: resets selection bookkeeping between test cases. */
export function resetSelectionState(): void {
  const shared = getShared()
  shared.selections = new WeakMap()
  shared.pendingSelections = new Set()
  shared.selectionCheckScheduled = false
  shared.selectionCheckGeneration++
  shared.storeActions = new WeakSet()
  shared.selectionSources = new WeakMap()
  shared.behaviorSources = new WeakMap()
  shared.selectionUsed = false
}

/**
 * @internal Merges selected data fields, rejecting duplicate keys. Two sources
 * writing the same data field would race on every flush; failing at
 * registration keeps the page's data ownership unambiguous.
 */
export function mergeSelectionSources(
  target: Record<string, SelectionReader> | undefined,
  sources: Record<string, SelectionReader>,
  label: string,
): Record<string, SelectionReader> | undefined {
  const keys = Object.keys(sources)
  if (keys.length === 0) return target
  const merged =
    target ?? (Object.create(null) as Record<string, SelectionReader>)
  for (const key of keys) {
    if (Object.prototype.hasOwnProperty.call(merged, key)) {
      throw new Error(
        `[xinhao] Data key "${key}" is selected more than once across ${label}; keep each selected field on one source.`,
      )
    }
    merged[key] = sources[key]!
  }
  return merged
}

/**
 * @internal Reads the `selectState()` sources a list of behaviors contributes.
 * Nested behaviors are already folded into each behavior's sources when the
 * behavior is defined, so only the direct list is read here.
 */
export function collectBehaviorSources(
  behaviors: unknown,
): Record<string, SelectionReader> | undefined {
  if (!Array.isArray(behaviors)) return undefined
  const registry = getShared().behaviorSources
  let merged: Record<string, SelectionReader> | undefined
  for (const behavior of behaviors) {
    if (behavior === null || typeof behavior !== 'object') continue
    const sources = registry.get(behavior)
    if (sources !== undefined) {
      merged = mergeSelectionSources(merged, sources, 'behaviors')
    }
  }
  return merged
}

function getSelectionRead(value: unknown): SelectionReader | undefined {
  if (value === null || typeof value !== 'object') return undefined
  return getShared().selections.get(value)
}

function initialSnapshot(read: SelectionReader, key: string): unknown {
  try {
    return snapshot(read())
  } catch (error) {
    reportError(error, `initial data for "${key}"`)
    return undefined
  }
}

/**
 * Rejects markers nested inside data objects/arrays. The runtime only scans
 * top-level fields, so a nested marker would leak an empty object into data and
 * never bind. It also consumes every nested marker so the deferred installation
 * check does not report the same mistake a second time.
 */
function assertNoNestedSelections(data: Record<string, unknown>): void {
  const selections = getShared().selections
  const seen = new WeakSet<object>()
  let nested = false

  const walk = (value: unknown): void => {
    if (value === null || typeof value !== 'object') return
    if (selections.has(value)) {
      consumeSelection(value)
      nested = true
      return
    }
    if (seen.has(value)) return
    seen.add(value)

    if (Array.isArray(value)) {
      for (const item of value) walk(item)
      return
    }
    if (!isPlainObject(value)) return
    for (const key of Object.keys(value)) {
      walk((value as Record<string, unknown>)[key])
    }
  }

  for (const key of Object.keys(data)) {
    const value = data[key]
    // Top-level markers are resolved by the caller.
    if (selections.has(value as object)) continue
    walk(value)
  }

  if (nested) {
    throw new TypeError(
      '[xinhao] selectState() is only supported at the top level of `data`; move the selected value to its own top-level data key.',
    )
  }
}

export interface ResolvedSelectionData {
  readonly data: Record<string, unknown>
  readonly sources: Record<string, SelectionReader>
}

/**
 * Replaces top-level `selectState()` markers with initial snapshots and
 * collects their readers as binding sources.
 *
 * Returns `undefined` when `selectState` has never been used in this app, so
 * apps that do not use selections pay no per-registration scan.
 */
export function resolveSelectionData(
  data: unknown,
): ResolvedSelectionData | undefined {
  const shared = getShared()
  if (!shared.selectionUsed) return undefined
  if (data === null || typeof data !== 'object' || Array.isArray(data)) {
    return undefined
  }

  const record = data as Record<string, unknown>
  let resolved: Record<string, unknown> | undefined
  let sources: Record<string, SelectionReader> | undefined

  for (const key of Object.keys(record)) {
    const marker = record[key]
    const read = getSelectionRead(marker)
    if (read === undefined) continue
    consumeSelection(marker as object)
    assertDataKey(key)
    if (resolved === undefined) {
      resolved = { ...record }
      sources = Object.create(null) as Record<string, SelectionReader>
    }
    resolved[key] = initialSnapshot(read, key)
    sources![key] = read
  }

  // A nested marker would serialize as `{}` and never bind; fail at
  // registration instead of shipping wrong data to the host. Only walk when a
  // marker was created since the last check: markers are meant to be inline, so
  // a hoisted marker is already reported by the deferred installation check,
  // and this keeps registration O(top-level keys) for normal pages.
  if (shared.pendingSelections.size > 0) {
    assertNoNestedSelections(record)
  }

  if (resolved === undefined || sources === undefined) return undefined
  return { data: resolved, sources }
}

/** @internal Validates a store action used as a Page option or Component method. */
export function assertActionKey(
  key: string,
  value: unknown,
  dataKeys: ReadonlySet<string>,
  target: 'page' | 'component' | 'behavior',
  placement: 'top-level' | 'methods' = 'top-level',
): void {
  if (!isStoreAction(value)) return

  if (isUnsafeKey(key)) {
    throw new TypeError(
      `[xinhao] Cannot expose store action "${key}": the name is not a valid method name.`,
    )
  }
  if (RESERVED_ACTION_NAMES.has(key)) {
    throw new Error(
      `[xinhao] Cannot expose store action "${key}": the name is reserved by the mini-program runtime or this library.`,
    )
  }
  if (placement === 'top-level' && target !== 'page') {
    throw new Error(
      `[xinhao] Cannot declare store action "${key}" at the ${target} top level; put it in \`methods\`.`,
    )
  }
  if (dataKeys.has(key)) {
    throw new Error(
      `[xinhao] Cannot expose store action "${key}": ${target} data already defines it.`,
    )
  }
}
