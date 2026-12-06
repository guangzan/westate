import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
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
  return JSON.stringify({ __westate__: 1, v: version, d: data })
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
        paths: [''],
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
      'user.name': { __westate_type__: 'undefined' },
      'list[0].title': { __westate_type__: 'undefined' },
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
      paths: ['removed.name'],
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
      paths: ['missing.path'],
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
    const marker = '__westate_type__'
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
    const marker = '__westate_type__'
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
      envelope({ count: { __westate_type__: 'number', value: '-0' } }),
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
    storage.data.set('store', JSON.stringify({ __westate__: 1, v: 1 }))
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

  it('reports stored values without a westate envelope', async () => {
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
})
