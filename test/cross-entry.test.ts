import { afterEach, describe, expect, it, vi } from 'vitest'

afterEach(() => {
  vi.resetModules()
})

describe('cross-entry runtime', () => {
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
    const store = second.defineStore('cross', () => ({ count }))
    expect(store.count).toBe(1)
  })
})
