import { bindData, getBinding } from './binding'
import { reportError, setDevMode } from './env'
import {
  assertActionKey,
  isStoreAction,
  resolveSelectionData,
  type SelectionReader,
} from './selection'
import { getHost, getShared } from './shared'

export interface DefineConfigOptions {
  /** Patch the global `Page` constructor. Default `true`. */
  patchPage?: boolean
  /** Patch the global `Component` constructor. Default `true`. */
  patchComponent?: boolean
  /** Enable development warnings. Default `false`. */
  devMode?: boolean
}

const INSTALLED = Symbol.for('westate.installed')

type AnyConstructor = ((options: any) => unknown) & {
  [INSTALLED]?: boolean
}

const OPTION_KEYS = new Set(['patchPage', 'patchComponent', 'devMode'])

let pageOriginal: AnyConstructor | undefined
let pagePatched: AnyConstructor | undefined
let componentOriginal: AnyConstructor | undefined
let componentPatched: AnyConstructor | undefined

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
function assertNoActionInData(data: unknown, target: 'page' | 'component'): void {
  if (data === null || typeof data !== 'object' || Array.isArray(data)) return
  for (const key of Object.keys(data)) {
    if (isStoreAction((data as Record<string, unknown>)[key])) {
      throw new Error(
        `[westate] Cannot declare store action "${key}" in ${target} data; reference it ${target === 'page' ? 'at the options top level' : 'inside `methods`'}.`,
      )
    }
  }
}

function assertNoPropertyCollisions(
  options: Record<string, any>,
  sources: Record<string, SelectionReader>,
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
        `[westate] Cannot select data key "${key}": the component property already defines it.`,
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

/**
 * Resolves `selectState()` markers and wraps the page lifecycle. Options without
 * selections are validated and returned untouched, so apps that never use
 * `selectState()` keep the exact original options object.
 */
export function wrapPageOptions(options: any): any {
  if (options === null || typeof options !== 'object' || Array.isArray(options)) {
    return options
  }

  const resolved = resolveSelectionData(options.data)
  const data = resolved?.data ?? options.data
  const dataKeys = dataKeysOf(data)

  assertNoActionInData(data, 'page')
  for (const key of Object.keys(options)) {
    assertActionKey(key, options[key], dataKeys, 'page')
  }

  if (resolved === undefined) return options
  return wrapPageLifecycle(options, data, resolved.sources)
}

/** Same as `wrapPageOptions`, for `Component()`. */
export function wrapComponentOptions(options: any): any {
  if (options === null || typeof options !== 'object' || Array.isArray(options)) {
    return options
  }

  const resolved = resolveSelectionData(options.data)
  const data = resolved?.data ?? options.data
  const dataKeys = dataKeysOf(data)
  const methods = options.methods

  assertNoActionInData(data, 'component')
  if (resolved !== undefined) {
    assertNoPropertyCollisions(options, resolved.sources)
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

  if (resolved === undefined) return options
  return wrapComponentLifecycle(options, data, resolved.sources)
}

function assertOptions(
  options: unknown,
): asserts options is DefineConfigOptions {
  if (options === null || typeof options !== 'object' || Array.isArray(options)) {
    throw new TypeError(
      '[westate] defineConfig() requires an options object.',
    )
  }

  for (const key of Object.keys(options)) {
    if (!OPTION_KEYS.has(key)) {
      throw new Error(
        `[westate] Unknown defineConfig() option "${key}".`,
      )
    }
  }

  for (const key of OPTION_KEYS) {
    const value = (options as Record<string, unknown>)[key]
    if (value !== undefined && typeof value !== 'boolean') {
      throw new TypeError(
        `[westate] defineConfig() option "${key}" must be a boolean.`,
      )
    }
  }
}

/**
 * Configures westate and patches the global `Page` / `Component`
 * constructors once, so pages and components can declare state and actions
 * inline:
 *
 * ```ts
 * // app.ts
 * import { defineConfig } from 'westate'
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
 * setting `patchPage` / `patchComponent` to `false` skips new patches but
 * does not undo an existing one.
 */
export function defineConfig(options: DefineConfigOptions = {}): void {
  assertOptions(options)

  const patchPage = options.patchPage ?? true
  const patchComponent = options.patchComponent ?? true
  const devMode = options.devMode ?? false

  const g = getHost() as {
    Page?: unknown
    Component?: unknown
  }

  // Validate every enabled target before touching global state so a failure
  // never leaves the runtime half-configured.
  if (patchPage && typeof g.Page !== 'function') {
    throw new TypeError(
      '[westate] defineConfig() requires the global Page constructor; pass patchPage: false to skip it.',
    )
  }
  if (patchComponent && typeof g.Component !== 'function') {
    throw new TypeError(
      '[westate] defineConfig() requires the global Component constructor; pass patchComponent: false to skip it.',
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
}

/** @internal Restores patched constructors. Not exported from the package. */
export function uninstall(): void {
  const g = getHost() as {
    Page?: AnyConstructor
    Component?: AnyConstructor
  }
  if (pagePatched !== undefined && g.Page === pagePatched) {
    g.Page = pageOriginal
  }
  if (componentPatched !== undefined && g.Component === componentPatched) {
    g.Component = componentOriginal
  }
  pageOriginal = undefined
  pagePatched = undefined
  componentOriginal = undefined
  componentPatched = undefined
}
