import { describe, expect, it } from 'vitest'
import * as westate from '../src/index'

describe('public API surface', () => {
  it('exposes every public API from the main entry', () => {
    expect(Object.keys(westate).sort()).toEqual([
      'action',
      'batch',
      'bindData',
      'computed',
      'defineConfig',
      'defineStore',
      'effect',
      'persistStore',
      'signal',
      'snapshot',
      'untracked',
    ])
  })
})
