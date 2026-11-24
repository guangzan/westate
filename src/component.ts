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

export interface ConnectComponentOptions {
  /**
   * Store instance (automatic mode) or a view factory `() => view` that
   * captures the store in its closure.
   */
  store: StoreInput
  /** Low-level binding options. */
  binding?: BindOptions
  data?: Record<string, any>
  methods?: Record<string, any>
  lifetimes?: Record<string, any>
  attached?: (...args: any[]) => void
  detached?: (...args: any[]) => void
  [key: string]: any
}

function wrapAttach(
  instance: any,
  store: object | undefined,
  sources: Record<string, () => unknown>,
  binding: BindOptions | undefined,
  userAttached: ((...args: any[]) => void) | undefined,
): void {
  if (store !== undefined) {
    if (instance.$store !== undefined && instance.$store !== store) {
      throw new Error(
        '[westate] Cannot set "$store": the component already defines it.',
      )
    }
    instance.$store = store
  }
  try {
    userAttached?.call(instance)
  } finally {
    if (instance[BINDING_KEY] === undefined) {
      instance[BINDING_KEY] = bindData(instance, sources, binding)
    }
  }
}

function wrapDetach(
  instance: any,
  userDetached: ((...args: any[]) => void) | undefined,
): void {
  const current = instance[BINDING_KEY] as DataBinding | undefined
  if (current) {
    current.dispose()
    instance[BINDING_KEY] = undefined
  }
  userDetached?.call(instance)
}

/**
 * Wraps Component options with store bindings.
 *
 * - Automatic mode maps top-level state/getters into `data`, exposes every
 *   action in `methods`, and sets `$store`.
 * - View mode uses the view's plain values as data and its function values as
 *   component methods; it does not set `$store`.
 * - All data/method/property collisions are errors at registration time.
 * - Binding starts in `attached` and is disposed in `detached`.
 */
export type ConnectedComponentOptions = ConnectComponentOptions & {
  data: Record<string, any>
  methods: Record<string, any>
} & Record<string, any>

export function connectComponent(
  options: ConnectComponentOptions,
): ConnectedComponentOptions {
  if (!options || typeof options !== 'object') {
    throw new TypeError(
      '[westate] connectComponent() requires an options object.',
    )
  }
  if (!options.store) {
    throw new TypeError('[westate] connectComponent() requires a `store`.')
  }

  const {
    store,
    binding,
    data: userData,
    methods: userMethods,
    lifetimes: userLifetimes,
    attached: legacyAttached,
    detached: legacyDetached,
    ...rest
  } = options
  const userProperties = options.properties

  const resolved = isViewFactory(store)
    ? resolveViewMapping(store, binding?.onError)
    : resolveInstanceMapping(store, binding?.onError)

  assertDataKeyCollisions(
    resolved.dataKeys,
    userData ? Object.keys(userData) : [],
    'component data',
  )
  assertDataKeyCollisions(
    resolved.dataKeys,
    userProperties && typeof userProperties === 'object'
      ? Object.keys(userProperties)
      : [],
    'component properties',
  )

  if (resolved.instance !== undefined) {
    const definesStore =
      Object.prototype.hasOwnProperty.call(rest, '$store') ||
      (userData !== undefined &&
        Object.prototype.hasOwnProperty.call(userData, '$store')) ||
      (userMethods !== undefined &&
        Object.prototype.hasOwnProperty.call(userMethods, '$store')) ||
      (userProperties !== undefined &&
        typeof userProperties === 'object' &&
        Object.prototype.hasOwnProperty.call(userProperties, '$store'))
    if (definesStore) {
      throw new Error(
        '[westate] Cannot set "$store": the component already defines it.',
      )
    }
  }

  const mergedData = { ...(userData ?? {}), ...resolved.initialData }
  const mergedMethods: Record<string, any> = { ...(userMethods ?? {}) }
  attachActions(mergedMethods, resolved.actions)

  const componentOptions: Record<string, any> = {
    ...rest,
    data: mergedData,
    methods: mergedMethods,
  }

  const makeAttach = (
    userAttached: ((...args: any[]) => void) | undefined,
  ) =>
    function attached(this: any): void {
      wrapAttach(this, resolved.instance, resolved.sources, binding, userAttached)
    }

  const makeDetach = (
    userDetached: ((...args: any[]) => void) | undefined,
  ) =>
    function detached(this: any): void {
      wrapDetach(this, userDetached)
    }

  if (userLifetimes !== undefined) {
    const lifetimes: Record<string, any> = { ...userLifetimes }
    const lifetimeAttached = lifetimes.attached as
      | ((...args: any[]) => void)
      | undefined
    const lifetimeDetached = lifetimes.detached as
      | ((...args: any[]) => void)
      | undefined

    let consumedLegacyAttached = false
    let consumedLegacyDetached = false

    if (typeof lifetimeAttached === 'function') {
      lifetimes.attached = makeAttach(lifetimeAttached)
    } else if (typeof legacyAttached === 'function') {
      // The legacy hook remains the effective one; wrap it in place.
      componentOptions.attached = makeAttach(legacyAttached)
      consumedLegacyAttached = true
    } else {
      lifetimes.attached = makeAttach(undefined)
    }

    if (typeof lifetimeDetached === 'function') {
      lifetimes.detached = makeDetach(lifetimeDetached)
    } else if (typeof legacyDetached === 'function') {
      componentOptions.detached = makeDetach(legacyDetached)
      consumedLegacyDetached = true
    } else {
      lifetimes.detached = makeDetach(undefined)
    }

    // Preserve user hooks that the framework may still invoke.
    if (!consumedLegacyAttached && typeof legacyAttached === 'function') {
      componentOptions.attached = legacyAttached
    }
    if (!consumedLegacyDetached && typeof legacyDetached === 'function') {
      componentOptions.detached = legacyDetached
    }

    componentOptions.lifetimes = lifetimes
  } else if (
    typeof legacyAttached === 'function' ||
    typeof legacyDetached === 'function'
  ) {
    componentOptions.attached = makeAttach(legacyAttached)
    componentOptions.detached = makeDetach(legacyDetached)
  } else {
    componentOptions.lifetimes = {
      attached: makeAttach(undefined),
      detached: makeDetach(undefined),
    }
  }

  return componentOptions as ConnectedComponentOptions
}
