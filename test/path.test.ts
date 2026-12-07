import { describe, expect, it } from 'vitest'
import { getByPath, parsePath, setByPath } from '../src/path'

describe('path helpers', () => {
  it('rejects non-string paths', () => {
    expect(() => parsePath(1 as never)).toThrow(/must be a string/)
  })

  it('parses dotted and bracket paths', () => {
    expect(parsePath('user.name')).toEqual(['user', 'name'])
    expect(parsePath('todos[0].title')).toEqual(['todos', 0, 'title'])
    expect(parsePath('')).toEqual([])
  })

  it('rejects unsafe segments', () => {
    expect(() => parsePath('__proto__.x')).toThrow(/Unsafe/)
    expect(() => parsePath('a.constructor')).toThrow(/Unsafe/)
  })

  it('reads and writes paths', () => {
    const target: Record<string, any> = { user: { name: 'Ada' }, list: [1, 2] }
    expect(getByPath(target, 'user.name')).toBe('Ada')
    expect(getByPath(target, 'list[1]')).toBe(2)
    expect(getByPath(target, 'missing.deep')).toBeUndefined()

    setByPath(target, 'user.name', 'Grace')
    setByPath(target, 'list[0]', 9)
    setByPath(target, 'new.nested.value', 1)
    setByPath(target, 'matrix[0][1]', 5)
    expect(target.matrix[0][1]).toBe(5)

    expect(target.user.name).toBe('Grace')
    expect(target.list[0]).toBe(9)
    expect(target.new.nested.value).toBe(1)
  })

  it('keeps non-canonical numeric-looking keys as strings', () => {
    expect(parsePath('007')).toEqual(['007'])
    expect(parsePath('0')).toEqual([0])
    expect(parsePath('10')).toEqual([10])

    const target: Record<string, unknown> = { '007': 1, 7: 2 }
    expect(getByPath(target, '7')).toBe(2)
    expect(getByPath(target, '007')).toBe(1)
  })

  it('throws when an intermediate segment is a primitive', () => {
    expect(() => setByPath({ a: 1 }, 'a.b', 2)).toThrow(/not an object/)
    expect(() => setByPath({}, '', 1)).toThrow(/empty path/)
  })

  it('can skip missing intermediate segments instead of creating them', () => {
    const target: Record<string, any> = { user: null, list: [], profile: {} }

    expect(setByPath(target, 'user.name', 'Ada', { create: false })).toBe(false)
    expect(setByPath(target, 'list[0].title', 'x', { create: false })).toBe(
      false,
    )
    expect(setByPath(target, 'profile.name', 'Ada', { create: false })).toBe(
      true,
    )
    expect(
      setByPath({ a: 1 }, 'a.b', 2, { create: false }),
    ).toBe(false)

    expect(target.user).toBeNull()
    expect(target.list).toEqual([])
    expect(target.profile.name).toBe('Ada')
  })
})
