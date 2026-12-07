import { describe, expect, it, vi } from 'vitest'
import { bindData, getBinding } from '../src/binding'
import { deepEqual } from '../src/equal'
import { signal } from '../src/reactivity'
import { reactive } from '../src/reactive'
import { flushTaskQueue } from '../src/scheduler'
import { createInstance } from './helpers'

describe('bindData validation', () => {
  it('requires a host with setData', () => {
    expect(() => bindData({} as never, {})).toThrow(/setData/)
  })

  it('reports initial and persistent snapshot failures', () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const instance = createInstance({ count: () => 1 })
    const binding = bindData(instance, { count: () => () => 1 })

    flushTaskQueue()
    expect(spy).toHaveBeenCalled()
    expect(instance.calls).toEqual([])
    binding.dispose()
    spy.mockRestore()
  })

  it('ignores a rejection that arrives after dispose', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    let reject: ((error: unknown) => void) | undefined
    const count = signal(0)
    const instance = {
      data: { count: 0 },
      setData() {
        return new Promise<void>((_resolve, rejectPromise) => {
          reject = rejectPromise
        })
      },
    }

    const binding = bindData(instance, { count: () => count() })
    count(1)
    flushTaskQueue()
    binding.dispose()
    reject!(new Error('late'))
    await Promise.resolve()
    await Promise.resolve()

    expect(spy).not.toHaveBeenCalled()
    spy.mockRestore()
  })
})

