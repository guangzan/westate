import { afterEach, describe, expect, it, vi } from 'vitest'
import { flushTaskQueue, queueTask } from '../src/scheduler'

describe('scheduler', () => {
  it('queues and flushes tasks', async () => {
    const calls: string[] = []
    queueTask(() => calls.push('a'))
    queueTask(() => calls.push('b'))
    expect(calls).toEqual([])

    flushTaskQueue()
    expect(calls).toEqual(['a', 'b'])

    // The microtask runner still fires harmlessly.
    await Promise.resolve()
    expect(calls).toEqual(['a', 'b'])
  })

  it('catches task errors', () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    queueTask(() => {
      throw new Error('boom')
    })
    flushTaskQueue()
    expect(spy).toHaveBeenCalled()
    spy.mockRestore()
  })

  it('falls back to setTimeout when Promise is unavailable', async () => {
    const calls: string[] = []
    vi.stubGlobal('Promise', undefined)
    try {
      queueTask(() => calls.push('later'))
      expect(calls).toEqual([])
    } finally {
      vi.unstubAllGlobals()
    }

    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(calls).toEqual(['later'])
    flushTaskQueue()
  })
})

describe('env', () => {
  afterEach(async () => {
    vi.resetModules()
    const env = await import('../src/env')
    env.resetDevMode()
  })

  it('defaults development mode to disabled', async () => {
    const env = await import('../src/env')
    env.resetDevMode()
    expect(env.isDevMode()).toBe(false)
  })

  it('honours setDevMode and keeps errors visible', async () => {
    const env = await import('../src/env')
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})

    env.setDevMode(false)
    env.warn('hidden')
    expect(warnSpy).not.toHaveBeenCalled()

    env.setDevMode(true)
    env.warn('shown')
    expect(warnSpy).toHaveBeenCalledOnce()

    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    env.setDevMode(false)
    env.reportError(new Error('x'), 'ctx')
    env.reportError(new Error('y'))
    expect(errorSpy).toHaveBeenCalledTimes(2)

    warnSpy.mockRestore()
    errorSpy.mockRestore()
  })
})
