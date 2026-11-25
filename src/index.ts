/**
 * Public API: setup stores, state primitives and automatic page/component
 * integration. Binding handles, low-level primitives and persistence live in
 * their own subpaths (`westate/advanced`, `westate/persist`).
 */
export {
  defineStore,
  type Store,
  type StoreState,
  type SubscribeOptions,
} from './store'

export { batch } from './reactivity'

export { computed, signal, type Computed, type Signal } from './signals'

export { reactive, snapshot } from './reactive'

export { type BindOptions } from './binding'

export { defineConfig, type DefineConfigOptions } from './config'
