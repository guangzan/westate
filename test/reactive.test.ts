import { describe, expect, it, vi } from 'vitest'
import {
  isReactive,
  lockReactiveKeys,
  markRaw,
  reactive,
  readonlyView,
  snapshot,
  toRaw,
} from '../src/reactive'
import { batch, computed, effect, signal, untracked } from '../src/reactivity'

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

  it('preserves negative zero after a property has been read', () => {
    const state = reactive({ value: 0 })
    expect(state.value).toBe(0)

    state.value = -0
    expect(Object.is(state.value, -0)).toBe(true)

    state.value = 0
    expect(Object.is(state.value, 0)).toBe(true)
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

  it('supports untracked', () => {
    const state = reactive({ a: 1, b: 2 })
    const seen: number[] = []
    effect(() => {
      seen.push(state.a)
      untracked(() => state.b)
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

  it('routes accessor writes through the proxy and tracks getter deps', () => {
    const state = reactive({
      first: 'Ada',
      last: 'Lovelace',
      age: 30,
      get full(): string {
        return `${this.first} ${this.last}`
      },
      set full(next: string) {
        const [first, last] = next.split(' ')
        this.first = first!
        this.last = last!
      },
    })
    const firsts: string[] = []
    const fulls: string[] = []
    effect(() => {
      firsts.push(state.first)
    })
    effect(() => {
      fulls.push(state.full)
    })

    state.age = 31
    expect(firsts).toEqual(['Ada'])
    expect(fulls).toEqual(['Ada Lovelace'])

    state.full = 'Grace Hopper'
    expect(state.first).toBe('Grace')
    expect(state.last).toBe('Hopper')
    expect(state.full).toBe('Grace Hopper')
    expect(firsts).toEqual(['Ada', 'Grace'])
    expect(fulls).toEqual(['Ada Lovelace', 'Grace Hopper'])
  })

  it('invokes accessor setters even when the getter value is unchanged', () => {
    const written: number[] = []
    const state = reactive({
      get flag(): number {
        return 1
      },
      set flag(value: number) {
        written.push(value)
      },
    })

    state.flag = 1
    expect(written).toEqual([1])
  })

  it('invokes setter-only accessors', () => {
    const written: unknown[] = []
    const raw: Record<string, unknown> = {}
    Object.defineProperty(raw, 'value', {
      configurable: true,
      set(value: unknown) {
        written.push(value)
      },
    })
    const state = reactive(raw)

    state.value = undefined
    expect(written).toEqual([undefined])
  })

  it('tracks nested changes through accessor results', () => {
    const state = reactive({
      user: { name: 'Ada' },
      get view() {
        return this.user
      },
    })
    let runs = 0
    effect(() => {
      runs++
      void state.view
    })

    state.user.name = 'Grace'
    expect(runs).toBe(2)
  })

  it('supports deleting and defining array elements', () => {
    const state = reactive({ list: [1, 2, 3] })
    const keys: string[] = []
    effect(() => {
      keys.push(Object.keys(state.list).join(','))
    })

    delete (state.list as unknown as Record<number, number>)[0]
    expect(state.list[0]).toBeUndefined()
    expect(state.list.length).toBe(3)
    expect(keys.at(-1)).toBe('1,2')

    Object.defineProperty(state.list, '0', {
      value: 9,
      writable: true,
      configurable: true,
      enumerable: true,
    })
    expect(state.list[0]).toBe(9)
    expect(keys.at(-1)).toBe('0,1,2')
  })

  it('treats writing to an array hole as a key addition', () => {
    const state = reactive({ list: new Array<number | undefined>(2) })
    const keys: string[] = []
    effect(() => {
      keys.push(Object.keys(state.list).join(','))
    })

    state.list[0] = undefined
    expect(keys).toEqual(['', '0'])
  })

  it('keeps array mutator results reactive', () => {
    const state = reactive({ list: [{ x: 1 }, { x: 2 }] })
    const removed = state.list.splice(0, 1)
    expect(isReactive(removed[0])).toBe(true)

    let runs = 0
    effect(() => {
      runs++
      void removed[0]!.x
    })
    removed[0]!.x = 5
    expect(runs).toBe(2)

    const sorted = state.list.sort()
    expect(sorted).toBe(state.list)
    expect(isReactive(sorted)).toBe(true)
  })

  it('reuses proxies for already-reactive nested values', () => {
    const child = reactive({ x: 1 })
    const root = reactive({ child })

    expect(root.child).toBe(child)
    expect(toRaw(root.child)).toBe(toRaw(child))
  })

  it('tracks symbol-keyed nested values', () => {
    const token = Symbol('nested')
    const state = reactive({ [token]: { value: 1 } })
    let runs = 0
    effect(() => {
      runs++
      void state[token].value
    })

    state[token].value = 2
    expect(runs).toBe(2)
  })

  it('tracks key additions when defining accessors', () => {
    const state = reactive<Record<string, number>>({ a: 1 })
    const keys: string[] = []
    effect(() => {
      keys.push(Object.keys(state).join(','))
    })

    Object.defineProperty(state, 'b', {
      get() {
        return 2
      },
      enumerable: true,
      configurable: true,
    })
    expect(state.b).toBe(2)
    expect(keys).toEqual(['a', 'a,b'])
  })

  it('switches between data and accessor properties', () => {
    const state = reactive<Record<string, number>>({ a: 1 })
    const seen: number[] = []
    effect(() => {
      seen.push(state.a!)
    })

    Object.defineProperty(state, 'a', {
      get() {
        return 2
      },
      enumerable: true,
      configurable: true,
    })
    expect(seen.at(-1)).toBe(2)

    Object.defineProperty(state, 'a', {
      value: 3,
      writable: true,
      enumerable: true,
      configurable: true,
    })
    expect(seen.at(-1)).toBe(3)
  })

  it('notifies existing readers when a data property becomes an accessor', () => {
    const state = reactive<Record<string, number | undefined>>({ a: undefined })
    const seen: Array<number | undefined> = []
    effect(() => {
      seen.push(state.a)
    })

    Object.defineProperty(state, 'a', {
      get() {
        return 2
      },
      enumerable: true,
      configurable: true,
    })
    expect(seen.at(-1)).toBe(2)
  })

  it('invalidates accessor readers when a setter only updates a closure', () => {
    let backing = 1
    const state = reactive({
      get value() {
        return backing
      },
      set value(next: number) {
        backing = next
      },
    })
    const seen: number[] = []
    effect(() => {
      seen.push(state.value)
    })

    state.value = 2
    expect(state.value).toBe(2)
    expect(seen).toEqual([1, 2])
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

  it('rejects non-plain values in snapshot', () => {
    expect(() => snapshot(reactive({ map: new Map() }))).toThrow(
      /is a Map/,
    )
    expect(() => snapshot(reactive({ set: new Set() }))).toThrow(
      /is a Set/,
    )
    class Box {
      value = 1
    }
    expect(() => snapshot(reactive({ box: new Box() }))).toThrow(
      /is a Object/,
    )
  })

  it('does not expose a raw-proxy escape hatch through Symbol.for', () => {
    const state = reactive({ count: 0 })
    expect(
      (state as Record<PropertyKey, unknown>)[Symbol.for('xinhao.raw')],
    ).toBeUndefined()
    expect(
      (state as Record<PropertyKey, unknown>)[Symbol.for('xinhao.isReactive')],
    ).toBeUndefined()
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

  it('reads frozen objects and arrays without violating proxy invariants', () => {
    const nested = { n: 1 }
    const frozen = Object.freeze({ nested })
    const frozenList = Object.freeze([nested, { n: 2 }])
    const state = reactive({ frozen, list: frozenList })

    expect(state.frozen.nested).toBe(nested)
    expect(state.list[0]).toBe(nested)
    expect(state.list.length).toBe(2)
    expect(snapshot(state)).toEqual({
      frozen: { nested: { n: 1 } },
      list: [{ n: 1 }, { n: 2 }],
    })
  })

  it('searches arrays by raw or proxied identity', () => {
    const first = { id: 1 }
    const second = { id: 2 }
    const state = reactive({ list: [first, second] })

    expect(state.list.includes(first)).toBe(true)
    expect(state.list.indexOf(second)).toBe(1)
    expect(state.list.lastIndexOf(first)).toBe(0)
    expect(state.list.indexOf(first, 1)).toBe(-1)
    expect(state.list.includes({ id: 1 })).toBe(false)
    expect(state.list.includes(state.list[0]!)).toBe(true)
  })

  it('contains a throwing effect without starving later effects', () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const count = signal(0)
    const seen: number[] = []
    const stopBad = effect(() => {
      if (count() === 1) throw new Error('boom')
    })
    const stopGood = effect(() => {
      seen.push(count())
    })

    try {
      expect(() => {
        count(1)
      }).not.toThrow()
      expect(seen).toEqual([0, 1])
      expect(errorSpy).toHaveBeenCalledTimes(1)

      count(2)
      expect(seen).toEqual([0, 1, 2])
      expect(errorSpy).toHaveBeenCalledTimes(1)
    } finally {
      stopBad()
      stopGood()
      errorSpy.mockRestore()
    }
  })

  it('keeps inherited array members unwrapped', () => {
    const state = reactive({ list: [1] })
    const prototype = (state.list as unknown as { __proto__: unknown }).__proto__
    expect(prototype).toBe(Array.prototype)
    expect(isReactive(prototype)).toBe(false)
  })

  it('tracks array searches inside effects', () => {
    const state = reactive({ list: [1] })
    const seen: boolean[] = []
    effect(() => {
      seen.push(state.list.includes(1))
    })

    state.list.push(2)
    expect(seen).toEqual([true, true])
    state.list.splice(0, 2)
    expect(seen).toEqual([true, true, false])
  })
})

describe('reactive edge cases', () => {
  it('returns function array entries untouched', () => {
    const fn = () => 1
    const list = reactive([fn])
    expect(list[0]).toBe(fn)
  })

  it('ignores locked key writes, deletes and definitions', async () => {
    const { setDevMode } = await import('../src/env')
    setDevMode(true)
    const spy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const state = reactive({ a: 1 })
    lockReactiveKeys(state, ['a'])

    ;(state as Record<string, unknown>).b = 2
    delete (state as Record<string, unknown>).b
    Object.defineProperty(state, 'b', { value: 3 })
    expect('b' in state).toBe(false)
    expect(spy).toHaveBeenCalledTimes(3)

    setDevMode(false)
    spy.mockRestore()
  })

  it('refuses __proto__ writes and definitions', () => {
    const state = reactive({})
    expect(Reflect.set(state, '__proto__', { polluted: true })).toBe(false)
    expect(Reflect.defineProperty(state, '__proto__', { value: {} })).toBe(false)
    expect(({} as { polluted?: boolean }).polluted).toBeUndefined()
  })

  it('writes symbol keys on arrays', () => {
    const key = Symbol('marker')
    const list = reactive([1])
    ;(list as unknown as Record<symbol, unknown>)[key] = 2
    expect((list as unknown as Record<symbol, unknown>)[key]).toBe(2)
  })

  it('deletes accessor properties and invalidates their cache', () => {
    const state = reactive({
      get a() {
        return 1
      },
      set a(_next: number) {},
    })

    expect(state.a).toBe(1)
    delete (state as { a?: number }).a
    expect('a' in state).toBe(false)
  })

  it('warns for non-plain reactive input in dev mode', async () => {
    const { setDevMode } = await import('../src/env')
    setDevMode(true)
    const spy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const map = new Map()
    expect(reactive(map)).toBe(map)
    expect(spy).toHaveBeenCalled()
    setDevMode(false)
    spy.mockRestore()
  })

  it('detects circular arrays', () => {
    const list: unknown[] = []
    list.push(list)
    expect(() => snapshot(list)).toThrow(/Circular state/)
  })

  it('detects circular objects', () => {
    const value: Record<string, unknown> = {}
    value.self = value
    expect(() => snapshot(value)).toThrow(/Circular state/)
  })

  it('covers array writes, deletes and mutator results', () => {
    const state = reactive({ list: [1, 2, 3] })
    state.list.length = 3
    state.list[0] = 1
    state.list[1] = 42
    state.list[5] = 9
    expect(state.list.length).toBe(6)
    expect(delete (state.list as unknown as Record<number, number>)[100]).toBe(
      true,
    )
    expect(state.list.push(4)).toBe(7)
    expect(Reflect.deleteProperty(state, 'missing')).toBe(true)

    Object.defineProperty(state.list, '1', {
      configurable: true,
      enumerable: true,
      writable: true,
      value: 8,
    })
    expect(state.list[1]).toBe(8)
  })

  it('notifies readers when a value property is redefined', () => {
    const state = reactive({ a: 1 })
    expect(state.a).toBe(1)
    Object.defineProperty(state, 'a', {
      configurable: true,
      enumerable: true,
      writable: true,
      value: 2,
    })
    expect(state.a).toBe(2)
  })

  it('covers same-value writes and getter-only accessors', () => {
    const state = reactive({ a: 1, get b() { return 2 } })
    state.a = 1
    expect(state.a).toBe(1)
    expect(Reflect.set(state, 'b', 3)).toBe(false)
    expect(state.b).toBe(2)
  })

  it('rejects deleting a non-configurable property', () => {
    const state = reactive({ fixed: 1 })
    Object.defineProperty(toRaw(state), 'fixed', {
      configurable: false,
      enumerable: true,
      writable: true,
      value: 1,
    })
    expect(Reflect.deleteProperty(state, 'fixed')).toBe(false)
  })

  it('reports failed defineProperty calls', () => {
    const state = reactive({ a: 1 })
    Object.defineProperty(toRaw(state), 'a', {
      configurable: false,
      enumerable: true,
      writable: false,
      value: 1,
    })
    expect(Reflect.defineProperty(state, 'a', { value: 2 })).toBe(false)

    const list = reactive([1, 2])
    Object.defineProperty(toRaw(list), '0', {
      configurable: false,
      enumerable: true,
      writable: false,
      value: 1,
    })
    expect(Reflect.defineProperty(list, '0', { value: 2 })).toBe(false)
  })

  it('bumps array keys when defineProperty extends the array', () => {
    const list = reactive([1, 2])
    Object.defineProperty(list, '5', {
      configurable: true,
      enumerable: true,
      writable: true,
      value: 9,
    })
    expect(list.length).toBe(6)
  })

  it('redefines an accessor and switches it back to data', () => {
    const state = reactive({
      get a() {
        return 1
      },
      set a(_value: number) {},
    })

    expect(state.a).toBe(1)
    Object.defineProperty(state, 'a', {
      configurable: true,
      enumerable: true,
      get: () => 2,
      set: () => {},
    })
    expect(state.a).toBe(2)

    Object.defineProperty(state, 'a', {
      configurable: true,
      enumerable: true,
      writable: true,
      value: 5,
    })
    expect(state.a).toBe(5)
  })

  it('returns marked-raw and non-plain values from readonly views', () => {
    const raw = { a: 1 }
    expect(readonlyView(markRaw(raw))).toBe(raw)
    const map = new Map()
    expect(readonlyView(map)).toBe(map)
  })

  it('ignores locking keys on a non-reactive object', () => {
    expect(() => lockReactiveKeys({}, ['a'])).not.toThrow()
  })

  it('warns when writing __proto__ in dev mode', async () => {
    const { setDevMode } = await import('../src/env')
    setDevMode(true)
    const spy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const state = reactive({})
    Reflect.set(state, '__proto__', {})
    Reflect.defineProperty(state, '__proto__', { value: {} })
    expect(spy).toHaveBeenCalled()
    setDevMode(false)
    spy.mockRestore()
  })
})

describe('readonly views', () => {
  it('rejects prototype and extensibility changes', () => {
    const view = readonlyView({ a: 1 })
    expect(() => Object.setPrototypeOf(view, null)).toThrow(TypeError)
    expect(() => Object.preventExtensions(view)).toThrow(TypeError)
    expect(() => Object.defineProperty(view, 'a', { value: 2 })).toThrow(TypeError)
  })

  it('wraps getter descriptors and leaves setter-only descriptors', () => {
    const view = readonlyView({
      get nested() {
        return { a: 1 }
      },
      set other(_value: number) {},
    })

    const getter = Object.getOwnPropertyDescriptor(view, 'nested')
    expect(getter?.get?.()).toEqual({ a: 1 })

    const setter = Object.getOwnPropertyDescriptor(view, 'other')
    expect(setter?.get).toBeUndefined()
  })

  it('creates a view for raw objects and reuses it', () => {
    const raw = { nested: { a: 1 } }
    const view = readonlyView(raw)
    expect(view.nested.a).toBe(1)
    expect(readonlyView(view)).toBe(view)
  })
})
