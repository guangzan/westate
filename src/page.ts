import {
  BINDING_KEY,
  attachActions,
  bindData,
  type BindOptions,
  type DataBinding,
} from './binding'
import {
  assertDataKeyCollisions,
  isViewFactory,
  resolveInstanceMapping,
  resolveViewMapping,
  type StoreInput,
} from './mapping'

export interface ConnectPageOptions {
  /**
   * Store instance (automatic mode) or a view factory `() => view` that
   * captures the store in its closure.
   */
  store: StoreInput
  /** Low-level binding options. */
  binding?: BindOptions
  /** Existing page data. Bound keys must not collide with it. */
  data?: Record<string, any>
  onLoad?: (this: any, query?: Record<string, string>) => void
  onUnload?: (this: any) => void
  [key: string]: any
}

/**
 * Wraps Page options with store bindings.
 *
 * - Automatic mode maps top-level state/getters into `data`, exposes every
 *   action as a page method, and sets `$store`.
 * - View mode uses the view's plain values as data and its function values as
 *   page methods; it does not set `$store`.
 * - All data/method collisions are errors at registration time.
 * - The binding is disposed automatically in `onUnload`.
 */
export type ConnectedPageOptions = ConnectPageOptions & {
  data: Record<string, unknown>
  onLoad: (this: any, query?: Record<string, string>) => void
  onUnload: (this: any) => void
} & Record<string, any>

export function connectPage(
  options: ConnectPageOptions,
): ConnectedPageOptions {
  if (!options || typeof options !== 'object') {
    throw new TypeError('[westate] connectPage() requires an options object.')
  }
  if (!options.store) {
    throw new TypeError('[westate] connectPage() requires a `store`.')
  }

  const {
    store,
    binding,
    data: userData,
    onLoad: userOnLoad,
    onUnload: userOnUnload,
    ...rest
  } = options

  const resolved = isViewFactory(store)
    ? resolveViewMapping(store, binding?.onError)
    : resolveInstanceMapping(store, binding?.onError)

  assertDataKeyCollisions(
    resolved.dataKeys,
    userData ? Object.keys(userData) : [],
    'page data',
  )

  if (resolved.instance !== undefined) {
    if (
      Object.prototype.hasOwnProperty.call(rest, '$store') ||
      (userData !== undefined &&
        Object.prototype.hasOwnProperty.call(userData, '$store'))
    ) {
      throw new Error(
        '[westate] Cannot set "$store": the page already defines it.',
      )
    }
  }

  const pageOptions: Record<string, any> = {
    ...rest,
    data: { ...(userData ?? {}), ...resolved.initialData },
    onLoad(this: any, query?: Record<string, string>): void {
      if (resolved.instance !== undefined) {
        if (
          this.$store !== undefined &&
          this.$store !== resolved.instance
        ) {
          throw new Error(
            '[westate] Cannot set "$store": the page already defines it.',
          )
        }
        this.$store = resolved.instance
      }
      try {
        userOnLoad?.call(this, query)
      } finally {
        if (!this[BINDING_KEY]) {
          this[BINDING_KEY] = bindData(this, resolved.sources, binding)
        }
      }
    },
    onUnload(this: any): void {
      const current = this[BINDING_KEY] as DataBinding | undefined
      if (current) {
        current.dispose()
        this[BINDING_KEY] = undefined
      }
      userOnUnload?.call(this)
    },
  }

  attachActions(pageOptions, resolved.actions)

  return pageOptions as ConnectedPageOptions
}
