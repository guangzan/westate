/**
 * Public API: setup stores, state primitives, automatic page/component
 * integration, manual binding and persistence.
 */
export {
  defineStore,
  type DeepReadonly,
  type DeepWritable,
  type Store,
  type StoreState,
} from './store'

export {
  computed,
  signal,
  type Computed,
  type ReadonlySignal,
  type Signal,
} from './signals'

export { action, batch, effect, untracked, type EffectStop } from './reactivity'

export { snapshot } from './reactive'

export {
  bindData,
  type DataBinding,
  type SetDataInstance,
  type SourceMap,
} from './binding'

export { defineConfig, type DefineConfigOptions } from './config'

export { selectState } from './selection'

export {
  persistStore,
  type MaybePromise,
  type PersistHandle,
  type PersistOptions,
  type PersistPath,
  type PersistStorage,
} from './persist'
