import { bindData, getBinding } from './binding'
import { reportError, setDevMode } from './env'
import {
  assertActionKey,
  collectBehaviorSources,
  isStoreAction,
  mergeSelectionSources,
  resolveSelectionData,
  type SelectionReader,
} from './selection'
import { getHost, getShared } from './shared'

export interface DefineConfigOptions {
  /** Patch the global `Page` constructor. Default `true`. */
  patchPage?: boolean
  /** Patch the global `Component` constructor. Default `true`. */
  patchComponent?: boolean
  /**
   * Patch the global `Behavior` constructor when it exists. Default `true`.
   * Hosts without `Behavior` are skipped instead of failing.
   */
  patchBehavior?: boolean
  /** Enable development warnings. Default `false`. */
  devMode?: boolean
}

const INSTALLED = Symbol.for('xinhao.installed')

type AnyConstructor = ((options: any) => unknown) & {
  [INSTALLED]?: boolean
}

const OPTION_KEYS = new Set([
  'patchPage',
  'patchComponent',
  'patchBehavior',
  'devMode',
])

let pageOriginal: AnyConstructor | undefined
let pagePatched: AnyConstructor | undefined
let componentOriginal: AnyConstructor | undefined
let componentPatched: AnyConstructor | undefined
let behaviorOriginal: AnyConstructor | undefined
let behaviorPatched: AnyConstructor | undefined

function dataKeysOf(data: unknown): ReadonlySet<string> {
  if (data === null || typeof data !== 'object' || Array.isArray(data)) {
    return new Set()
  }
  return new Set(Object.keys(data))
}

/**
 * Actions are methods, not data. A store action placed in `data` would be
 * handed to the renderer (or dropped), never called, and would break the
 * single-shape contract, so reject it at registration.
 */
function assertNoActionInData(
  data: unknown,
  target: 'page' | 'component' | 'behavior',
): void {
  if (data === null || typeof data !== 'object' || Array.isArray(data)) return
  for (const key of Object.keys(data)) {
    if (isStoreAction((data as Record<string, unknown>)[key])) {
      throw new Error(
        `[xinhao] Cannot declare store action "${key}" in ${target} data; reference it ${target === 'page' ? 'at the options top level' : 'inside `methods`'}.`,
      )
    }
  }
}

function assertNoPropertyCollisions(
  options: Record<string, any>,
  sources: Record<string, SelectionReader>,
  target: 'component' | 'behavior' = 'component',
): void {
  const properties = options.properties
  if (
    properties === null ||
    typeof properties !== 'object' ||
    Array.isArray(properties)
  ) {
    return
  }
  for (const key of Object.keys(sources)) {
    if (Object.prototype.hasOwnProperty.call(properties, key)) {
      throw new Error(
        `[xinhao] Cannot select data key "${key}": the ${target} property already defines it.`,
      )
    }
  }
}

/**
 * Behavior data is merged into the page/component data, and the host lets the
 * page/component definition win. A selected field that also exists as literal
 * data would be silently shadowed, so reject it at registration.
 */
function assertNoBehaviorDataCollisions(
  data: unknown,
  sources: Record<string, SelectionReader> | undefined,
  target: 'page' | 'component',
): void {
  if (sources === undefined) return
  if (data === null || typeof data !== 'object' || Array.isArray(data)) return
  for (const key of Object.keys(sources)) {
    if (Object.prototype.hasOwnProperty.call(data, key)) {
      throw new Error(
        `[xinhao] Cannot select data key "${key}" from a behavior: the ${target} data already defines it.`,
      )
    }
  }
}

function bindAfterHook(
  instance: any,
  sources: Record<string, SelectionReader>,
): void {
  const shared = getShared()
  const current = getBinding(instance)
  if (current !== undefined) {
    // Both lifetime styles can run on the same instance; binding again would
    // throw, so skip when this exact source map is already bound.
    if (shared.selectionSources.get(instance) === sources) return
    reportError(
      new Error(
        'selectState() found an existing binding on this instance; the selected fields will not update. Use either selectState() or bindData(), not both.',
      ),
      'selectState',
    )
    return
  }
  bindData(instance, sources)
  shared.selectionSources.set(instance, sources)
}

function disposeAfterHook(instance: any): void {
  const current = getBinding(instance)
  if (current) current.dispose()
  getShared().selectionSources.delete(instance)
}

