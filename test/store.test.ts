import { afterEach, describe, expect, it, vi } from 'vitest'
import { setDevMode } from '../src/env'
import { isReactive, reactive, snapshot, toRaw } from '../src/reactive'
import { effect } from '../src/reactivity'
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
    function setCount(value: number) {
      count.value = value
    }
    function setUser(value: { name: string }) {
      user.value = value
    }
    function setItems(value: string[]) {
      items.value = value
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
      setCount,
      setUser,
      setItems,
      addItem,
      rename,
      read,
    }
  })
}

describe('defineStore', () => {
  it('rejects non-function setups', () => {
    expect(() =>
      (defineStore as any)({ state: () => ({}) }),
    ).toThrow(/setup function/)
    expect(() =>
      (defineStore as any)('counter', { state: () => ({}) }),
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
      function setCount(value: number) {
        count.value = value
      }
      return { count, double, read, setCount }
    })

    expect(store.double).toBe(2)
    expect(store.read()).toBe(1)
    store.setCount(3)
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
    const stop = effect(() => {
      const a = store.a
      const b = store.b
      calls.push({ a, b })
    })
    calls.length = 0
    store.resetBoth()
    expect(calls).toEqual([{ a: 1, b: 2 }])
    stop()
  })

  it('wraps replacement objects in reactive proxies', () => {
    const store = createCounter()
    store.setUser({ name: 'Grace' })
    expect(isReactive(store.user)).toBe(true)

    store.rename('Linus')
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
    store.rename('Grace')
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
    store.rename('Grace')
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

    store.rename('Grace')
    expect(runs).toBe(1)
    store.setCount(1)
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

  it('exposes a live, deeply reactive $state view', () => {
    const store = createCounter()
    expect(isReactive(store.$state)).toBe(true)
    expect(reactive(store.$state)).toBe(store.$state)
    expect(Object.keys(store.$state)).toEqual(['count', 'user', 'items'])
    expect(snapshot(store.$state)).toEqual({
      count: 0,
      user: { name: 'Ada' },
      items: [],
    })

    store.setCount(4)
    store.rename('Grace')
    store.addItem('x')
    expect(store.$state.count).toBe(4)
    expect(store.$state.user.name).toBe('Grace')
    expect(store.$state.items).toEqual(['x'])

    // The raw object underneath the proxy is the internal escape hatch
    // (persistence); user code never reaches through `toRaw`.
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

    first.setCount(3)
    expect(second.shared.count).toBe(3)
    first.rename('Grace')
    expect(second.shared.user.name).toBe('Grace')

    // Sharing exposes a read-only view; writes go through the owning store.
    expect(() => {
      ;(second.shared as any).count = 1
    }).toThrow(/read-only/)
  })

  it('freezes the state key set at definition', () => {
    const store = createCounter()
    const keys = Object.keys(store.$state)

    expect(() => {
      ;(store as any).extra = 1
    }).toThrow(/read-only/)
    expect(() => {
      ;(store.$state as any).extra = 2
    }).toThrow(/read-only/)
    expect(() => Reflect.deleteProperty(store.$state, 'count')).toThrow(
      /read-only/,
    )
    expect(() =>
      Reflect.defineProperty(store.$state, 'extra', { value: 4 }),
    ).toThrow(/read-only/)

    expect('extra' in store).toBe(false)
    expect((store.$state as any).extra).toBeUndefined()
    expect(store.count).toBe(0)
    expect(Object.keys(store.$state)).toEqual(keys)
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
      function setValue(next: number) {
        value.value = next
      }
      return { value, setValue }
    }
    const first = defineStore(definition)
    const second = defineStore(definition)

    expect(runs).toBe(2)
    expect(first).not.toBe(second)
    first.setValue(1)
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

  it('rejects __proto__ on writes', () => {
    const store = createCounter()

    expect(() =>
      Reflect.set(store, '__proto__', { polluted: true }),
    ).toThrow(/read-only/)
    expect(({} as Record<string, unknown>).polluted).toBeUndefined()
  })

  it('rejects writes to getters, actions, special keys and unknown keys', () => {
    const store = createCounter()

    expect(() => Reflect.set(store, 'double', 1)).toThrow(/read-only/)
    expect(store.double).toBe(0)

    expect(() => Reflect.set(store, 'increment', () => undefined)).toThrow(
      /read-only/,
    )
    expect(store.increment).toBeTypeOf('function')

    expect(() => Reflect.set(store, '$state', {})).toThrow(/read-only/)
    expect(store.$state.count).toBe(0)

    expect(() => Reflect.set(store, 'missing', 1)).toThrow(/read-only/)
    expect('missing' in store).toBe(false)

    expect(() => Reflect.deleteProperty(store, 'count')).toThrow(/read-only/)
    expect(store.count).toBe(0)
  })

  it('rejects direct writes to state and its nested values', () => {
    const store = createCounter()

    expect(() => {
      ;(store as any).count = 1
    }).toThrow(/read-only/)
    expect(() => {
      ;(store as any).user = { name: 'Grace' }
    }).toThrow(/read-only/)
    expect(() => {
      ;(store.user as any).name = 'Grace'
    }).toThrow(/read-only/)
    expect(() => {
      ;(store.$state as any).count = 1
    }).toThrow(/read-only/)
    expect(() => {
      ;(store.items as unknown as string[]).push('x')
    }).toThrow(/read-only/)
    expect(() => {
      ;(store.items as unknown as string[]).splice(0, 1)
    }).toThrow(/read-only/)
    expect(() => {
      ;(store.items as unknown as string[])[0] = 'x'
    }).toThrow(/read-only/)

    store.increment()
    expect(store.count).toBe(1)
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
    expect(Reflect.ownKeys(store)).toEqual(
      expect.arrayContaining(['$state']),
    )
    expect(Reflect.ownKeys(store)).not.toContain('$subscribe')
    expect('$subscribe' in store).toBe(false)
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
    expect(count?.set).toBeUndefined()

    const double = Object.getOwnPropertyDescriptor(store, 'double')
    expect(double?.get?.()).toBe(0)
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

  it('answers key lookups for special and symbol keys', () => {
    const store = createCounter()
    expect('$state' in store).toBe(true)
    const token = Symbol('token')
    expect(token in store).toBe(false)
    expect(Object.getOwnPropertyDescriptor(store, token)).toBeUndefined()
  })

  it('rejects structural changes to the store object', () => {
    const store = createCounter()

    expect(() =>
      Object.defineProperty(store, 'count', { value: 1 }),
    ).toThrow(TypeError)
    expect(() => Object.setPrototypeOf(store, {})).toThrow(TypeError)
    expect(() => Object.preventExtensions(store)).toThrow(TypeError)

    const descriptor = Object.getOwnPropertyDescriptor(store, '$state')
    expect(descriptor?.get?.()).toBe(store.$state)
  })
})
