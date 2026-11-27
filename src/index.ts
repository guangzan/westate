/**
 * Public API: setup stores, state primitives, automatic page/component
 * integration, manual binding and persistence.
 */
export {
  defineStore,
  type Store,
  type StoreState,
  type SubscribeOptions,
} from './store'

export { computed, signal, type Computed, type Signal } from './signals'

export { snapshot } from './reactive'

export {
  bindData,
  type DataBinding,
  type SetDataInstance,
  type SourceMap,
} from './binding'

export { defineConfig, type DefineConfigOptions } from './config'

export {
  persistStore,
  type MaybePromise,
  type PersistHandle,
  type PersistOptions,
  type PersistStorage,
} from './persist'
