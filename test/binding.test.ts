import { describe, expect, it, vi } from 'vitest'
import { bindData } from '../src/binding'
import { deepEqual } from '../src/equal'
import { signal } from '../src/reactivity'
import { reactive } from '../src/reactive'
import { flushTaskQueue } from '../src/scheduler'
import { createInstance } from './helpers'

describe('bindData', () => {
  it('does not setData when initial values match', () => {
    const count = signal(0)
    const instance = createInstance({ count: 0 })
    const binding = bindData(instance, { count: () => count() })
    flushTaskQueue()

    expect(instance.calls).toEqual([])
    binding.dispose()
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

  it('supports sync scheduling', () => {
    const count = signal(0)
    const instance = createInstance({ count: 0 })
    const binding = bindData(instance, { count: () => count() }, {
      scheduler: 'sync',
    })
    expect(instance.calls).toEqual([])

    count(1)
    expect(instance.calls).toEqual([{ count: 1 }])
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
    expect(binding.disposed).toBe(true)
  })

  it('refresh forces a full sync', () => {
    const state = reactive({ user: { name: 'Ada' } })
    const instance = createInstance({ user: { name: 'Ada' } })
    const binding = bindData(instance, { user: () => state.user })
    flushTaskQueue()

    instance.data.user = { name: 'stale' }
    binding.refresh()
    expect(instance.calls.at(-1)).toEqual({ user: { name: 'Ada' } })
    binding.dispose()
  })

  it('reports source errors and setData errors', () => {
    const onError = vi.fn()
    const state = reactive({ value: 1 })
    const instance = createInstance({ value: 0 })
    const binding = bindData(
      instance,
      {
        value: () => {
          void state.value
          throw new Error('selector failed')
        },
      },
      { onError },
    )
    expect(onError).toHaveBeenCalledWith(
      expect.any(Error),
      'value',
    )
    binding.dispose()

    const onError2 = vi.fn()
    const count = signal(0)
    const broken = createInstance({ count: 0 })
    broken.setData = () => {
      throw new Error('setData failed')
    }
    const binding2 = bindData(broken, { count: () => count() }, {
      onError: onError2,
    })
    count(1)
    flushTaskQueue()
    expect(onError2).toHaveBeenCalled()
    binding2.dispose()
  })

  it('splits payloads by size', () => {
    const onError = vi.fn()
    const state = reactive({
      a: 'x'.repeat(100),
      b: 'y'.repeat(100),
      c: 'z'.repeat(100),
    })
    const instance = createInstance({})
    const binding = bindData(
      instance,
      { a: () => state.a, b: () => state.b, c: () => state.c },
      { maxPayloadBytes: 180, onError },
    )
    flushTaskQueue()

    expect(instance.calls.length).toBeGreaterThan(1)
    expect(instance.data).toMatchObject(state)
    binding.dispose()
  })

  it('sends one key per chunk when the payload exceeds the limit', () => {
    const state = reactive({
      a: 'x'.repeat(100),
      b: 'y'.repeat(100),
      c: 'z'.repeat(100),
    })
    const instance = createInstance({})
    const binding = bindData(
      instance,
      { a: () => state.a, b: () => state.b, c: () => state.c },
      { maxPayloadBytes: 180 },
    )
    flushTaskQueue()

    expect(instance.calls).toHaveLength(3)
    for (const call of instance.calls) {
      expect(Object.keys(call)).toHaveLength(1)
    }
    expect(instance.data).toMatchObject(state)
    binding.dispose()
  })

  it('resends full values after a setData failure', () => {
    const state = reactive({ user: { name: 'Ada' } })
    const instance = createInstance({ user: { name: 'Ada' } })
    const original = instance.setData.bind(instance)
    const onError = vi.fn()
    let failNext = true
    instance.setData = (payload, callback) => {
      if (failNext) {
        failNext = false
        throw new Error('setData failed')
      }
      original(payload, callback)
    }

    const binding = bindData(instance, { user: () => state.user }, { onError })
    flushTaskQueue()
    expect(instance.calls).toEqual([])

    state.user.name = 'Grace'
    flushTaskQueue()
    expect(onError).toHaveBeenCalledTimes(1)
    // The failed setData left the page data unchanged.
    expect(instance.data.user).toEqual({ name: 'Ada' })

    state.user.name = 'Linus'
    flushTaskQueue()
    expect(instance.calls.at(-1)).toEqual({ user: { name: 'Linus' } })
    expect(instance.data.user).toEqual({ name: 'Linus' })
    binding.dispose()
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

  it('validates data keys', () => {
    const instance = createInstance()
    expect(() => bindData(instance, { 'user.name': () => 1 })).toThrow(
      /Invalid data key/,
    )
    expect(() => bindData(instance, { ['__proto__']: () => 1 })).toThrow(
      /Invalid data key/,
    )
  })
})

describe('equal helpers', () => {
  it('compares snapshots', () => {
    expect(deepEqual({ a: [1, 2] }, { a: [1, 2] })).toBe(true)
    expect(deepEqual({ a: [1, 2] }, { a: [1, 3] })).toBe(false)
    expect(deepEqual(new Date(0), new Date(0))).toBe(true)
    expect(deepEqual(NaN, NaN)).toBe(true)
  })
})
