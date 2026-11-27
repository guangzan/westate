import { describe, expect, it } from 'vitest'
import * as westate from '../src/index'

describe('public API surface', () => {
  it('exposes every public API from the main entry', () => {
    expect(Object.keys(westate).sort()).toEqual([
      'bindData',
      'computed',
      'defineConfig',
      'defineStore',
      'persistStore',
      'signal',
      'snapshot',
    ])
  })
})