function wrapPageLifecycle(
  options: Record<string, any>,
  data: Record<string, unknown>,
  sources: Record<string, SelectionReader>,
): Record<string, any> {
  const userOnLoad = options.onLoad
  const userOnUnload = options.onUnload

  return {
    ...options,
    data,
    onLoad(this: any, query?: Record<string, string>): void {
      try {
        userOnLoad?.call(this, query)
      } finally {
        bindAfterHook(this, sources)
      }
    },
    onUnload(this: any): void {
      disposeAfterHook(this)
      userOnUnload?.call(this)
    },
  }
}

function wrapComponentLifecycle(
  options: Record<string, any>,
  data: Record<string, unknown>,
  sources: Record<string, SelectionReader>,
): Record<string, any> {
  const userLifetimes = options.lifetimes
  const topLevelAttached = options.attached
  const topLevelDetached = options.detached
  const next: Record<string, any> = { ...options, data }

  const makeAttach = (
    userAttached: ((...args: any[]) => void) | undefined,
  ) =>
    function attached(this: any): void {
      try {
        userAttached?.call(this)
      } finally {
        bindAfterHook(this, sources)
      }
    }
  const makeDetach = (
    userDetached: ((...args: any[]) => void) | undefined,
  ) =>
    function detached(this: any): void {
      disposeAfterHook(this)
      userDetached?.call(this)
    }

  if (userLifetimes !== undefined && typeof userLifetimes === 'object') {
    const lifetimes: Record<string, any> = { ...userLifetimes }
    const lifetimeAttached = lifetimes.attached
    const lifetimeDetached = lifetimes.detached
    let consumedTopLevelAttached = false
    let consumedTopLevelDetached = false

    if (typeof lifetimeAttached === 'function') {
      lifetimes.attached = makeAttach(lifetimeAttached)
    } else if (typeof topLevelAttached === 'function') {
      next.attached = makeAttach(topLevelAttached)
      consumedTopLevelAttached = true
    } else {
      lifetimes.attached = makeAttach(undefined)
    }

    if (typeof lifetimeDetached === 'function') {
      lifetimes.detached = makeDetach(lifetimeDetached)
    } else if (typeof topLevelDetached === 'function') {
      next.detached = makeDetach(topLevelDetached)
      consumedTopLevelDetached = true
    } else {
      lifetimes.detached = makeDetach(undefined)
    }

    // Preserve user hooks that the framework may still invoke.
    if (!consumedTopLevelAttached && typeof topLevelAttached === 'function') {
      next.attached = topLevelAttached
    }
    if (!consumedTopLevelDetached && typeof topLevelDetached === 'function') {
      next.detached = topLevelDetached
    }

    next.lifetimes = lifetimes
  } else if (
    typeof topLevelAttached === 'function' ||
    typeof topLevelDetached === 'function'
  ) {
    next.attached = makeAttach(topLevelAttached)
    next.detached = makeDetach(topLevelDetached)
  } else {
    next.lifetimes = {
      attached: makeAttach(undefined),
      detached: makeDetach(undefined),
    }
  }

  return next
}

interface ResolvedOptions {
  readonly data: unknown
  readonly dataKeys: ReadonlySet<string>
  readonly sources: Record<string, SelectionReader> | undefined
}

/**
 * Collects the selections declared by the options themselves and by every
 * wrapped behavior they list. Duplicate fields fail here so each data key has
 * exactly one owner.
 */
function resolveOptionsSources(
  options: Record<string, any>,
  target: 'page' | 'component',
): ResolvedOptions {
  const resolved = resolveSelectionData(options.data)
  const data = resolved?.data ?? options.data
  const dataKeys = dataKeysOf(data)
  const behaviorSources = collectBehaviorSources(options.behaviors)
  assertNoBehaviorDataCollisions(data, behaviorSources, target)
  const sources = mergeSelectionSources(
    behaviorSources,
    resolved?.sources ?? {},
    `behaviors and the ${target} data`,
  )
  return { data, dataKeys, sources }
}

/**
 * Resolves `selectState()` markers and wraps the page lifecycle. Behavior
 * selections are merged with the page's own fields before binding. Options
 * without selections are validated and returned untouched, so apps that never
 * use `selectState()` keep the exact original options object.
 */
