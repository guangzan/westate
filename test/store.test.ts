import { describe, expect, it, vi } from 'vitest'
import { defineStore } from '../src/store'
import { flushTaskQueue } from '../src/scheduler'

function createCounter() {
  return defineStore({
    state: () => ({
      count: 0,
      user: { name: 'Ada' },
      items: [] as string[],
    }),
    getters: {
      double: (state) => state.count * 2,
      greeting: (state) => `Hello ${state.user.name}`,
    },
    actions: {
      increment(step = 1) {
        this.count += step
      },
      addItem(item: string) {
        this.items.push(item)
      },
      rename(name: string) {
        this.user.name = name
      },
    },
  })
}

describe('defineStore', () => {
  it('rejects the legacy two-argument signature', () => {
    expect(() =>
      (defineStore as any)('legacy', { state: () => ({}) }),
    ).toThrow(/options object/)
  })

  it('exposes state, getters, and actions', () => {
    const store = createCounter()
    expect(store.count).toBe(0)
    expect(store.double).toBe(0)
    expect(store.greeting).toBe('Hello Ada')

    store.increment(2)
    expect(store.count).toBe(2)
    expect(store.double).toBe(4)

    store.addItem('a')
    expect(store.items).toEqual(['a'])

    store.rename('Grace')
    expect(store.user.name).toBe('Grace')
    expect(store.greeting).toBe('Hello Grace')
  })

  it('batches writes inside a single action', () => {
    const store = defineStore({
      state: () => ({ a: 0, b: 0 }),
      actions: {
        resetBoth() {
          this.a = 1
          this.b = 2
        },
      },
    })
    const calls: Array<{ a: number; b: number }> = []
    store.$subscribe((value) => calls.push({ a: value.a, b: value.b }))
    store.resetBoth()
    expect(calls).toEqual([{ a: 1, b: 2 }])
  })

  it('rejects state/getter/action name collisions', () => {
    expect(() =>
      defineStore({
        state: () => ({ count: 0 }),
        getters: { count: (state) => state.count },
      }),
    ).toThrow(/state and getter/)
    expect(() =>
      defineStore({
        state: () => ({ count: 0 }),
        actions: { count() {} },
      }),
    ).toThrow(/state and action/)
    expect(() =>
      defineStore({
        state: () => ({}),
        getters: { value: () => 1 },
        actions: { value() {} },
      }),
    ).toThrow(/getter and an action/)
  })

  it('supports method getters using this', () => {
    const store = defineStore({
      state: () => ({ a: 1, b: 2 }),
      getters: {
        sum(): number {
          return this.a + this.b
        },
      },
      actions: {
        read(): number {
          return this.sum
        },
      },
    })

    expect(store.sum).toBe(3)
    expect(store.read()).toBe(3)
    store.a = 5
    expect(store.sum).toBe(7)
  })

  it('exposes $state', () => {
    const store = createCounter()
    expect(store.$state.count).toBe(0)
    store.$state.count = 4
    expect(store.count).toBe(4)
  })

  it('patches and resets state', () => {
    const store = createCounter()
    store.increment(5)
    store.addItem('x')

    store.$patch({ count: 2 })
    expect(store.count).toBe(2)
    expect(store.items).toEqual(['x'])

    store.$patch((state) => {
      state.count = 3
      state.user.name = 'Grace'
    })
    expect(store.count).toBe(3)
    expect(store.user.name).toBe('Grace')

    store.$reset()
    expect(store.count).toBe(0)
    expect(store.user.name).toBe('Ada')
    expect(store.items).toEqual([])
  })

  it('ignores __proto__ in $patch', () => {
    const store = createCounter()
    const partial = { count: 2 }
    Object.defineProperty(partial, '__proto__', {
      value: { polluted: true },
      enumerable: true,
      configurable: true,
    })
    store.$patch(partial)
    expect(store.count).toBe(2)
    expect(({} as Record<string, unknown>).polluted).toBeUndefined()
    expect(Reflect.set(store, '__proto__', { polluted: true })).toBe(false)
  })

  it('$reset removes keys added after creation', () => {
    const store = defineStore({
      state: () => ({ a: 1 }) as Record<string, number>,
    })
    store.a = 2
    ;(store as Record<string, unknown>).extra = 3
    expect(store.$state.extra).toBe(3)

    store.$reset()
    expect(store.$state).toEqual({ a: 1 })
  })

  it('subscribes to whole state', () => {
    const store = createCounter()
    const calls: Array<[number, number]> = []
    const stop = store.$subscribe((value, previous) => {
      calls.push([value.count, previous.count])
    })

    store.increment()
    store.increment()

    expect(calls).toEqual([
      [1, 0],
      [2, 1],
    ])
    stop()
    store.increment()
    expect(calls).toHaveLength(2)
  })

  it('subscribes to paths and selects values', () => {
    const store = createCounter()
    const paths: Array<Record<string, unknown>> = []
    store.$subscribe((value) => paths.push(value), {
      paths: ['count', 'user.name'],
    })

    store.increment()
    expect(paths).toEqual([{ count: 1, 'user.name': 'Ada' }])

    store.rename('Grace')
    expect(paths.at(-1)).toEqual({ count: 1, 'user.name': 'Grace' })

    const selected: number[] = []
    store.$subscribe((value) => selected.push(value), {
      selector: (state) => state.count,
    })
    store.increment()
    expect(selected).toEqual([2])
  })

  it('supports immediate and post-flush subscriptions', () => {
    const store = createCounter()
    const seen: number[] = []
    store.$subscribe((value) => seen.push(value.count), {
      immediate: true,
      flush: 'post',
    })
    expect(seen).toEqual([0])

    store.increment()
    store.increment()
    expect(seen).toEqual([0])

    flushTaskQueue()
    expect(seen).toEqual([0, 2])
  })

  it('catches subscriber errors', () => {
    const store = createCounter()
    const onError = vi.fn()
    store.$subscribe(
      () => {
        throw new Error('boom')
      },
      { onError },
    )
    store.increment()
    expect(onError).toHaveBeenCalledTimes(1)
  })

  it('disposes subscriptions', () => {
    const store = createCounter()
    const callback = vi.fn()
    store.$subscribe(callback)
    store.$dispose()
    expect(store.$disposed).toBe(true)
    store.increment()
    expect(callback).not.toHaveBeenCalled()
  })

  it('rejects reserved names', () => {
    expect(() =>
      defineStore({
        state: () => ({}),
        getters: { $value: () => 1 },
      }),
    ).toThrow(/reserved getter/)
    expect(() =>
      defineStore({
        state: () => ({}),
        actions: { $run() {} },
      }),
    ).toThrow(/reserved action/)
  })

  it('ignores subscriptions after disposal and invalid patches', () => {
    const store = createCounter()
    store.$dispose()
    const callback = vi.fn()
    const stop = store.$subscribe(callback)
    expect(typeof stop).toBe('function')
    stop()
    store.$patch(null as never)
    expect(store.count).toBe(0)
  })

  it('prevents assigning to getters, actions, and special keys', () => {
    const store = createCounter()
    expect(Reflect.set(store, 'double', 1)).toBe(false)
    expect(Reflect.set(store, 'increment', () => undefined)).toBe(false)
    expect(Reflect.set(store, '$state', {})).toBe(false)
    expect(Reflect.deleteProperty(store, 'count')).toBe(false)
  })

  it('enumerates state, getters, and actions', () => {
    const store = createCounter()
    const keys = Object.keys(store)
    expect(keys).toEqual(
      expect.arrayContaining(['count', 'user', 'items', 'double', 'increment']),
    )
    expect(keys).not.toContain('$state')
    expect('double' in store).toBe(true)
    expect('missing' in store).toBe(false)
  })
})
