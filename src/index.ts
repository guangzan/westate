/**
 * Public API: store definition and automatic page/component integration.
 * Binding handles, advanced primitives and persistence live in their own
 * subpaths (`westate/advanced`, `westate/persist`).
 */
export {
  defineStore,
  type DefineStoreOptions,
  type Store,
  type SubscribeOptions,
} from './store'

export { type BindOptions } from './binding'

export { defineConfig, type DefineConfigOptions } from './config'