export function wrapPageOptions(options: any): any {
  if (options === null || typeof options !== 'object' || Array.isArray(options)) {
    return options
  }

  const { data, dataKeys, sources } = resolveOptionsSources(options, 'page')

  assertNoActionInData(data, 'page')
  for (const key of Object.keys(options)) {
    assertActionKey(key, options[key], dataKeys, 'page')
  }

  if (sources === undefined) return options
  return wrapPageLifecycle(
    options,
    data as Record<string, unknown>,
    sources,
  )
}

/** Same as `wrapPageOptions`, for `Component()`. */
export function wrapComponentOptions(options: any): any {
  if (options === null || typeof options !== 'object' || Array.isArray(options)) {
    return options
  }

  const { data, dataKeys, sources } = resolveOptionsSources(
    options,
    'component',
  )
  const methods = options.methods

  assertNoActionInData(data, 'component')
  if (sources !== undefined) {
    assertNoPropertyCollisions(options, sources)
  }

  if (methods !== null && typeof methods === 'object' && !Array.isArray(methods)) {
    for (const name of Object.keys(methods)) {
      assertActionKey(
        name,
        (methods as Record<string, unknown>)[name],
        dataKeys,
        'component',
        'methods',
      )
    }
  }

  for (const key of Object.keys(options)) {
    if (key === 'methods') continue
    const value = options[key]
    if (isStoreAction(value)) {
      assertActionKey(key, value, dataKeys, 'component', 'top-level')
    }
  }

  if (sources === undefined) return options
  return wrapComponentLifecycle(
    options,
    data as Record<string, unknown>,
    sources,
  )
}

interface PreparedBehavior {
  readonly options: any
  readonly sources: Record<string, SelectionReader> | undefined
}

/**
 * Resolves a behavior's own selections and folds in the selections of the
 * behaviors it composes. The returned options carry initial snapshots; the
 * sources are registered under the behavior object so the page or component
 * that uses it can bind them all at once.
 */
function prepareBehaviorOptions(options: any): PreparedBehavior | undefined {
  if (options === null || typeof options !== 'object' || Array.isArray(options)) {
    return undefined
  }

  const resolved = resolveSelectionData(options.data)
  const data = resolved?.data ?? options.data
  const dataKeys = dataKeysOf(data)
  const methods = options.methods

  assertNoActionInData(data, 'behavior')
  if (resolved !== undefined) {
    assertNoPropertyCollisions(options, resolved.sources, 'behavior')
  }

  if (methods !== null && typeof methods === 'object' && !Array.isArray(methods)) {
    for (const name of Object.keys(methods)) {
      assertActionKey(
        name,
        (methods as Record<string, unknown>)[name],
        dataKeys,
        'behavior',
        'methods',
      )
    }
  }

  for (const key of Object.keys(options)) {
    if (key === 'methods' || key === 'behaviors') continue
    if (isStoreAction(options[key])) {
      assertActionKey(key, options[key], dataKeys, 'behavior', 'top-level')
    }
  }

  const sources = mergeSelectionSources(
    collectBehaviorSources(options.behaviors),
    resolved?.sources ?? {},
    'behaviors',
  )
  return {
    options: resolved === undefined ? options : { ...options, data },
    sources,
  }
}

function assertOptions(
  options: unknown,
): asserts options is DefineConfigOptions {
  if (options === null || typeof options !== 'object' || Array.isArray(options)) {
    throw new TypeError(
      '[xinhao] defineConfig() requires an options object.',
    )
  }

  for (const key of Object.keys(options)) {
    if (!OPTION_KEYS.has(key)) {
      throw new Error(
        `[xinhao] Unknown defineConfig() option "${key}".`,
      )
    }
  }

  for (const key of OPTION_KEYS) {
    const value = (options as Record<string, unknown>)[key]
    if (value !== undefined && typeof value !== 'boolean') {
      throw new TypeError(
        `[xinhao] defineConfig() option "${key}" must be a boolean.`,
      )
    }
  }
}

