import { afterEach, describe, expect, it, vi } from 'vitest'
import { createInstance } from './helpers'

afterEach(() => {
  vi.resetModules()
})

describe('cross-entry runtime', () => {
  it('resolves a host global object without an unguarded globalThis read', async () => {
    vi.resetModules()
    const { getHost } = await import('../src/shared')
    expect(getHost()).toBe(globalThis)
  })

  it('shares the task queue between module instances', async () => {
    vi.resetModules()
    const producer = await import('../src/scheduler')
    vi.resetModules()
    const consumer = await import('../src/scheduler')

    producer.flushTaskQueue()
    const calls: string[] = []
    producer.queueTask(() => calls.push('queued'))
    consumer.flushTaskQueue()

    expect(calls).toEqual(['queued'])
  })

  it('shares one alien-signals runtime between module instances', async () => {
    vi.resetModules()
    const sharedModule = await import('../src/shared')
    const first = await import('../src/reactivity')
    const runtime = sharedModule.getShared().alienRuntime
    expect(runtime).toBeDefined()

    vi.resetModules()
    const second = await import('../src/reactivity')
    expect(sharedModule.getShared().alienRuntime).toBe(runtime)

    const count = first.signal(0)
    let runs = 0
    const stop = second.effect(() => {
      runs++
      void count()
    })
    count(1)
    expect(runs).toBe(2)
    stop()
  })

  it('lets only the first copy install the alien runtime', async () => {
    const { getAlienRuntime, getShared } = await import('../src/shared')
    const shared = getShared()
    const saved = shared.alienRuntime
    const first = {} as never
    const second = {} as never

    try {
      shared.alienRuntime = undefined
      expect(getAlienRuntime(first)).toBe(first)
      expect(getAlienRuntime(second)).toBe(first)
    } finally {
      shared.alienRuntime = saved
    }
  })

  it('shares reactive node state between module instances', async () => {
    vi.resetModules()
    const first = await import('../src/reactive')
    vi.resetModules()
    const second = await import('../src/reactive')

    const raw = { nested: { value: 1 } }
    const proxy = first.reactive(raw)

    expect(second.isReactive(proxy)).toBe(true)
    expect(second.toRaw(proxy)).toBe(raw)
    expect(second.snapshot(proxy)).toEqual(raw)
  })

  it('shares markRaw between module instances', async () => {
    vi.resetModules()
    const first = await import('../src/reactive')
    vi.resetModules()
    const second = await import('../src/reactive')

    const raw = { value: 1 }
    second.markRaw(raw)

    expect(first.reactive(raw)).toBe(raw)
  })

  it('recognizes secret brands across module instances', async () => {
    vi.resetModules()
    const first = await import('../src/signals')
    vi.resetModules()
    const second = await import('../src/store')

    const count = first.signal(1)
    const store = second.defineStore(() => ({ count }))
    expect(store.count).toBe(1)
  })

  it('shares bindings between module instances', async () => {
    vi.resetModules()
    const first = await import('../src/binding')
    const { signal } = await import('../src/signals')
    vi.resetModules()
    const second = await import('../src/binding')

    const count = signal(0)
    const instance = createInstance({ count: 0 })
    const binding = first.bindData(instance, { count: () => count() })

    const live = second.getBinding(instance)
    expect(live?.keys).toEqual(['count'])
    expect(live?.disposed).toBe(false)
    binding.dispose()
    expect(second.getBinding(instance)).toBeUndefined()
  })
})