describe('bindData', () => {
  it('does not setData when initial values match', () => {
    const count = signal(0)
    const instance = createInstance({ count: 0 })
    const binding = bindData(instance, { count: () => count() })
    flushTaskQueue()

    expect(instance.calls).toEqual([])
    binding.dispose()
  })

  it('returns a handle that only exposes dispose', () => {
    const count = signal(0)
    const instance = createInstance({ count: 0 })
    const handle = bindData(instance, { count: () => count() })

    expect(Object.keys(handle)).toEqual(['dispose'])
    expect('keys' in handle).toBe(false)
    expect('flush' in handle).toBe(false)
    expect('disposed' in handle).toBe(false)

    const { dispose } = handle
    dispose()
  })

  it('keeps nested object identity in data while sending minimal patches', () => {
    const state = reactive({
      user: { name: 'Ada', profile: { city: 'London' } },
    })
    const instance = createInstance(state as any)
    const binding = bindData(instance, { user: () => state.user })
    flushTaskQueue()
    expect(instance.calls).toEqual([])

    state.user.profile.city = 'Paris'
    flushTaskQueue()
    expect(instance.calls).toEqual([{ 'user.profile.city': 'Paris' }])
    expect(instance.data).toMatchObject({
      user: { name: 'Ada', profile: { city: 'Paris' } },
    })

    state.user.name = 'Grace'
    flushTaskQueue()
    expect(instance.calls.at(-1)).toEqual({ 'user.name': 'Grace' })
    binding.dispose()
  })

  it('coalesces synchronous writes into one setData', () => {
    const count = signal(0)
    const instance = createInstance({ count: 0 })
    const binding = bindData(instance, { count: () => count() })

    count(1)
    count(2)
    count(3)
    flushTaskQueue()

    expect(instance.calls).toEqual([{ count: 3 }])
    binding.dispose()
  })

  it('sends full values when the page data is missing', () => {
    const state = reactive({ user: { name: 'Ada' } })
    const instance = createInstance({})
    const binding = bindData(instance, { user: () => state.user })
    flushTaskQueue()

    expect(instance.calls).toEqual([{ user: { name: 'Ada' } }])
    expect(instance.data.user).toEqual({ name: 'Ada' })
    binding.dispose()
  })

  it('diffs arrays by index when only a few entries change', () => {
    const state = reactive({
      list: [
        { title: 'a' },
        { title: 'b' },
        { title: 'c' },
        { title: 'd' },
        { title: 'e' },
        { title: 'f' },
      ],
    })
    const instance = createInstance(state as any)
    const binding = bindData(instance, { list: () => state.list })
    flushTaskQueue()

    state.list[1]!.title = 'B'
    flushTaskQueue()
    expect(instance.calls.at(-1)).toEqual({ 'list[1].title': 'B' })
    binding.dispose()
  })

  it('replaces arrays when their length changes', () => {
    const state = reactive({ list: [1, 2, 3] })
    const instance = createInstance(state as any)
    const binding = bindData(instance, { list: () => state.list })
    flushTaskQueue()

    state.list.push(4)
    flushTaskQueue()
    expect(instance.calls.at(-1)).toEqual({ list: [1, 2, 3, 4] })
    binding.dispose()
  })

  it('sends replacement values for Date values', () => {
    const state = reactive({ when: new Date(0) })
    const instance = createInstance({ when: new Date(0) })
    const binding = bindData(instance, { when: () => state.when })
    flushTaskQueue()
    expect(instance.calls).toEqual([])

    state.when = new Date(1000)
    flushTaskQueue()

    expect(instance.calls).toHaveLength(1)
    expect(instance.calls[0]!.when).toBeInstanceOf(Date)
    expect((instance.calls[0]!.when as Date).getTime()).toBe(1000)
    binding.dispose()
  })

  it('does not resend unchanged Date siblings', () => {
    const state = reactive({
      user: { name: 'Ada', joined: new Date(0) },
    })
    const instance = createInstance(state)
    const binding = bindData(instance, { user: () => state.user })
    flushTaskQueue()
    expect(instance.calls).toEqual([])

    state.user.name = 'Grace'
    flushTaskQueue()
    expect(instance.calls.at(-1)).toEqual({ 'user.name': 'Grace' })
    binding.dispose()
  })

  it('still resends invalid Date siblings', () => {
    const state = reactive({
      user: { name: 'Ada', joined: new Date(Number.NaN) },
    })
    const instance = createInstance(state)
    const binding = bindData(instance, { user: () => state.user })
    flushTaskQueue()

    state.user.name = 'Grace'
    flushTaskQueue()
    const payload = instance.calls.at(-1) as Record<string, unknown>
    expect(payload['user.name']).toBe('Grace')
    expect(
      Number.isNaN((payload['user.joined'] as Date).getTime()),
    ).toBe(true)
    binding.dispose()
  })

  it('replaces a parent object when a nested key cannot be addressed', () => {
    const state = reactive<{ user: Record<string, unknown> }>({
      user: { 'first.name': 'Ada' },
    })
    const instance = createInstance({ user: { 'first.name': 'Ada' } })
    const binding = bindData(instance, { user: () => state.user })
    flushTaskQueue()

    state.user['first.name'] = 'Grace'
    flushTaskQueue()
    expect(instance.calls.at(-1)).toEqual({
      user: { 'first.name': 'Grace' },
    })
    binding.dispose()
  })

  it('replaces arrays when most values changed', () => {
    const state = reactive({ list: [1, 2, 3, 4, 5, 6] })
    const instance = createInstance({ list: [1, 2, 3, 4, 5, 6] })
    const binding = bindData(instance, { list: () => state.list })
    flushTaskQueue()

    state.list.splice(0, 6, 7, 8, 9, 10, 11, 12)
    flushTaskQueue()
    expect(instance.calls.at(-1)).toEqual({ list: [7, 8, 9, 10, 11, 12] })
    binding.dispose()
  })

  it('sends undefined when a value is cleared', () => {
    const state = reactive<{ value: string | undefined }>({ value: 'x' })
    const instance = createInstance({ value: 'x' })
    const binding = bindData(instance, { value: () => state.value })
    flushTaskQueue()

    state.value = undefined
    flushTaskQueue()
    expect(instance.calls.at(-1)).toEqual({ value: undefined })
    binding.dispose()
  })

  it('stops sending after dispose even with queued writes', () => {
    const count = signal(0)
    const instance = createInstance({ count: 0 })
    const binding = bindData(instance, { count: () => count() })
    count(1)
    binding.dispose()
    flushTaskQueue()
    expect(instance.calls).toEqual([])
  })

  it('replaces objects when keys are removed', () => {
    const state = reactive<{ user: Record<string, unknown> }>({
      user: { name: 'Ada', age: 30 },
    })
    const instance = createInstance(state as any)
    const binding = bindData(instance, { user: () => state.user })
    flushTaskQueue()

    delete state.user.age
    flushTaskQueue()
    expect(instance.calls.at(-1)).toEqual({ user: { name: 'Ada' } })
    binding.dispose()
  })

  it('stops reacting after dispose', () => {
    const count = signal(0)
    const instance = createInstance({ count: 0 })
    const binding = bindData(instance, { count: () => count() })
    binding.dispose()
    count(1)
    flushTaskQueue()
    expect(instance.calls).toEqual([])
    expect(getBinding(instance)).toBeUndefined()
  })

  it('reports source errors and setData errors', () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const state = reactive({ value: 1 })
    const instance = createInstance({ value: 0 })
    try {
      const binding = bindData(instance, {
        value: () => {
          void state.value
          throw new Error('selector failed')
        },
      })
      expect(errorSpy).toHaveBeenCalledWith(
        expect.stringContaining('binding "value"'),
        expect.any(Error),
      )
      binding.dispose()

      const count = signal(0)
      const broken = createInstance({ count: 0 })
      broken.setData = () => {
        throw new Error('setData failed')
      }
      const binding2 = bindData(broken, { count: () => count() })
      count(1)
      flushTaskQueue()
      expect(errorSpy).toHaveBeenLastCalledWith(
        expect.stringContaining('[xinhao] binding'),
        expect.any(Error),
      )
      binding2.dispose()
    } finally {
      errorSpy.mockRestore()
    }
  })

  it('reports a persistent source failure only once', () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const state = reactive({ a: 0, b: 0 })
    const instance = createInstance({ a: 0, b: 0 })
    try {
      const binding = bindData(instance, {
        a: () => {
          void state.a
          throw new Error('unsupported value')
        },
        b: () => state.b,
      })
      flushTaskQueue()

      state.a = 1
      flushTaskQueue()
      state.a = 2
      flushTaskQueue()
      state.b = 5
      flushTaskQueue()

      const reports = errorSpy.mock.calls.filter(([message]) =>
        String(message).includes('binding "a"'),
      )
      expect(reports).toHaveLength(1)
      expect(instance.data).toMatchObject({ a: 0, b: 5 })
      binding.dispose()
    } finally {
      errorSpy.mockRestore()
    }
  })

  it('resends full values after a setData failure', () => {
    const state = reactive({ user: { name: 'Ada' } })
    const instance = createInstance({ user: { name: 'Ada' } })
    const original = instance.setData.bind(instance)
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    let failNext = true
    instance.setData = (payload, callback) => {
      if (failNext) {
        failNext = false
        throw new Error('setData failed')
      }
      original(payload, callback)
    }

    try {
      const binding = bindData(instance, { user: () => state.user })
      flushTaskQueue()
      expect(instance.calls).toEqual([])

      state.user.name = 'Grace'
      flushTaskQueue()
      expect(errorSpy).toHaveBeenCalledTimes(1)
      // The failed setData left the page data unchanged.
      expect(instance.data.user).toEqual({ name: 'Ada' })

      state.user.name = 'Linus'
      flushTaskQueue()
      expect(instance.calls.at(-1)).toEqual({ user: { name: 'Linus' } })
      expect(instance.data.user).toEqual({ name: 'Linus' })
      binding.dispose()
    } finally {
      errorSpy.mockRestore()
    }
  })

  it('retries a failed key when another key changes', () => {
    const state = reactive({ count: 0, other: 0 })
    const instance = createInstance({ count: 0, other: 0 })
    const original = instance.setData.bind(instance)
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    let failNext = true
    instance.setData = (payload, callback) => {
      if (failNext) {
        failNext = false
        throw new Error('setData failed')
      }
      original(payload, callback)
    }

    try {
      const binding = bindData(instance, {
        count: () => state.count,
        other: () => state.other,
      })
      flushTaskQueue()

      state.count = 1
      flushTaskQueue()
      expect(errorSpy).toHaveBeenCalledTimes(1)
      expect(instance.data.count).toBe(0)

      state.other = 1
      flushTaskQueue()
      expect(instance.calls.at(-1)).toEqual({ count: 1, other: 1 })
      expect(instance.data).toMatchObject({ count: 1, other: 1 })
      binding.dispose()
    } finally {
      errorSpy.mockRestore()
    }
  })

  it('treats constructor/prototype as unsafe nested keys', () => {
    const state = reactive<{ user: Record<string, any> }>({
      user: { constructor: 'a' },
    })
    const instance = createInstance({ user: { constructor: 'a' } })
    const binding = bindData(instance, { user: () => state.user })
    flushTaskQueue()

    ;(state.user as { constructor: string }).constructor = 'b'
    flushTaskQueue()
    expect(instance.calls.at(-1)).toEqual({ user: { constructor: 'b' } })
    binding.dispose()
  })

  it('rolls back the baseline when setData rejects asynchronously', async () => {
    const state = reactive({ user: { name: 'Ada', age: 30 } })
    const instance = createInstance(state)
    const original = instance.setData.bind(instance)
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    let failNext = true
    instance.setData = (payload, callback) => {
      if (failNext) {
        failNext = false
        return Promise.reject(new Error('async setData failed'))
      }
      return original(payload, callback)
    }

    try {
      const binding = bindData(instance, { user: () => state.user })
      flushTaskQueue()
      expect(instance.calls).toEqual([])

      state.user.name = 'Grace'
      flushTaskQueue()
      await Promise.resolve()
      await Promise.resolve()
      expect(errorSpy).toHaveBeenCalledTimes(1)
      expect(instance.data.user).toEqual({ name: 'Ada', age: 30 })

      state.user.age = 31
      flushTaskQueue()
      expect(instance.calls.at(-1)).toEqual({
        user: { name: 'Grace', age: 31 },
      })
      expect(instance.data.user).toEqual({ name: 'Grace', age: 31 })
      binding.dispose()
    } finally {
      errorSpy.mockRestore()
    }
  })

  it('keeps the newest value when several setData calls reject out of order', async () => {
    const state = reactive({ user: { name: 'Ada' }, other: 0 })
    const instance = createInstance(state)
    const original = instance.setData.bind(instance)
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const pending: Array<{
      resolve: (value: unknown) => void
      reject: (error: unknown) => void
    }> = []
    let failing = true
    instance.setData = (payload, callback) => {
      if (!failing) return original(payload, callback)
      return new Promise((resolve, reject) => {
        pending.push({ resolve, reject })
      })
    }

    try {
      const binding = bindData(instance, {
        user: () => state.user,
        other: () => state.other,
      })
      flushTaskQueue()

      state.user.name = 'Grace'
      flushTaskQueue()
      state.user.name = 'Katherine'
      flushTaskQueue()
      expect(pending).toHaveLength(2)

      pending[1]!.reject(new Error('latest failed'))
      await Promise.resolve()
      await Promise.resolve()
      pending[0]!.reject(new Error('older failed'))
      await Promise.resolve()
      await Promise.resolve()
      expect(errorSpy).toHaveBeenCalledTimes(2)

      failing = false
      state.other = 1
      flushTaskQueue()
      expect(instance.data.user).toEqual({ name: 'Katherine' })
      binding.dispose()
    } finally {
      errorSpy.mockRestore()
    }
  })

  it('keeps the newest value when a later setData throws after an earlier rejection', async () => {
    const state = reactive({ user: { name: 'Ada' }, other: 0 })
    const instance = createInstance(state)
    const original = instance.setData.bind(instance)
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    let rejectPending: ((error: unknown) => void) | undefined
    let mode: 'async' | 'throw' | 'ok' = 'async'
    instance.setData = (payload, callback) => {
      if (mode === 'async') {
        mode = 'throw'
        return new Promise((_resolve, reject) => {
          rejectPending = reject
        })
      }
      if (mode === 'throw') {
        mode = 'ok'
        throw new Error('sync setData failed')
      }
      return original(payload, callback)
    }

    try {
      const binding = bindData(instance, {
        user: () => state.user,
        other: () => state.other,
      })
      flushTaskQueue()

      state.user.name = 'Grace'
      flushTaskQueue()
      rejectPending!(new Error('async failed'))
      await Promise.resolve()
      await Promise.resolve()

      state.user.name = 'Katherine'
      flushTaskQueue()
      expect(errorSpy).toHaveBeenCalledTimes(2)

      state.other = 1
      flushTaskQueue()
      expect(instance.data.user).toEqual({ name: 'Katherine' })
      binding.dispose()
    } finally {
      errorSpy.mockRestore()
    }
  })

  it('does not treat the returned instance as a thenable', async () => {
    const state = reactive({ count: 0 })
    const instance = createInstance(state)
    const thenSpy = vi.fn()
    instance.then = thenSpy
    instance.setData = () => instance

    const binding = bindData(instance, { count: () => state.count })
    state.count = 1
    flushTaskQueue()
    await Promise.resolve()
    await Promise.resolve()
    expect(thenSpy).not.toHaveBeenCalled()
    binding.dispose()
  })

  it('validates data keys', () => {
    const instance = createInstance()
    expect(() => bindData(instance, { 'user.name': () => 1 })).toThrow(
      /Invalid data key/,
    )
    expect(() => bindData(instance, { ['__proto__']: () => 1 })).toThrow(
      /Invalid data key/,
    )
  })

  it('rejects rebinding an instance until the current binding is disposed', () => {
    const instance = createInstance({ count: 0 })
    const binding = bindData(instance, { count: () => 0 })
    expect(() => bindData(instance, { count: () => 0 })).toThrow(
      /existing binding/,
    )
    binding.dispose()
    const rebound = bindData(instance, { count: () => 0 })
    rebound.dispose()
  })

  it('supports sources that select data using instance properties', () => {
    const members = reactive({
      ada: { name: 'Ada Lovelace' },
      grace: { name: 'Grace Hopper' },
    })
    const instance = createInstance({ name: 'Grace Hopper' })
    instance.properties = { memberId: 'grace' }
    const binding = bindData(instance, {
      name: () => members[instance.properties.memberId as 'ada' | 'grace'].name,
    })
    flushTaskQueue()
    expect(instance.calls).toEqual([])

    members.grace.name = 'Grace B. Hopper'
    flushTaskQueue()
    expect(instance.data.name).toBe('Grace B. Hopper')

    // Properties are not reactive sources; rebind after changing them.
    instance.properties.memberId = 'ada'
    flushTaskQueue()
    expect(instance.data.name).toBe('Grace B. Hopper')

    binding.dispose()
    const rebound = bindData(instance, {
      name: () => members[instance.properties.memberId as 'ada' | 'grace'].name,
    })
    flushTaskQueue()
    expect(instance.data.name).toBe('Ada Lovelace')

    members.ada.name = 'Ada King'
    flushTaskQueue()
    expect(instance.data.name).toBe('Ada King')
    rebound.dispose()
  })
})

describe('binding lifecycle edges', () => {
  it('flushes nothing when no source is pending', () => {
    const instance = createInstance({ count: 0 })
    const binding = bindData(instance, { count: () => 0 })
    flushTaskQueue()
    const record = getBinding(instance)!
    record.flush()
    expect(instance.calls).toEqual([])
    binding.dispose()
  })

  it('ignores flush and dispose after dispose', () => {
    const instance = createInstance({ count: 0 })
    const binding = bindData(instance, { count: () => 0 })
    flushTaskQueue()
    const record = getBinding(instance)!
    binding.dispose()
    binding.dispose()
    record.flush()
    expect(instance.calls).toEqual([])
  })
})

describe('equal helpers', () => {
  it('compares snapshots', () => {
    expect(deepEqual({ a: [1, 2] }, { a: [1, 2] })).toBe(true)
    expect(deepEqual({ a: [1, 2] }, { a: [1, 3] })).toBe(false)
    expect(deepEqual({ a: 1 }, { b: 1 })).toBe(false)
    expect(deepEqual(new Date(0), new Date(0))).toBe(true)
    expect(deepEqual(NaN, NaN)).toBe(true)
  })
})