/**
 * Configures xinhao and patches the global `Page` / `Component`
 * constructors once, so pages and components can declare state and actions
 * inline:
 *
 * ```ts
 * // app.ts
 * import { defineConfig } from 'xinhao'
 * defineConfig({ devMode: true })
 *
 * // pages/counter/index.ts
 * import { counter } from '../../stores/counter'
 *
 * Page({
 *   data: {
 *     title: 'Counter',
 *     count: selectState(() => counter.count),
 *   },
 *   increment: counter.increment,
 *   onLoad() {
 *     this.increment(1)
 *   },
 * })
 * ```
 *
 * Call it once in `app.ts`, before pages are registered. Every call applies
 * the current options: omitted fields fall back to their defaults, and
 * `devMode` uses the last call's value. Constructor patching is idempotent;
 * setting `patchPage` / `patchComponent` / `patchBehavior` to `false` skips
 * new patches but does not undo an existing one.
 */
export function defineConfig(options: DefineConfigOptions = {}): void {
  assertOptions(options)

  const patchPage = options.patchPage ?? true
  const patchComponent = options.patchComponent ?? true
  const patchBehavior = options.patchBehavior ?? true
  const devMode = options.devMode ?? false

  const g = getHost() as {
    Page?: unknown
    Component?: unknown
    Behavior?: unknown
  }

  // Validate every enabled target before touching global state so a failure
  // never leaves the runtime half-configured.
  if (patchPage && typeof g.Page !== 'function') {
    throw new TypeError(
      '[xinhao] defineConfig() requires the global Page constructor; pass patchPage: false to skip it.',
    )
  }
  if (patchComponent && typeof g.Component !== 'function') {
    throw new TypeError(
      '[xinhao] defineConfig() requires the global Component constructor; pass patchComponent: false to skip it.',
    )
  }

  setDevMode(devMode)

  if (patchPage) {
    const PageCtor = g.Page as AnyConstructor
    if (!PageCtor[INSTALLED]) {
      pageOriginal = PageCtor
      pagePatched = function (this: unknown, pageOptions: unknown): unknown {
        return pageOriginal!.call(this, wrapPageOptions(pageOptions))
      } as AnyConstructor
      pagePatched[INSTALLED] = true
      g.Page = pagePatched
    }
  }

  if (patchComponent) {
    const ComponentCtor = g.Component as AnyConstructor
    if (!ComponentCtor[INSTALLED]) {
      componentOriginal = ComponentCtor
      componentPatched = function (
        this: unknown,
        componentOptions: unknown,
      ): unknown {
        return componentOriginal!.call(
          this,
          wrapComponentOptions(componentOptions),
        )
      } as AnyConstructor
      componentPatched[INSTALLED] = true
      g.Component = componentPatched
    }
  }

  // `Behavior` is optional: hosts without it (tests, plugins) keep working, and
  // behaviors that declare no selections need no patch at all.
  if (patchBehavior && typeof g.Behavior === 'function') {
    const BehaviorCtor = g.Behavior as AnyConstructor
    if (!BehaviorCtor[INSTALLED]) {
      behaviorOriginal = BehaviorCtor
      behaviorPatched = function (
        this: unknown,
        behaviorOptions: unknown,
      ): unknown {
        const prepared = prepareBehaviorOptions(behaviorOptions)
        const result = behaviorOriginal!.call(
          this,
          prepared?.options ?? behaviorOptions,
        )
        // Hosts normally return the behavior object. Fall back to the caller's
        // options object so the list passed to Component()/Page() still carries
        // the sources on hosts whose Behavior() returns nothing.
        const behavior =
          result !== null && typeof result === 'object'
            ? result
            : behaviorOptions
        if (
          prepared?.sources !== undefined &&
          behavior !== null &&
          typeof behavior === 'object'
        ) {
          getShared().behaviorSources.set(behavior, prepared.sources)
        }
        return result
      } as AnyConstructor
      behaviorPatched[INSTALLED] = true
      g.Behavior = behaviorPatched
    }
  }
}

/** @internal Restores patched constructors. Not exported from the package. */
export function uninstall(): void {
  const g = getHost() as {
    Page?: AnyConstructor
    Component?: AnyConstructor
    Behavior?: AnyConstructor
  }
  if (pagePatched !== undefined && g.Page === pagePatched) {
    g.Page = pageOriginal
  }
  if (componentPatched !== undefined && g.Component === componentPatched) {
    g.Component = componentOriginal
  }
  if (behaviorPatched !== undefined && g.Behavior === behaviorPatched) {
    g.Behavior = behaviorOriginal
  }
  pageOriginal = undefined
  pagePatched = undefined
  componentOriginal = undefined
  componentPatched = undefined
  behaviorOriginal = undefined
  behaviorPatched = undefined
}
