import { describe, expect, it } from 'vitest'
import * as advanced from '../src/advanced'
import * as main from '../src/index'

describe('public API surface', () => {
  it('keeps the main entry intentionally small', () => {
    expect(Object.keys(main).sort()).toEqual([
      'batch',
      'computed',
      'defineConfig',
      'defineStore',
      'reactive',
      'signal',
      'snapshot',
    ])
  })

  it('exposes only opt-in capabilities from advanced', () => {
    expect(Object.keys(advanced).sort()).toEqual([
      'batch',
      'bindData',
      'flushTaskQueue',
      'getBinding',
      'isReactive',
      'markRaw',
      'reactive',
      'snapshot',
      'toRaw',
    ])
  })
})
