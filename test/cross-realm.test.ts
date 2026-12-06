import vm from 'node:vm'
import { describe, expect, it } from 'vitest'
import { deepEqual, isPlainObject } from '../src/equal'
import { snapshot } from '../src/reactive'

/**
 * A mini-program page can hand westate data created in another JS realm
 * (`instance.data` under an isolated page context). Those objects have a
 * different Object.prototype, so identity checks must not reject them.
 */
const foreign = vm.createContext({})
const foreignGroup = vm.runInContext(
  '({ id: "recent", tools: [{ id: "barcode" }] })',
  foreign,
) as Record<string, unknown>
const foreignDate = vm.runInContext('new Date(1700000000000)', foreign) as Date

describe('cross-realm values', () => {
  it('treats foreign plain objects as plain', () => {
    expect(Object.getPrototypeOf(foreignGroup)).not.toBe(Object.prototype)
    expect(isPlainObject(foreignGroup)).toBe(true)
    expect(
      deepEqual(foreignGroup, { id: 'recent', tools: [{ id: 'barcode' }] }),
    ).toBe(true)
  })

  it('snapshots foreign plain objects and dates', () => {
    const copy = snapshot({ group: foreignGroup, when: foreignDate })
    expect(copy).toEqual({
      group: { id: 'recent', tools: [{ id: 'barcode' }] },
      when: new Date(1700000000000),
    })
    expect(copy.when).toBeInstanceOf(Date)
  })

  it('still rejects class instances', () => {
    class ForeignClass {
      value = 1
    }
    expect(isPlainObject(new ForeignClass())).toBe(false)
    expect(() => snapshot(new ForeignClass())).toThrow(TypeError)
  })
})
