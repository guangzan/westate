import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { persistStore, type PersistStorage } from '../src/persist'
import { signal } from '../src/signals'
import { defineStore } from '../src/store'

function createStorage(): PersistStorage & { data: Map<string, string> } {
  const data = new Map<string, string>()
  return {
    data,
    get: (key) => data.get(key) ?? null,
    set: (key, value) => {
      data.set(key, value)
    },
    remove: (key) => {
      data.delete(key)
    },
  }
}

function envelope(data: unknown, version = 1): string {
  return JSON.stringify({ __westate__: 1, v: version, d: data })
}

function createStore() {
  return defineStore('persist', () => {
    const count = signal(0)
    const user = signal({ name: 'Ada' })
    const secret = signal('hidden')
    function increment() {
      count(count() + 1)
    }
    function rename(name: string) {
      user().name = name
    }
    return { count, user, secret, increment, rename }
  })
}

describe('persistStore', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('restores saved state synchronously', () => {
    const storage = createStorage()
    storage.set('store', envelope({ count: 5, user: { name: 'Grace' } }))

    const store = createStore()
    persistStore(store, { key: 'store', storage })

    expect(store.count).toBe(5)
    expect(store.user.name).toBe('Grace')
  })

  it('writes changes after the debounce', () => {
    const storage = createStorage()
    const store = createStore()
    persistStore(store, { key: 'store', storage, debounce: 50 })

    store.increment()
    store.increment()
    expect(storage.data.has('store')).toBe(false)

    vi.advanceTimersByTime(50)
    expect(JSON.parse(storage.data.get('store')!).d).toMatchObject({ count: 2 })
  })

  it('supports paths', () => {
    const storage = createStorage()
    storage.set('store', envelope({ count: 7, 'user.name': 'Grace' }))

    const store = createStore()
    persistStore(store, {
      key: 'store',
      storage,
      paths: ['count', 'user.name'],
      debounce: 0,
    })
    expect(store.count).toBe(7)
    expect(store.user.name).toBe('Grace')

    store.rename('Ada')
    expect(JSON.parse(storage.data.get('store')!).d).toEqual({
      count: 7,
      'user.name': 'Ada',
    })
  })

  it('supports custom selectors and apply functions', () => {
    const storage = createStorage()
    const store = createStore()
    const apply = vi.fn()
    persistStore(store, {
      key: 'store',
      storage,
      selector: (state) => state.count,
      apply,
      debounce: 0,
    })

    store.increment()
    expect(JSON.parse(storage.data.get('store')!).d).toBe(1)
    expect(apply).not.toHaveBeenCalled()
  })

  it('migrates old data', () => {
    const storage = createStorage()
    storage.set('store', envelope({ count: 2 }, 0))
    const migrate = vi.fn((data: unknown) => ({
      ...(data as Record<string, unknown>),
      count: ((data as { count: number }).count ?? 0) + 10,
    }))

    const store = createStore()
    persistStore(store, { key: 'store', storage, version: 2, migrate })
    expect(migrate).toHaveBeenCalledWith({ count: 2 }, 0)
    expect(store.count).toBe(12)
  })

  it('flushes on stop and clears', () => {
    const storage = createStorage()
    const store = createStore()
    const handle = persistStore(store, {
      key: 'store',
      storage,
      debounce: 100,
    })

    store.increment()
    handle.stop()
    expect(JSON.parse(storage.data.get('store')!).d).toMatchObject({ count: 1 })

    store.increment()
    vi.advanceTimersByTime(200)
    expect(JSON.parse(storage.data.get('store')!).d).toMatchObject({ count: 1 })

    handle.clear()
    expect(storage.data.has('store')).toBe(false)
  })

  it('ignores invalid JSON and reports storage errors', () => {
    const storage = createStorage()
    storage.set('store', '{not json')
    const store = createStore()
    expect(() => persistStore(store, { key: 'store', storage })).not.toThrow()

    const onError = vi.fn()
    const broken: PersistStorage = {
      get: () => {
        throw new Error('read failed')
      },
      set: () => {
        throw new Error('write failed')
      },
    }
    const store2 = createStore()
    const handle = persistStore(store2, {
      key: 'store',
      storage: broken,
      debounce: 0,
      onError,
    })
    store2.increment()
    expect(onError).toHaveBeenCalled()
    handle.stop()
  })

  it('reports selector errors and resumes persisting', () => {
    const storage = createStorage()
    const store = createStore()
    const onError = vi.fn()
    let broken = true

    const handle = persistStore(store, {
      key: 'store',
      storage,
      debounce: 0,
      onError,
      selector: (state) => {
        const count = state.count
        if (broken) throw new Error('selector failed')
        return { count }
      },
    })

    expect(onError).toHaveBeenCalledTimes(1)
    expect(storage.data.has('store')).toBe(false)

    broken = false
    store.increment()
    expect(JSON.parse(storage.data.get('store')!).d).toEqual({ count: 1 })
    handle.stop()
  })

  it('reports snapshots of non-serializable state and recovers', () => {
    const storage = createStorage()
    const store = defineStore('persist-extra', () => {
      const count = signal(0)
      const extra = signal<unknown>(undefined)
      return { count, extra }
    })
    const onError = vi.fn()
    const handle = persistStore(store, {
      key: 'store',
      storage,
      debounce: 0,
      onError,
    })

    store.$state.extra = () => {}
    expect(onError).toHaveBeenCalledTimes(1)
    expect(storage.data.has('store')).toBe(false)

    store.$state.extra = 'ok'
    expect(JSON.parse(storage.data.get('store')!).d).toEqual({
      count: 0,
      extra: 'ok',
    })
    handle.stop()
  })

  it('reports invalid paths without throwing', () => {
    const storage = createStorage()
    const store = createStore()
    const onError = vi.fn()

    const handle = persistStore(store, {
      key: 'store',
      storage,
      paths: ['user.__proto__'],
      debounce: 0,
      onError,
    })

    expect(onError).toHaveBeenCalledTimes(1)
    handle.stop()
  })
})
