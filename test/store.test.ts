import { afterEach, describe, expect, it, vi } from 'vitest'
import { setDevMode } from '../src/env'
import { isReactive, reactive, snapshot, toRaw } from '../src/reactive'
import { effect } from '../src/reactivity'
import { flushTaskQueue } from '../src/scheduler'
import { signal, computed } from '../src/signals'
import { defineStore } from '../src/store'

afterEach(() => {
  setDevMode(false)
  vi.restoreAllMocks()
})

function createCounter() {
  return defineStore(() => {
    const count = signal(0)
    const user = signal({ name: 'Ada' })
    const items = signal<string[]>([])
    const double = computed(() => count.value * 2)
    const greeting = computed(() => `Hello ${user.value.name}`)
    function increment(step = 1) {
      count.value = count.value + step
    }
    function addItem(item: string) {
      items.value.push(item)
    }
    function rename(name: string) {
      user.value.name = name
    }
    function read(): number {
      return count.value
    }
    return {
      count,
      user,
      items,
      double,
      greeting,
      increment,
      addItem,
      rename,
      read,
    }
  })
}

function silenceWarnings() {
  setDevMode(true)
  return vi.spyOn(console, 'warn').mockImplementation(() => {})
}

describe('defineStore', () => {
  it('rejects the legacy options form and non-function setups', () => {
    expect(() =>
      (defineStore as any)({ state: () => ({}) }),
    ).toThrow(/setup function/)
    expect(() =>
      (defineStore as any)('legacy', { state: () => ({}) }),
    ).toThrow(/setup function/)
    expect(() => (defineStore as any)(null)).toThrow(/setup function/)
  })

  it('exposes state, getters and actions', () => {
    const store = createCounter()
    expect(store.count).toBe(0)
    expect(store.double).toBe(0)
    expect(store.greeting).toBe('Hello Ada')
    expect(store.read()).toBe(0)

    store.increment(2)
    expect(store.count).toBe(2)
    expect(store.double).toBe(4)
    expect(store.read()).toBe(2)

    store.addItem('a')
    expect(store.items).toEqual(['a'])
    expect(isReactive(store.items)).toBe(true)

    store.rename('Grace')
    expect(store.user.name).toBe('Grace')
    expect(store.greeting).toBe('Hello Grace')
    expect(isReactive(store.user)).toBe(true)
    expect(toRaw(store.user)).toEqual({ name: 'Grace' })
  })

  it('keeps zero-argument actions and computed getters distinct', () => {
    const store = defineStore(() => {
      const count = signal(1)
      const double = computed(() => count.value * 2)
      function read(): number {
        return count.value
      }
      return { count, double, read }
    })

    expect(store.double).toBe(2)
    expect(store.read()).toBe(1)
    store.count = 3
    expect(store.double).toBe(6)
    expect(store.read()).toBe(3)
  })

  it('batches writes inside a single action', () => {
    const store = defineStore(() => {
      const a = signal(0)
      const b = signal(0)
      function resetBoth() {
        a.value = 1
        b.value = 2
      }
      return { a, b, resetBoth }
    })
    const calls: Array<{ a: number; b: number }> = []
    store.$subscribe((value) => calls.push({ a: value.a, b: value.b }))
    store.resetBoth()
    expect(calls).toEqual([{ a: 1, b: 2 }])
  })

  it('wraps replacement objects in reactive proxies', () => {
    const store = createCounter()
    store.user = { name: 'Grace' }
    expect(isReactive(store.user)).toBe(true)

    store.user.name = 'Linus'
    expect(store.greeting).toBe('Hello Linus')
    expect(store.$state.user).toEqual({ name: 'Linus' })
  })

  it('tracks nested writes when a state object is read as a whole', () => {
    const store = createCounter()
    let runs = 0
    const stop = effect(() => {
      void store.user
      runs++
    })

    expect(runs).toBe(1)
    store.user.name = 'Grace'
    expect(runs).toBe(2)
    store.increment()
    expect(runs).toBe(2)
    stop()
  })

  it('tracks nested writes through $state reads', () => {
    const store = createCounter()
    let runs = 0
    const stop = effect(() => {
      void store.$state.user
      runs++
    })

    expect(runs).toBe(1)
    store.user.name = 'Grace'
    expect(runs).toBe(2)
    stop()
  })

  it('keeps $state accessors independent across keys', () => {
    const store = createCounter()
    let runs = 0
    const stop = effect(() => {
      void store.$state.count
      runs++
    })

    store.user.name = 'Grace'
    expect(runs).toBe(1)
    store.count = 1
    expect(runs).toBe(2)
    stop()
  })

  it('validates setup results and member shapes', () => {
    expect(() => (defineStore as any)(() => null)).toThrow(
      /plain object/,
    )
    expect(() => (defineStore as any)(() => [])).toThrow(
      /plain object/,
    )
    expect(() => (defineStore as any)(() => 'nope')).toThrow(
      /plain object/,
    )
    expect(() =>
      (defineStore as any)(() => ({ label: 'x' })),
    ).toThrow(/must be a signal/)
    expect(() =>
      (defineStore as any)(() => ({ $value: signal(1) })),
    ).toThrow(/reserved key/)
    expect(() =>
      (defineStore as any)(() => ({ 'a.b': signal(1) })),
    ).toThrow(/not a valid top-level name/)
    expect(() =>
      (defineStore as any)(() => ({ '': signal(1) })),
    ).toThrow(/not a valid top-level name/)
    expect(() =>
      (defineStore as any)(() => {
        const symbol = Symbol('x')
        return { [symbol]: signal(1) }
      }),
    ).toThrow(/symbol keys/)
  })

  it('exposes a live, deeply reactive $state proxy', () => {
    const store = createCounter()
    expect(isReactive(store.$state)).toBe(true)
    expect(reactive(store.$state)).toBe(store.$state)
    expect(Object.keys(store.$state)).toEqual(['count', 'user', 'items'])
    expect(snapshot(store.$state)).toEqual({
      count: 0,
      user: { name: 'Ada' },
      items: [],
    })

    store.$state.count = 4
    expect(store.count).toBe(4)

    store.$state.user.name = 'Grace'
    expect(store.user.name).toBe('Grace')

    store.$state.items.push('x')
    expect(store.items).toEqual(['x'])

    const raw = toRaw(store.$state) as Record<string, unknown>
    raw.count = 5
    expect(store.count).toBe(5)
  })

  it('can share another store $state through signal()', () => {
    const first = createCounter()
    const second = defineStore(() => {
      const shared = signal(first.$state)
      return { shared }
    })

    second.shared.count = 3
    expect(first.count).toBe(3)
    first.user.name = 'Grace'
    expect(second.shared.user.name).toBe('Grace')
  })

  it('freezes the state key set at definition', () => {
    const warn = silenceWarnings()
    const store = createCounter()
    const keys = Object.keys(store.$state)

    ;(store as any).extra = 1
    ;(store.$state as any).extra = 2
    expect(Reflect.deleteProperty(store.$state, 'count')).toBe(true)
    expect(
      Reflect.defineProperty(store.$state, 'extra', { value: 4 }),
    ).toBe(true)

    expect('extra' in store).toBe(false)
    expect((store.$state as any).extra).toBeUndefined()
    expect(store.count).toBe(0)
    expect(Object.keys(store.$state)).toEqual(keys)
    expect(warn).toHaveBeenCalled()
  })

  it('silently ignores unknown keys outside dev mode', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const store = createCounter()

    ;(store as any).extra = 1
    ;(store.$state as any).extra = 1

    expect(warn).not.toHaveBeenCalled()
    expect('extra' in store).toBe(false)
  })

  it('runs setup exactly once', () => {
    let runs = 0
    const store = defineStore(() => {
      runs += 1
      const value = signal(1)
      return { value }
    })

    expect(runs).toBe(1)
    expect(store.value).toBe(1)
  })

  it('creates an independent instance per call', () => {
    let runs = 0
    const definition = () => {
      runs += 1
      const value = signal(0)
      return { value }
    }
    const first = defineStore(definition)
    const second = defineStore(definition)

    expect(runs).toBe(2)
    expect(first).not.toBe(second)
    first.value = 1
    expect(second.value).toBe(0)
  })

  it('does not bind actions to the store instance', () => {
    let seen: unknown = 'unset'
    const store = defineStore(() => {
      const count = signal(1)
      function recordThis(this: unknown) {
        seen = this
        return count.value
      }
      return { count, recordThis }
    })

    expect(store.recordThis()).toBe(1)
    expect(seen).toBeUndefined()
  })

  it('ignores __proto__ on writes', () => {
    const store = createCounter()

    expect(Reflect.set(store, '__proto__', { polluted: true })).toBe(true)
    expect(({} as Record<string, unknown>).polluted).toBeUndefined()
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

  it('passes state only to selectors', () => {
    const store = createCounter()
    let received: unknown
    const stop = store.$subscribe(() => {}, {
      selector: (state) => {
        received = state
        return state.count
      },
    })

    expect(received).toEqual({ count: 0, user: { name: 'Ada' }, items: [] })
    expect((received as { increment?: unknown }).increment).toBeUndefined()
    stop()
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

  it('contains errors thrown by a subscriber onError handler', () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const store = createCounter()
    store.$subscribe(
      () => {
        throw new Error('boom')
      },
      {
        onError: () => {
          throw new Error('handler failed')
        },
      },
    )

    expect(() => store.increment()).not.toThrow()
    expect(errorSpy).toHaveBeenCalledWith(
      expect.stringContaining('$subscribe onError'),
      expect.any(Error),
    )
    errorSpy.mockRestore()
  })

  it('reports selector errors and recovers', () => {
    const store = createCounter()
    const onError = vi.fn()
    const seen: number[] = []
    let broken = true

    const stop = store.$subscribe((value) => seen.push(value), {
      selector: (state) => {
        const count = state.count
        if (broken) throw new Error('selector failed')
        return count
      },
      onError,
    })

    expect(onError).toHaveBeenCalledTimes(1)
    expect(seen).toEqual([])

    broken = false
    store.increment()
    expect(seen).toEqual([1])
    stop()
  })

  it('reports invalid paths', () => {
    const store = createCounter()
    const onError = vi.fn()
    const callback = vi.fn()

    const stop = store.$subscribe(callback, {
      paths: ['user.__proto__'],
      onError,
    })

    expect(onError).toHaveBeenCalledTimes(1)
    expect(callback).not.toHaveBeenCalled()
    stop()
  })

  it('reports immediate callback errors and keeps notifying', () => {
    const store = createCounter()
    const onError = vi.fn()
    const seen: number[] = []
    let calls = 0

    const stop = store.$subscribe(
      (value) => {
        calls++
        if (calls === 1) throw new Error('immediate failed')
        seen.push(value.count)
      },
      { immediate: true, onError },
    )

    expect(onError).toHaveBeenCalledTimes(1)
    expect(seen).toEqual([])

    store.increment()
    expect(seen).toEqual([1])
    stop()
  })

  it('allows subscribers to write state', () => {
    const store = createCounter()
    const seen: number[] = []

    const stop = store.$subscribe(
      (value) => {
        seen.push(value.count)
        if (value.count === 1) store.increment()
      },
      { flush: 'post' },
    )

    store.increment()
    flushTaskQueue()
    expect(seen).toEqual([1])

    flushTaskQueue()
    expect(seen).toEqual([1, 2])
    expect(store.count).toBe(2)
    stop()
  })

  it('delivers follow-up sync notifications for subscriber writes', () => {
    const store = createCounter()
    const seen: Array<[number, number]> = []

    const stop = store.$subscribe((value, previous) => {
      seen.push([value.count, previous.count])
      if (value.count === 1) store.increment()
    })

    store.increment()
    expect(seen).toEqual([[1, 0]])

    flushTaskQueue()
    expect(seen).toEqual([
      [1, 0],
      [2, 1],
    ])
    expect(store.count).toBe(2)
    stop()
  })

  it('delivers state written by an immediate callback', () => {
    const store = createCounter()
    const seen: number[] = []

    const stop = store.$subscribe(
      (value) => {
        seen.push(value.count)
        if (value.count === 0) store.increment()
      },
      { immediate: true },
    )

    expect(seen).toEqual([0])
    flushTaskQueue()
    expect(seen).toEqual([0, 1])
    stop()
  })

  it('rejects writes to getters, actions, special keys and unknown keys', () => {
    const warn = silenceWarnings()
    const store = createCounter()

    expect(Reflect.set(store, 'double', 1)).toBe(true)
    expect(store.double).toBe(0)

    expect(Reflect.set(store, 'increment', () => undefined)).toBe(true)
    expect(store.increment).toBeTypeOf('function')

    expect(Reflect.set(store, '$state', {})).toBe(true)
    expect(store.$state.count).toBe(0)

    expect(Reflect.set(store, '$subscribe', () => undefined)).toBe(true)
    expect(store.$subscribe).toBeTypeOf('function')

    expect(Reflect.set(store, 'missing', 1)).toBe(true)
    expect('missing' in store).toBe(false)

    expect(Reflect.deleteProperty(store, 'count')).toBe(true)
    expect(store.count).toBe(0)
    expect(warn).toHaveBeenCalled()
  })

  it('has no Pinia store surface', () => {
    const store = createCounter()
    for (const key of ['$id', '$patch', '$dispose', '$disposed', '$reset']) {
      expect(key in store).toBe(false)
      expect((store as any)[key]).toBeUndefined()
    }
  })

  it('enumerates state, getters and actions, but not specials', () => {
    const store = createCounter()
    const keys = Object.keys(store)
    expect(keys).toEqual(
      expect.arrayContaining([
        'count',
        'user',
        'items',
        'double',
        'greeting',
        'increment',
      ]),
    )
    expect(keys).not.toContain('$state')
    expect(keys).not.toContain('$subscribe')
    expect(Reflect.ownKeys(store)).toEqual(
      expect.arrayContaining(['$state', '$subscribe']),
    )
    expect('double' in store).toBe(true)
    expect('missing' in store).toBe(false)
  })

  it('exposes live property descriptors for store members', () => {
    const store = createCounter()
    const count = Object.getOwnPropertyDescriptor(store, 'count')
    expect(count).toMatchObject({
      configurable: true,
      enumerable: true,
    })
    expect(count?.get?.()).toBe(0)
    count?.set?.(2)
    expect(store.count).toBe(2)

    const double = Object.getOwnPropertyDescriptor(store, 'double')
    expect(double?.get?.()).toBe(4)
    expect(double?.set).toBeUndefined()

    const increment = Object.getOwnPropertyDescriptor(store, 'increment')
    expect(increment?.get?.()).toBe(store.increment)
    expect(increment?.set).toBeUndefined()

    expect(Object.getOwnPropertyDescriptor(store, '$state')).toMatchObject({
      enumerable: false,
    })
    expect(Object.getOwnPropertyDescriptor(store, 'missing')).toBeUndefined()
  })

  it('tracks deep reads made through a getter', () => {
    const store = createCounter()
    const seen: string[] = []
    const stop = effect(() => {
      seen.push(store.greeting)
    })

    store.rename('Grace')
    expect(seen).toEqual(['Hello Ada', 'Hello Grace'])
    stop()
  })
})
