/**
 * Internal store metadata used by the automatic binding layer.
 *
 * Kept in a separate module so `binding.ts` does not have to depend on the
 * store implementation (and to avoid an import cycle).
 */
import { getShared } from './shared'

export interface StoreMeta {
  readonly getterKeys: readonly string[]
  readonly actionKeys: readonly string[]
}

export function setStoreMeta(store: object, meta: StoreMeta): void {
  getShared().storeMeta.set(store, meta)
}

export function getStoreMeta(store: object): StoreMeta | undefined {
  return getShared().storeMeta.get(store)
}
