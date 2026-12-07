import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setDevMode } from '../src/env'
import { persistStore, type PersistStorage } from '../src/persist'
import { effect } from '../src/reactivity'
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

function createAsyncStorage(): PersistStorage & { data: Map<string, string> } {
  const data = new Map<string, string>()
  return {
    data,
    get: async (key) => {
      await Promise.resolve()
      return data.get(key) ?? null
    },
    set: async (key, value) => {
      await Promise.resolve()
      data.set(key, value)
    },
    remove: async (key) => {
      await Promise.resolve()
      data.delete(key)
    },
  }
}

function envelope(data: unknown, version = 1): string {
  return JSON.stringify({ __xinhao__: 1, v: version, d: data })
}

function createStore() {
  return defineStore(() => {
    const count = signal(0)
    const user = signal({ name: 'Ada' })
    const secret = signal('hidden')
    function increment() {
      count.value = count.value + 1
    }
    function rename(name: string) {
      user.value.name = name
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
    vi.unstubAllGlobals()
    setDevMode(false)
  })

  it('rejects invalid options', async () => {
    await expect(
      persistStore(createStore(), {} as never),
    ).rejects.toThrow('requires a string `key`')
  })

  it('rejects malformed paths before reading storage', async () => {
    const store = createStore()
    await expect(
      persistStore(store, {
        key: 'store',
        storage: createStorage(),
        paths: 'count' as never,
      }),
    ).rejects.toThrow('`paths` must be an array')
    await expect(
      persistStore(store, {
        key: 'store',
        storage: createStorage(),
        paths: ['' as never],
      }),
    ).rejects.toThrow('non-empty strings')
  })

  it('restores saved state asynchronously', async () => {
    const storage = createAsyncStorage()
    storage.data.set(
      'store',
      envelope({ count: 5, user: { name: 'Grace' } }),
    )

    const store = createStore()
    const handle = await persistStore(store, { key: 'store', storage })

    expect(store.count).toBe(5)
    expect(store.user.name).toBe('Grace')
    await handle.stop()
  })

  it('uses wx async storage by default', async () => {
    const data = new Map<string, string>()
    const host = globalThis as Record<string, unknown>
    const previous = host.wx
    host.wx = {
      getStorage: ({
        key,
        success,
      }: {
        key: string
        success: (result: { data?: unknown }) => void
      }) => {
        success({ data: data.get(key) ?? '' })
      },
      setStorage: ({
        key,
        data: value,
        success,
      }: {
        key: string
        data: string
        success: () => void
      }) => {
        data.set(key, value)
        success()
      },
      removeStorage: ({
        key,
        success,
      }: {
        key: string
        success: () => void
      }) => {
        data.delete(key)
        success()
      },
    }

    try {
      const store = createStore()
      const handle = await persistStore(store, { key: 'store', debounce: 0 })

      store.increment()
      await handle.flush()
      expect(JSON.parse(data.get('store')!).d).toMatchObject({ count: 1 })

      await handle.clear()
      expect(data.has('store')).toBe(false)
    } finally {
      if (previous === undefined) delete host.wx
      else host.wx = previous
    }
  })

  it('treats a missing wx storage key as no data', async () => {
    const host = globalThis as Record<string, unknown>
    const previous = host.wx
    host.wx = {
      getStorage: ({
        fail,
      }: {
        fail: (error: { errMsg: string }) => void
      }) => {
        fail({ errMsg: 'getStorage:fail data not found' })
      },
      setStorage: ({ success }: { success: () => void }) => {
        success()
      },
    }

    try {
      const onError = vi.fn()
      const store = createStore()
      const handle = await persistStore(store, {
        key: 'missing',
        debounce: 0,
        onError,
      })

      expect(onError).not.toHaveBeenCalled()
      expect(store.count).toBe(0)
      await handle.stop()
    } finally {
      if (previous === undefined) delete host.wx
      else host.wx = previous
    }
  })

  it('ignores saved keys that are not current state', async () => {
    const storage = createStorage()
    storage.data.set(
      'store',
      envelope({ count: 5, removed: true, user: { name: 'Grace' } }),
    )

    const store = createStore()
    const handle = await persistStore(store, { key: 'store', storage })

    expect(store.count).toBe(5)
    expect(store.user.name).toBe('Grace')
    expect('removed' in store).toBe(false)
    await handle.stop()
  })

  it('ignores __proto__ while restoring', async () => {
    const storage = createStorage()
    const saved: Record<string, unknown> = { count: 5 }
    Object.defineProperty(saved, '__proto__', {
      value: { polluted: true },
      enumerable: true,
      configurable: true,
    })
    storage.data.set('store', envelope(saved))

    const store = createStore()
    const handle = await persistStore(store, { key: 'store', storage })

    expect(store.count).toBe(5)
    expect(({} as Record<string, unknown>).polluted).toBeUndefined()
    await handle.stop()
  })

  it('writes changes after the debounce', async () => {
    const storage = createStorage()
    const store = createStore()
    const handle = await persistStore(store, {
      key: 'store',
      storage,
      debounce: 50,
    })

    store.increment()
    store.increment()
    expect(storage.data.has('store')).toBe(false)

    await vi.advanceTimersByTimeAsync(50)
    expect(JSON.parse(storage.data.get('store')!).d).toMatchObject({ count: 2 })
    await handle.stop()
  })

  it('supports paths', async () => {
    const storage = createStorage()
    storage.data.set('store', envelope({ count: 7, 'user.name': 'Grace' }))

    const store = createStore()
    const handle = await persistStore(store, {
      key: 'store',
      storage,
      paths: ['count', 'user.name'],
      debounce: 0,
    })
    expect(store.count).toBe(7)
    expect(store.user.name).toBe('Grace')

    store.rename('Ada')
    await handle.flush()
    expect(JSON.parse(storage.data.get('store')!).d).toEqual({
      count: 7,
      'user.name': 'Ada',
    })
    await handle.stop()
  })

  it('applies path restores atomically', async () => {
    const storage = createStorage()
    storage.data.set('store', envelope({ a: 1, b: 2 }))
    const store = defineStore(() => {
      const a = signal(0)
      const b = signal(0)
      function noop() {}
      return { a, b, noop }
    })
    const seen: Array<{ a: number; b: number }> = []
    let first = true
    const stop = effect(() => {
      const next = { a: store.a, b: store.b }
      if (first) {
        first = false
        return
      }
      seen.push(next)
    })

    const handle = await persistStore(store, {
      key: 'store',
      storage,
      paths: ['a', 'b'],
      debounce: 0,
    })

    expect(seen).toEqual([{ a: 1, b: 2 }])
    stop()
    await handle.stop()
  })

  it('adds missing leaf fields under an existing object', async () => {
    const storage = createStorage()
    storage.data.set('store', envelope({ 'profile.name': 'Grace' }))
    const store = defineStore(() => {
      const profile = signal<{ name?: string }>({})
      return { profile }
    })

    const handle = await persistStore(store, {
      key: 'store',
      storage,
      paths: ['profile.name'],
      debounce: 0,
    })

    expect(store.profile.name).toBe('Grace')
    await handle.stop()
  })

  it('fails the restore when an intermediate segment is missing', async () => {
    const storage = createStorage()
    const original = envelope({
      'user.name': { __xinhao_type__: 'undefined' },
      'list[0].title': { __xinhao_type__: 'undefined' },
      'profile.name': 'Grace',
    })
    storage.data.set('store', original)
    const onError = vi.fn()
    const store = defineStore(() => {
      const user = signal<{ name: string } | null>(null)
      const list = signal<Array<{ title: string }>>([])
      const profile = signal<{ name?: string } | undefined>(undefined)
      function setUser(value: { name: string } | null) {
        user.value = value
      }
      return { user, list, profile, setUser }
    })

    const handle = await persistStore(store, {
      key: 'store',
      storage,
      paths: ['user.name', 'list[0].title', 'profile.name'],
      debounce: 0,
      onError,
    })

    expect(store.user).toBeNull()
    expect(store.list).toEqual([])
    expect(store.profile).toBeUndefined()
    expect(handle.restored).toBe(false)
    expect(onError).toHaveBeenCalledTimes(1)

    store.setUser({ name: 'Ada' })
    await handle.flush()
    expect(storage.data.get('store')).toBe(original)
    await handle.stop()
  })

  it('rolls back applied paths when a later path cannot be restored', async () => {
    const storage = createStorage()
    storage.data.set('store', envelope({ a: 42, 'nested.x': 7 }))
    const onError = vi.fn()
    const store = defineStore(() => {
      const a = signal(0)
      const nested = signal<Record<string, number> | null>(null)
      return { a, nested }
    })

    const handle = await persistStore(store, {
      key: 'store',
      storage,
      paths: ['a', 'nested.x'],
      debounce: 0,
      onError,
    })

    expect(handle.restored).toBe(false)
    expect(store.a).toBe(0)
    expect(store.nested).toBeNull()
    expect(onError).toHaveBeenCalledTimes(1)
    await handle.stop()
  })

  it('does not overwrite storage when a saved path root is gone', async () => {
    const storage = createStorage()
    const original = envelope({ 'removed.name': 'Ada' })
    storage.data.set('store', original)
    const onError = vi.fn()
    const store = createStore()

    const handle = await persistStore(store, {
      key: 'store',
      storage,
      paths: ['removed.name' as never],
      debounce: 0,
      onError,
    })

    expect(handle.restored).toBe(false)
    expect(onError).toHaveBeenCalled()
    expect(store.count).toBe(0)

    store.increment()
    await handle.flush()
    expect(storage.data.get('store')).toBe(original)
    await handle.stop()
  })

  it('marks restore as failed when a configured path root is missing', async () => {
    const storage = createStorage()
    const onError = vi.fn()
    const store = createStore()

    const handle = await persistStore(store, {
      key: 'store',
      storage,
      paths: ['missing.path' as never],
      debounce: 0,
      onError,
    })

    expect(handle.restored).toBe(false)
    expect(onError).toHaveBeenCalledTimes(1)

    store.increment()
    await handle.flush()
    expect(storage.data.has('store')).toBe(false)

    await handle.clear()
    expect(handle.restored).toBe(false)
    expect(onError).toHaveBeenCalledTimes(2)

    store.increment()
    await handle.flush()
    expect(storage.data.has('store')).toBe(false)
    await handle.stop()
  })

  it('supports custom selectors and apply functions', async () => {
    const storage = createStorage()
    const store = createStore()
    const apply = vi.fn()
    const handle = await persistStore(store, {
      key: 'store',
      storage,
      selector: (state) => state.count,
      apply,
      debounce: 0,
    })

    store.increment()
    await handle.flush()
    expect(JSON.parse(storage.data.get('store')!).d).toBe(1)
    expect(apply).not.toHaveBeenCalled()
    await handle.stop()
  })

  it('awaits async migrate and apply', async () => {
    const storage = createStorage()
    storage.data.set('store', envelope({ count: 2 }, 0))
    const migrate = vi.fn(async (data: unknown) => ({
      ...(data as Record<string, unknown>),
      count: ((data as { count: number }).count ?? 0) + 10,
    }))
    const apply = vi.fn(async (state: { count: number }, saved: unknown) => {
      state.count = (saved as { count: number }).count
    })

    const store = createStore()
    const handle = await persistStore(store, {
      key: 'store',
      storage,
      version: 2,
      migrate,
      apply,
    })

    expect(migrate).toHaveBeenCalledWith({ count: 2 }, 0)
    expect(apply).toHaveBeenCalled()
    expect(store.count).toBe(12)
    await handle.stop()
  })

  it('flushes on stop and clears', async () => {
    const storage = createStorage()
    const store = createStore()
    const handle = await persistStore(store, {
      key: 'store',
      storage,
      debounce: 100,
    })

    store.increment()
    await handle.stop()
    expect(JSON.parse(storage.data.get('store')!).d).toMatchObject({ count: 1 })

    store.increment()
    await vi.advanceTimersByTimeAsync(200)
    expect(JSON.parse(storage.data.get('store')!).d).toMatchObject({ count: 1 })

    await handle.clear()
    expect(storage.data.has('store')).toBe(false)
  })

  it('reports invalid JSON and continues with defaults', async () => {
    const storage = createStorage()
    storage.data.set('store', '{not json')
    const onError = vi.fn()
    const store = createStore()

    const handle = await persistStore(store, {
      key: 'store',
      storage,
      onError,
    })

    expect(onError).toHaveBeenCalledTimes(1)
    expect(store.count).toBe(0)
    await handle.stop()
  })

  it('reports async read failures and continues', async () => {
    const onError = vi.fn()
    const storage: PersistStorage = {
      get: async () => {
        throw new Error('read failed')
      },
      set: async () => {},
    }
    const store = createStore()

    const handle = await persistStore(store, {
      key: 'store',
      storage,
      onError,
    })

    expect(onError).toHaveBeenCalledTimes(1)
    expect(store.count).toBe(0)
    await handle.stop()
  })

  it('reports write failures and continues', async () => {
    const onError = vi.fn()
    const storage: PersistStorage = {
      get: () => null,
      set: async () => {
        throw new Error('write failed')
      },
    }
    const store = createStore()
    const handle = await persistStore(store, {
      key: 'store',
      storage,
      debounce: 0,
      onError,
    })

    store.increment()
    await handle.flush()
    expect(onError).toHaveBeenCalled()
    await handle.stop()
  })

  it('reports selector errors and resumes persisting', async () => {
    const storage = createStorage()
    const store = createStore()
    const onError = vi.fn()
    let broken = true

    const handle = await persistStore(store, {
      key: 'store',
      storage,
      debounce: 0,
      onError,
      selector: (state) => {
        const count = state.count
        if (broken) throw new Error('selector failed')
        return { count }
      },
      apply: () => {},
    })

    expect(onError).toHaveBeenCalledTimes(1)
    expect(storage.data.has('store')).toBe(false)

    broken = false
    store.increment()
    await handle.flush()
    expect(JSON.parse(storage.data.get('store')!).d).toEqual({ count: 1 })
    await handle.stop()
  })

  it('reports thenable selector results and skips the write', async () => {
    const storage = createStorage()
    const store = createStore()
    const onError = vi.fn()

    const handle = await persistStore(store, {
      key: 'store',
      storage,
      debounce: 0,
      onError,
      selector: async () => ({ count: 1 }),
      apply: () => {},
    })

    expect(onError).toHaveBeenCalledTimes(1)
    expect(storage.data.has('store')).toBe(false)
    await handle.stop()
  })

  it('reports snapshots of non-serializable state and recovers', async () => {
    const storage = createStorage()
    const store = defineStore(() => {
      const count = signal(0)
      const extra = signal<unknown>(undefined)
      function setExtra(value: unknown) {
        extra.value = value
      }
      return { count, extra, setExtra }
    })
    const onError = vi.fn()
    const handle = await persistStore(store, {
      key: 'store',
      storage,
      debounce: 0,
      onError,
    })

    store.setExtra(() => {})
    expect(onError).toHaveBeenCalledTimes(1)
    expect(storage.data.has('store')).toBe(false)

    store.setExtra('ok')
    await handle.flush()
    expect(JSON.parse(storage.data.get('store')!).d).toEqual({
      count: 0,
      extra: 'ok',
    })
    await handle.stop()
  })

  it('reports invalid paths without throwing', async () => {
    const storage = createStorage()
    const store = createStore()
    const onError = vi.fn()

    const handle = await persistStore(store, {
      key: 'store',
      storage,
      paths: ['user.__proto__'],
      debounce: 0,
      onError,
    })

    expect(onError).toHaveBeenCalledTimes(1)
    await handle.stop()
  })

  it('serializes writes and keeps only the latest pending value', async () => {
    const data = new Map<string, string>()
    const writes: string[] = []
    let releaseFirst: (() => void) | undefined
    const firstWrite = new Promise<void>((resolve) => {
      releaseFirst = resolve
    })
    let setCount = 0
    const storage: PersistStorage = {
      get: () => null,
      set: async (key, value) => {
        setCount++
        writes.push(value)
        if (setCount === 1) await firstWrite
        data.set(key, value)
      },
    }
    const store = createStore()
    const handle = await persistStore(store, {
      key: 'store',
      storage,
      debounce: 0,
    })

    store.increment()
    await Promise.resolve()
    store.increment()
    store.increment()
    expect(setCount).toBe(1)

    releaseFirst!()
    await handle.flush()
    expect(setCount).toBe(2)
    expect(writes).toHaveLength(2)
    expect(JSON.parse(data.get('store')!).d).toMatchObject({ count: 3 })
    await handle.stop()
  })

  it('waits for the in-flight write before clearing', async () => {
    const data = new Map<string, string>()
    let releaseWrite: (() => void) | undefined
    const inFlight = new Promise<void>((resolve) => {
      releaseWrite = resolve
    })
    let setCount = 0
    const storage: PersistStorage = {
      get: () => null,
      set: async (key, value) => {
        setCount++
        if (setCount === 1) await inFlight
        data.set(key, value)
      },
      remove: async (key) => {
        data.delete(key)
      },
    }
    const store = createStore()
    const handle = await persistStore(store, {
      key: 'store',
      storage,
      debounce: 0,
    })

    store.increment()
    await Promise.resolve()
    const clearing = handle.clear()
    releaseWrite!()
    await clearing

    expect(data.has('store')).toBe(false)
    await handle.stop()
  })

  it('requires apply when a selector is used', async () => {
    const store = createStore()
    await expect(
      persistStore(store, {
        key: 'store',
        storage: createStorage(),
        selector: (state) => state.count,
      }),
    ).rejects.toThrow(/requires `apply`/)
  })

  it('round-trips undefined, non-finite numbers, -0, Date and marker-shaped data', async () => {
    const storage = createStorage()
    const marker = '__xinhao_type__'
    const store = defineStore(() => {
      const special = signal<Record<string, unknown>>({
        missing: undefined,
        nan: NaN,
        infinity: Infinity,
        negInfinity: -Infinity,
        negZero: -0,
        date: new Date('2024-01-02T03:04:05.000Z'),
        [marker]: 'user-value',
        count: 1,
      })
      function touch() {
        special.value.count = (special.value.count as number) + 1
      }
      return { special, touch }
    })

    const handle = await persistStore(store, {
      key: 'store',
      storage,
      debounce: 0,
    })
    store.touch()
    await handle.flush()

    const raw = JSON.parse(storage.data.get('store')!)
    expect(raw.d.special[marker]).toBe('object')
    const entries = Object.fromEntries(raw.d.special.value)
    expect(entries.missing).toEqual({ [marker]: 'undefined' })
    expect(entries.nan).toEqual({ [marker]: 'number', value: 'NaN' })
    expect(entries.date).toEqual({
      [marker]: 'date',
      value: '2024-01-02T03:04:05.000Z',
    })

    let restored: any
    const target = defineStore(() => {
      const special = signal<Record<string, unknown>>({})
      function touch() {}
      return { special, touch }
    })
    const restoreHandle = await persistStore(target, {
      key: 'store',
      storage,
      debounce: 0,
      apply: (_state, saved) => {
        restored = saved
      },
    })

    expect(restored.special[marker]).toBe('user-value')
    expect(restored.special.count).toBe(2)
    expect(restored.special.missing).toBeUndefined()
    expect(Number.isNaN(restored.special.nan)).toBe(true)
    expect(restored.special.infinity).toBe(Infinity)
    expect(restored.special.negInfinity).toBe(-Infinity)
    expect(Object.is(restored.special.negZero, -0)).toBe(true)
    expect(restored.special.date).toBeInstanceOf(Date)
    expect(restored.special.date.toISOString()).toBe('2024-01-02T03:04:05.000Z')

    await handle.stop()
    await restoreHandle.stop()
  })

  it('persists invalid Date values instead of blocking every write', async () => {
    const storage = createStorage()
    const marker = '__xinhao_type__'
    const store = defineStore(() => {
      const when = signal<Date>(new Date(Number.NaN))
      return { when }
    })
    const onError = vi.fn()
    const handle = await persistStore(store, {
      key: 'store',
      storage,
      debounce: 0,
      onError,
    })
    await handle.flush()

    expect(onError).not.toHaveBeenCalled()
    const raw = JSON.parse(storage.data.get('store')!)
    expect(raw.d.when).toEqual({ [marker]: 'date', value: null })

    let restored: any
    const target = defineStore(() => {
      const when = signal<Date>(new Date(0))
      return { when }
    })
    const restoreHandle = await persistStore(target, {
      key: 'store',
      storage,
      debounce: 0,
      apply: (_state, saved) => {
        restored = saved
      },
    })

    expect(restored.when).toBeInstanceOf(Date)
    expect(Number.isNaN(restored.when.getTime())).toBe(true)

    await handle.stop()
    await restoreHandle.stop()
  })

  it('restores -0 into a signal initialized with 0', async () => {
    const storage = createStorage()
    storage.data.set(
      'store',
      envelope({ count: { __xinhao_type__: 'number', value: '-0' } }),
    )
    const store = createStore()

    const handle = await persistStore(store, {
      key: 'store',
      storage,
      debounce: 0,
    })

    expect(handle.restored).toBe(true)
    expect(Object.is(store.count, -0)).toBe(true)
    await handle.stop()
  })

  it('reports restore failures, blocks writes and re-enables after clear', async () => {
    const storage = createStorage()
    storage.data.set('store', '{not json')
    const store = createStore()
    const onError = vi.fn()
    const handle = await persistStore(store, {
      key: 'store',
      storage,
      debounce: 0,
      onError,
    })

    expect(onError).toHaveBeenCalledTimes(1)
    expect(handle.restored).toBe(false)

    store.increment()
    await handle.flush()
    expect(storage.data.get('store')).toBe('{not json')

    await handle.clear()
    expect(handle.restored).toBe(true)
    expect(storage.data.has('store')).toBe(false)

    store.increment()
    await handle.flush()
    expect(JSON.parse(storage.data.get('store')!).d).toMatchObject({ count: 2 })
    await handle.stop()
  })

  it('reports path restores whose payload is not an object', async () => {
    const storage = createStorage()
    storage.data.set('store', envelope([1, 2]))
    const onError = vi.fn()
    const handle = await persistStore(createStore(), {
      key: 'store',
      storage,
      paths: ['count'],
      onError,
    })

    expect(onError).toHaveBeenCalledTimes(1)
    expect(handle.restored).toBe(false)
    await handle.stop()
  })

  it('reports envelopes without a data field', async () => {
    const storage = createStorage()
    storage.data.set('store', JSON.stringify({ __xinhao__: 1, v: 1 }))
    const onError = vi.fn()
    const handle = await persistStore(createStore(), {
      key: 'store',
      storage,
      onError,
    })

    expect(onError).toHaveBeenCalledTimes(1)
    expect(handle.restored).toBe(false)
    await handle.stop()
  })

  it('reports stored values without a xinhao envelope', async () => {
    const storage = createStorage()
    storage.data.set('store', JSON.stringify({ count: 9 }))
    const onError = vi.fn()
    const handle = await persistStore(createStore(), {
      key: 'store',
      storage,
      onError,
    })

    expect(onError).toHaveBeenCalledTimes(1)
    expect(onError).toHaveBeenCalledWith(expect.any(TypeError))
    expect(handle.restored).toBe(false)
    await handle.stop()
  })

  it('writes the latest pending value after a failed write', async () => {
    const data = new Map<string, string>()
    let releaseFirst: (() => void) | undefined
    const gate = new Promise<void>((resolve) => {
      releaseFirst = resolve
    })
    let setCount = 0
    const storage: PersistStorage = {
      get: () => null,
      set: async (key, value) => {
        setCount++
        if (setCount === 1) {
          await gate
          throw new Error('write failed')
        }
        data.set(key, value)
      },
    }
    const store = createStore()
    const handle = await persistStore(store, {
      key: 'store',
      storage,
      debounce: 0,
      onError: () => {},
    })

    store.increment()
    await Promise.resolve()
    store.increment()
    releaseFirst!()
    await handle.flush()

    expect(setCount).toBe(2)
    expect(JSON.parse(data.get('store')!).d).toMatchObject({ count: 2 })
    await handle.stop()
  })

  it('rejects a non-object store', async () => {
    await expect(
      persistStore(null as never, { key: 'store' }),
    ).rejects.toThrow(/store object/)
  })

  it('encodes arrays in the stored envelope', async () => {
    const store = defineStore(() => {
      const items = signal([1, 2])
      function add() {
        items.value.push(3)
      }
      return { items, add }
    })
    const storage = createStorage()
    const handle = await persistStore(store, {
      key: 'array',
      storage,
      debounce: 0,
    })

    store.add()
    await handle.flush()
    expect(JSON.parse(storage.data.get('array')!).d.items).toEqual([1, 2, 3])
    await handle.stop()
  })

  it('uses wx async storage callbacks and swallows not-found errors', async () => {
    const data = new Map<string, string>([
      ['wx', envelope({ count: 5 })],
    ])
    vi.stubGlobal('wx', {
      getStorage: (options: any) => {
        const value = data.get(options.key)
        if (value === undefined) {
          options.fail({ errMsg: 'getStorage:fail not found' })
        } else {
          options.success({ data: value })
        }
      },
      setStorage: (options: any) => {
        data.set(options.key, options.data)
        options.success()
      },
      removeStorage: (options: any) => {
        options.fail({ errMsg: 'removeStorage:fail not found' })
      },
    })

    const store = createStore()
    const handle = await persistStore(store, { key: 'wx', debounce: 0 })
    expect(store.count).toBe(5)

    store.increment()
    await handle.flush()
    expect(JSON.parse(data.get('wx')!).d.count).toBe(6)

    await handle.clear()
    expect(data.has('wx')).toBe(true)
    await handle.stop()
  })

  it('awaits thenable wx storage APIs', async () => {
    vi.stubGlobal('wx', {
      getStorage: () => Promise.resolve({ data: envelope({ count: 4 }) }),
      setStorage: () => Promise.resolve(),
    })

    const store = createStore()
    const handle = await persistStore(store, { key: 'thenable', debounce: 0 })
    expect(store.count).toBe(4)
    await handle.stop()
  })

  it('reports wx reads and removes that fail for another reason', async () => {
    const onError = vi.fn()
    vi.stubGlobal('wx', {
      getStorage: (options: any) => options.fail({ errMsg: 'boom' }),
      setStorage: () => {},
      removeStorage: (options: any) => options.fail({ errMsg: 'boom' }),
    })

    const handle = await persistStore(createStore(), {
      key: 'wx-fail',
      onError,
    })
    expect(handle.restored).toBe(false)
    expect(onError).toHaveBeenCalled()

    await handle.clear()
    expect(onError).toHaveBeenCalled()
  })

  it('falls back to wx sync storage', async () => {
    const data = new Map<string, string>()
    const removed: string[] = []
    vi.stubGlobal('wx', {
      getStorageSync: (key: string) => data.get(key) ?? '',
      setStorageSync: (key: string, value: string) => {
        data.set(key, value)
      },
      removeStorageSync: (key: string) => {
        removed.push(key)
        data.delete(key)
      },
    })

    const store = createStore()
    const handle = await persistStore(store, { key: 'sync', debounce: 0 })
    store.increment()
    await handle.flush()
    expect(JSON.parse(data.get('sync')!).d.count).toBe(1)
    await handle.clear()
    expect(removed).toEqual(['sync'])
    await handle.stop()
  })

  it('clears by writing an empty value when remove is unavailable', async () => {
    const data = new Map<string, string>()
    vi.stubGlobal('wx', {
      getStorageSync: () => '',
      setStorageSync: (key: string, value: string) => {
        data.set(key, value)
      },
    })

    const handle = await persistStore(createStore(), {
      key: 'no-remove',
      debounce: 0,
    })
    await handle.clear()
    expect(data.get('no-remove')).toBe('')
    await handle.stop()
  })

  it('falls back to localStorage and then memory', async () => {
    const localData = new Map<string, string>()
    vi.stubGlobal('wx', {})
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => localData.get(key) ?? null,
      setItem: (key: string, value: string) => {
        localData.set(key, value)
      },
      removeItem: (key: string) => {
        localData.delete(key)
      },
    })

    const store = createStore()
    const localHandle = await persistStore(store, {
      key: 'local',
      debounce: 0,
    })
    store.increment()
    await localHandle.flush()
    expect(JSON.parse(localData.get('local')!).d.count).toBe(1)
    await localHandle.clear()
    expect(localData.has('local')).toBe(false)
    await localHandle.stop()

    vi.stubGlobal('wx', undefined)
    vi.stubGlobal('localStorage', undefined)
    const memoryKey = `memory-${Math.random()}`
    const memoryStore = createStore()
    const memoryHandle = await persistStore(memoryStore, {
      key: memoryKey,
      debounce: 0,
    })
    memoryStore.increment()
    await memoryHandle.flush()
    await memoryHandle.stop()

    const restored = createStore()
    const restoredHandle = await persistStore(restored, { key: memoryKey })
    expect(restored.count).toBe(1)
    await restoredHandle.clear()
    await restoredHandle.stop()
  })

  it('reports a stored value that is not a string', async () => {
    const onError = vi.fn()
    const storage: PersistStorage = {
      get: () => 5 as unknown as string,
      set: () => {},
    }
    const handle = await persistStore(createStore(), {
      key: 'not-string',
      storage,
      onError,
    })

    expect(onError).toHaveBeenCalledWith(expect.any(TypeError))
    expect(handle.restored).toBe(false)
  })

  it('restores a plain object store and a non-object state', async () => {
    const storage = createStorage()
    storage.data.set('plain', envelope({ count: 7 }))
    const plain: Record<string, unknown> = { count: 0 }
    const plainHandle = await persistStore(plain, {
      key: 'plain',
      storage,
      paths: ['count'] as never,
    })
    expect(plain.count).toBe(7)
    await plainHandle.stop()

    const onError = vi.fn()
    const badState = { $state: 5 }
    const badHandle = await persistStore(badState, {
      key: 'bad-state',
      storage: createStorage(),
      paths: ['count'] as never,
      onError,
    })
    expect(badHandle.restored).toBe(false)
    expect(onError).toHaveBeenCalled()
  })

  it('reports an empty parsed path', async () => {
    const onError = vi.fn()
    const handle = await persistStore(createStore(), {
      key: 'dot',
      storage: createStorage(),
      paths: ['.'] as never,
      onError,
    })

    expect(handle.restored).toBe(false)
    expect(onError).toHaveBeenCalled()
  })

  it('reports saved payloads that are not objects or entries', async () => {
    const onError = vi.fn()
    const pathsStorage = createStorage()
    pathsStorage.data.set('paths', envelope(5))
    await persistStore(createStore(), {
      key: 'paths',
      storage: pathsStorage,
      paths: ['count'],
      onError,
    })

    const wholeStorage = createStorage()
    wholeStorage.data.set('whole', envelope(5))
    const whole = await persistStore(createStore(), {
      key: 'whole',
      storage: wholeStorage,
      onError,
    })

    expect(whole.restored).toBe(false)
    expect(onError).toHaveBeenCalledTimes(2)
  })

  it('warns and ignores __proto__ and unknown keys while restoring', async () => {
    setDevMode(true)
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const storage = createStorage()
    storage.data.set(
      'proto',
      envelope(JSON.parse('{"__proto__":{"polluted":true},"unknown":1,"count":3}')),
    )

    const store = createStore()
    const handle = await persistStore(store, { key: 'proto', storage })
    expect(store.count).toBe(3)
    expect(warn).toHaveBeenCalled()
    await handle.stop()
    warn.mockRestore()
  })

  it('reports without onError and survives a throwing onError', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const storage: PersistStorage = {
      get: () => {
        throw new Error('read failed')
      },
      set: () => {},
    }

    await persistStore(createStore(), { key: 'report', storage })
    expect(errorSpy).toHaveBeenCalled()

    const onError = vi.fn(() => {
      throw new Error('handler failed')
    })
    await persistStore(createStore(), { key: 'report', storage, onError })
    expect(onError).toHaveBeenCalled()
    expect(errorSpy.mock.calls.length).toBeGreaterThan(1)
    errorSpy.mockRestore()
  })

  it('cancels a pending debounce timer on clear', async () => {
    const storage = createStorage()
    const store = createStore()
    const handle = await persistStore(store, {
      key: 'timer',
      storage,
      debounce: 1000,
    })

    store.increment()
    await handle.clear()
    expect(storage.data.has('timer')).toBe(false)
    await handle.stop()
  })

  it('reports a failing remove during clear', async () => {
    const onError = vi.fn()
    const storage: PersistStorage = {
      get: () => null,
      set: () => {},
      remove: () => {
        throw new Error('remove failed')
      },
    }
    const handle = await persistStore(createStore(), {
      key: 'clear-error',
      storage,
      onError,
    })

    await handle.clear()
    expect(onError).toHaveBeenCalled()
    await handle.stop()
  })

  it('rejects malformed values inside a saved envelope', async () => {
    const marker = '__xinhao_type__'
    const cases: unknown[] = [
      { [marker]: 'date', value: 5 },
      { [marker]: 'number', value: 'bogus' },
      { [marker]: 'object', value: 5 },
      { [marker]: 'object', value: [['a']] },
      { [marker]: 'object', value: [5] },
    ]

    for (const value of cases) {
      const onError = vi.fn()
      const storage = createStorage()
      storage.data.set('bad', envelope({ nested: value }))
      const handle = await persistStore(createStore(), {
        key: 'bad',
        storage,
        apply: () => {},
        onError,
      })
      expect(handle.restored).toBe(false)
      expect(onError).toHaveBeenCalledWith(expect.any(TypeError))
      await handle.stop()
    }
  })

  it('encodes null and nested plain objects', async () => {
    const storage = createStorage()
    const plain: Record<string, unknown> = { empty: null, user: { age: 3 } }
    const handle = await persistStore(plain, { key: 'plain', storage })

    await handle.flush()
    const saved = JSON.parse(storage.data.get('plain')!).d
    expect(saved).toEqual({ empty: null, user: { age: 3 } })
    await handle.stop()
  })

  it('restores a function-valued store directly', async () => {
    const storage = createStorage()
    storage.data.set('fn', envelope({ count: 2 }))
    const fn = Object.assign(function store() {}, { count: 0 })
    const handle = await persistStore(fn as never, {
      key: 'fn',
      storage,
    })

    expect(handle.restored).toBe(true)
    expect((fn as unknown as { count: number }).count).toBe(2)
    await handle.stop()

    const protoStorage = createStorage()
    protoStorage.data.set(
      'fn-proto',
      envelope(JSON.parse('{"__proto__":{"polluted":true},"count":4}')),
    )
    const protoFn = Object.assign(function store() {}, { count: 0 })
    const protoHandle = await persistStore(protoFn as never, {
      key: 'fn-proto',
      storage: protoStorage,
    })
    expect(protoHandle.restored).toBe(true)
    expect((protoFn as unknown as { count: number }).count).toBe(4)
    expect(({} as Record<string, unknown>).polluted).toBeUndefined()
    await protoHandle.stop()
  })

  it('rolls back when a write disappears between traversal and setByPath', async () => {
    let reads = 0
    const target = {
      get a() {
        reads++
        return reads === 1 ? { b: 1 } : undefined
      },
    }
    const storage = createStorage()
    storage.data.set('proxy', envelope({ 'a.b': 5 }))
    const onError = vi.fn()
    const handle = await persistStore(target as never, {
      key: 'proxy',
      storage,
      paths: ['a.b'] as never,
      onError,
    })

    expect(handle.restored).toBe(false)
    expect(onError).toHaveBeenCalledWith(expect.any(TypeError))
    await handle.stop()
  })

  it('rolls back writes that do not survive a setter', async () => {
    const state: Record<string, unknown> = {}
    Object.defineProperty(state, 'x', {
      get: () => 1,
      set: () => {},
      enumerable: true,
      configurable: true,
    })
    const storage = createStorage()
    storage.data.set('sneaky', envelope({ x: 2 }))
    const onError = vi.fn()
    const handle = await persistStore(state as never, {
      key: 'sneaky',
      storage,
      paths: ['x'] as never,
      onError,
    })

    expect(handle.restored).toBe(false)
    expect(onError).toHaveBeenCalledWith(expect.any(TypeError))
    await handle.stop()
  })

  it('rolls back a new leaf when a later path fails inside the traversal', async () => {
    const state: Record<string, unknown> = { user: {} }
    const storage = createStorage()
    storage.data.set(
      'rollback',
      envelope({ 'user.name': 'Ada', 'user.age.deep.x': 1 }),
    )
    const onError = vi.fn()
    const handle = await persistStore(state as never, {
      key: 'rollback',
      storage,
      paths: ['user.name', 'user.age.deep.x'] as never,
      onError,
    })

    expect(state.user).toEqual({})
    expect(onError).toHaveBeenCalledWith(expect.any(TypeError))
    await handle.stop()
  })

  it('classifies wx storage errors by errMsg, message or neither', async () => {
    const onError = vi.fn()
    vi.stubGlobal('wx', {
      getStorage: (options: any) => options.fail(null),
      setStorage: () => {},
    })
    let handle = await persistStore(createStore(), { key: 'a', onError })
    expect(handle.restored).toBe(false)
    expect(onError).toHaveBeenCalled()

    onError.mockClear()
    vi.stubGlobal('wx', {
      getStorage: (options: any) => options.fail({ errMsg: 'x not found' }),
      setStorage: () => {},
    })
    handle = await persistStore(createStore(), { key: 'b', onError })
    expect(handle.restored).toBe(true)
    expect(onError).not.toHaveBeenCalled()

    vi.stubGlobal('wx', {
      getStorage: (options: any) => options.fail({ message: 'x not found' }),
      setStorage: () => {},
    })
    handle = await persistStore(createStore(), { key: 'c', onError })
    expect(handle.restored).toBe(true)
    expect(onError).not.toHaveBeenCalled()

    vi.stubGlobal('wx', {
      getStorage: (options: any) => options.fail({}),
      setStorage: () => {},
    })
    await persistStore(createStore(), { key: 'd', onError })
    expect(onError).toHaveBeenCalled()
  })

  it('ignores wx callbacks that settle twice and catches sync throws', async () => {
    vi.stubGlobal('wx', {
      getStorage: (options: any) => {
        options.success({ data: null })
        options.success({ data: null })
        options.fail(new Error('late'))
      },
      setStorage: () => {},
    })
    const handle = await persistStore(createStore(), { key: 'settled' })
    expect(handle.restored).toBe(true)

    vi.stubGlobal('wx', {
      getStorage: () => {
        throw new Error('sync boom')
      },
      setStorage: () => {},
    })
    const onError = vi.fn()
    const sync = await persistStore(createStore(), { key: 'sync', onError })
    expect(sync.restored).toBe(false)
    expect(onError).toHaveBeenCalled()
  })

  it('reports a Map selected for persistence', async () => {
    const storage = createStorage()
    const store = createStore()
    const onError = vi.fn()
    const handle = await persistStore(store, {
      key: 'map',
      storage,
      selector: () => new Map(),
      apply: () => {},
      onError,
    })

    store.increment()
    await handle.flush()
    expect(onError).toHaveBeenCalledWith(expect.any(TypeError))
    expect(storage.data.has('map')).toBe(false)
    await handle.stop()
  })

  it('skips writes when the selected value did not change', async () => {
    const storage = createStorage()
    const store = createStore()
    const handle = await persistStore(store, {
      key: 'stable',
      storage,
      debounce: 0,
      selector: () => ({ positive: store.count >= 0 }),
      apply: () => {},
    })

    store.increment()
    await Promise.resolve()
    expect(storage.data.has('stable')).toBe(false)
    await handle.stop()
  })
})
