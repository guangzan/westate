import { connectComponent } from './component'
import { setDevMode } from './env'
import { connectPage, type ConnectPageOptions } from './page'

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

/**
 * Wraps page options only when they opt in with a `store` field. Options
 * already prepared by `connectPage()` have no `store` field and pass through.
 * Unknown fields (including removed `mapState` / `mapActions`) are forwarded
 * untouched.
 */
export function wrapPageOptions(options: any): any {
  if (!options || typeof options !== 'object' || !options.store) return options
  const { store, binding, ...rest } = options
  return connectPage({
    ...rest,
    store,
    binding,
  } as ConnectPageOptions)
}

/** Same as `wrapPageOptions`, for `Component()`. */
export function wrapComponentOptions(options: any): any {
  if (!options || typeof options !== 'object' || !options.store) return options
  const { store, binding, ...rest } = options
  return connectComponent({
    ...rest,
    store,
    binding,
  })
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
 * constructors once, so pages and components only need to add a `store` field:
 *
 * ```ts
 * // app.ts
 * import { defineConfig } from 'westate'
 * defineConfig({ devMode: true })
 *
 * // pages/counter/index.ts
 * Page({
 *   store: counter,
 *   onLoad() {
 *     this.increment()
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

  const g = globalThis as {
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
  const g = globalThis as {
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
