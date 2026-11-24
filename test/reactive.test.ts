import { describe, expect, it, vi } from 'vitest'
import { isReactive, markRaw, reactive, snapshot, toRaw } from '../src/reactive'
import { batch, computed, effect, untrack } from '../src/reactivity'

describe('reactive', () => {
  it('tracks primitive properties independently', () => {
    const state = reactive({ a: 1, b: 2 })
    const seen: number[] = []
    effect(() => {
      seen.push(state.a)
    })

    state.b = 3
    expect(seen).toEqual([1])

    state.a = 2
    expect(seen).toEqual([1, 2])
  })

  it('tracks nested object mutations', () => {
    const state = reactive({ user: { name: 'Ada', age: 30 } })
    const names: string[] = []
    effect(() => {
      names.push(state.user.name)
    })

    state.user.age = 31
    state.user.name = 'Grace'

    expect(names.at(-1)).toBe('Grace')
    expect(state.user.age).toBe(31)
  })

  it('tracks replacement of nested objects', () => {
    const state = reactive<{ user: { name: string } }>({
      user: { name: 'Ada' },
    })
    const names: string[] = []
    effect(() => {
      names.push(state.user.name)
    })

    state.user = { name: 'Grace' }

    expect(names).toEqual(['Ada', 'Grace'])
  })

  it('works with computed values', () => {
    const state = reactive({ count: 0, other: 0 })
    const double = computed(() => state.count * 2)
    const values: number[] = []
    effect(() => {
      values.push(double())
    })

    state.other++
    expect(values).toEqual([0])

    state.count = 2
    expect(values).toEqual([0, 4])
  })

  it('supports arrays, mutators, and derived selectors', () => {
    const state = reactive({
      todos: [{ title: 'a' }, { title: 'b' }],
    })
    const rendered = computed(() =>
      state.todos.map((todo) => todo.title).join(','),
    )

    expect(rendered()).toBe('a,b')

    state.todos[0]!.title = 'A'
    expect(rendered()).toBe('A,b')

    state.todos.push({ title: 'c' })
    expect(rendered()).toBe('A,b,c')

    state.todos.splice(0, 1)
    expect(rendered()).toBe('b,c')
    expect(state.todos.length).toBe(2)
  })

  it('iterates arrays through proxies', () => {
    const state = reactive({ list: [{ value: 1 }, { value: 2 }] })
    const values = computed(() => {
      let total = 0
      for (const item of state.list) total += item.value
      return total
    })

    expect(values()).toBe(3)
    state.list[1]!.value = 10
    expect(values()).toBe(11)
    state.list.push({ value: 5 })
    expect(values()).toBe(16)
  })

  it('tracks key additions, deletions, and "in"', () => {
    const state = reactive<Record<string, number>>({ a: 1 })
    const keys: string[] = []
    effect(() => {
      keys.push(Object.keys(state).join(','))
    })
    const hasB: boolean[] = []
    effect(() => {
      hasB.push('b' in state)
    })

    state.b = 2
    expect(state.b).toBe(2)
    expect(keys).toEqual(['a', 'a,b'])
    expect(hasB).toEqual([false, true])

    delete state.b
    expect(keys.at(-1)).toBe('a')
    expect(hasB.at(-1)).toBe(false)
  })

  it('batches effects', () => {
    const state = reactive({ count: 0 })
    const seen: number[] = []
    effect(() => {
      seen.push(state.count)
    })

    batch(() => {
      state.count = 1
      state.count = 2
      state.count = 3
    })

    expect(seen).toEqual([0, 3])
  })

  it('supports untrack', () => {
    const state = reactive({ a: 1, b: 2 })
    const seen: number[] = []
    effect(() => {
      seen.push(state.a)
      untrack(() => state.b)
    })

    state.b = 3
    expect(seen).toEqual([1])

    state.a = 2
    expect(seen).toEqual([1, 2])
  })

  it('exposes raw values and detects proxies', () => {
    const raw = { nested: { value: 1 } }
    const state = reactive(raw)

    expect(isReactive(state)).toBe(true)
    expect(isReactive(raw)).toBe(false)
    expect(toRaw(state)).toBe(raw)
    expect(toRaw(state.nested)).toBe(raw.nested)
    expect(reactive(state)).toBe(state)
    expect(Array.isArray(reactive([]))).toBe(true)
  })

  it('markRaw keeps objects untouched', () => {
    const raw = { value: 1 }
    const state = reactive({ raw: markRaw(raw), other: 1 })
    const values: number[] = []
    effect(() => {
      values.push(state.raw.value)
    })

    state.raw.value = 2
    expect(values).toEqual([1])
    expect(snapshot(state.raw)).toBe(raw)
  })

  it('snapshot returns plain deep copies', () => {
    const state = reactive({
      user: { name: 'Ada', tags: ['x'] },
      when: new Date('2020-01-01T00:00:00.000Z'),
    })
    const copy = snapshot(state)

    expect(copy).not.toBe(state)
    expect(copy.user).not.toBe(state.user)
    expect(copy.user.tags).not.toBe(state.user.tags)
    expect(isReactive(copy)).toBe(false)
    expect(copy.when).toBeInstanceOf(Date)
    expect(copy.when.getTime()).toBe(state.when.getTime())

    copy.user.name = 'Grace'
    expect(state.user.name).toBe('Ada')
  })

  it('snapshot tracks nested proxy reads', () => {
    const state = reactive({ user: { name: 'Ada' } })
    let runs = 0
    effect(() => {
      runs++
      snapshot(state.user)
    })

    expect(runs).toBe(1)
    state.user.name = 'Grace'
    expect(runs).toBe(2)
  })

  it('rejects unserialisable state', () => {
    const state = reactive({
      fn: () => undefined,
      big: BigInt(1),
      self: null as unknown,
    })
    expect(() => snapshot(state)).toThrow(/cannot be sent with setData/)

    const cyclic = reactive<{ self?: unknown }>({})
    cyclic.self = cyclic
    expect(() => snapshot(cyclic)).toThrow(/Circular state/)
  })

  it('supports accessor properties with reactive dependencies', () => {
    const raw = {
      first: 'Ada',
      last: 'Lovelace',
      get full(): string {
        return `${this.first} ${this.last}`
      },
    }
    const state = reactive(raw)
    const values: string[] = []
    effect(() => {
      values.push(state.full)
    })

    expect(values).toEqual(['Ada Lovelace'])
    state.first = 'Grace'
    expect(values.at(-1)).toBe('Grace Lovelace')
  })

  it('refuses __proto__ writes and keeps snapshot prototypes clean', () => {
    const state = reactive({ a: 1 })
    expect(Reflect.set(state, '__proto__', { polluted: true })).toBe(false)
    expect(({} as Record<string, unknown>).polluted).toBeUndefined()

    const raw = JSON.parse('{"__proto__":{"polluted":true},"safe":1}')
    const cloned = snapshot(reactive(raw))
    expect(Object.getPrototypeOf(cloned)).toBe(Object.prototype)
    expect(Object.prototype.hasOwnProperty.call(cloned, '__proto__')).toBe(true)
    expect(({} as Record<string, unknown>).polluted).toBeUndefined()
  })

  it('preserves inherited object behaviour', () => {
    const state = reactive({ a: 1 })
    expect(typeof state.toString).toBe('function')
    expect(state.toString()).toBe('[object Object]')
    expect(Object.prototype.hasOwnProperty.call(state, 'toString')).toBe(false)
  })

  it('supports defineProperty, array length, and symbol keys', () => {
    const state = reactive<Record<string | symbol, any>>({ list: [1, 2, 3] })
    const seen: number[] = []
    effect(() => {
      seen.push(state.list.length)
    })

    state.list.length = 1
    expect(seen.at(-1)).toBe(1)
    expect(state.list).toEqual([1])

    Object.defineProperty(state, 'defined', {
      configurable: true,
      enumerable: true,
      writable: true,
      value: 42,
    })
    expect(state.defined).toBe(42)
    expect(Object.keys(state)).toContain('defined')

    const token = Symbol('token')
    state[token] = 'x'
    expect(state[token]).toBe('x')
    delete state[token]
    expect(state[token]).toBeUndefined()
  })

  it('returns non-plain roots untouched', () => {
    const map = new Map()
    const date = new Date()
    expect(reactive(map as never)).toBe(map)
    expect(reactive(date as never)).toBe(date)
  })

  it('does not treat non-plain objects as reactive', () => {
    const date = new Date()
    const map = new Map()
    const state = reactive({ date, map })
    expect(state.date).toBe(date)
    expect(state.map).toBe(map)
  })

  it('warns for invalid reactive() input in dev mode', async () => {
    const { setDevMode } = await import('../src/env')
    setDevMode(true)
    const spy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    expect(reactive(1 as never)).toBe(1)
    expect(spy).toHaveBeenCalled()
    setDevMode(false)
    spy.mockRestore()
  })
})
