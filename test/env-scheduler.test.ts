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
    expect(errorSpy).toHaveBeenCalled()

    warnSpy.mockRestore()
    errorSpy.mockRestore()
  })
})
