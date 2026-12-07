import { describe, expect, it, vi } from 'vitest'
import { isReactive, markRaw, toRaw } from '../src/reactive'
import { computed, isComputedValue, isSignalValue, signal } from '../src/signals'
import { action, batch, effect, untracked } from '../src/reactivity'

describe('signal', () => {
  it('reads and writes through .value', () => {
    const count = signal(0)
    expect(count.value).toBe(0)
    count.value = 2
    expect(count.value).toBe(2)
  })

  it('peeks without tracking', () => {
    const count = signal(0)
    const runs: number[] = []
    const stop = effect(() => {
      runs.push(count.peek())
    })
    expect(runs).toEqual([0])

    count.value = 1
    expect(runs).toEqual([0])

    count.value = 2
    expect(runs).toEqual([0])
    stop()
  })

  it('isolates a throwing subscriber from other subscribers', () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const count = signal(0)
    const seen: number[] = []
    const stopBad = count.subscribe(() => {
      throw new Error('boom')
    })
    const stopGood = count.subscribe((value) => seen.push(value))

    try {
      expect(() => {
        count.value = 1
      }).not.toThrow()
      expect(seen).toEqual([0, 1])
      expect(errorSpy).toHaveBeenCalledWith(
        expect.stringContaining('signal.subscribe subscriber'),
        expect.any(Error),
      )
    } finally {
      stopBad()
      stopGood()
      errorSpy.mockRestore()
    }
  })

  it('subscribes to changes and stops on demand', () => {
    const count = signal(0)
    const seen: number[] = []
    const stop = count.subscribe((value) => seen.push(value))
    expect(seen).toEqual([0])

    count.value = 1
    count.value = 2
    stop()
    count.value = 3
    expect(seen).toEqual([0, 1, 2])
  })

  it('throws when subscribe receives a non-function', () => {
    const count = signal(0)
    expect(() => count.subscribe(1 as never)).toThrow(TypeError)
  })

  it('skips writes of an identical value', () => {
    const count = signal(0)
    let runs = 0
    const stop = effect(() => {
      runs++
      count.value
    })
    expect(runs).toBe(1)
    count.value = 0
    expect(runs).toBe(1)
    count.value = 1
    expect(runs).toBe(2)
    stop()
  })

  it('preserves negative zero across reads and writes', () => {
    const value = signal(0)
    value.value = -0
    expect(Object.is(value.value, -0)).toBe(true)

    value.value = 0
    expect(Object.is(value.value, 0)).toBe(true)
  })

  it('supports an absent initial value', () => {
    const value = signal<number>()
    expect(value.value).toBeUndefined()
    value.value = 1
    expect(value.value).toBe(1)
  })

  it('wraps plain objects and arrays on creation and write', () => {
    const user = signal({ name: 'Ada' })
    expect(isReactive(user.value)).toBe(true)
    expect(toRaw(user.value)).toEqual({ name: 'Ada' })

    user.value.name = 'Grace'
    expect(user.value.name).toBe('Grace')

    user.value = { name: 'Linus' }
    expect(isReactive(user.value)).toBe(true)
    expect(user.value.name).toBe('Linus')

    const items = signal<string[]>([])
    items.value.push('x')
    expect(items.value).toEqual(['x'])
    expect(isReactive(items.value)).toBe(true)
  })

  it('leaves markRaw values and non-plain objects untouched', () => {
    const raw = markRaw({ name: 'raw' })
    const value = signal(raw)
    expect(value.value).toBe(raw)
    expect(isReactive(value.value)).toBe(false)

    const date = new Date(0)
    const when = signal(date)
    expect(when.value).toBe(date)
  })

  it('is branded', () => {
    expect(isSignalValue(signal(1))).toBe(true)
    expect(isSignalValue(() => 1)).toBe(false)
  })

  it('stringifies and serializes to the current value', () => {
    const count = signal(1)
    expect(count.valueOf()).toBe(1)
    expect(count.toString()).toBe('1')
    expect(count.toJSON()).toBe(1)
    expect(JSON.stringify({ count })).toBe('{"count":1}')
  })
})

describe('computed', () => {
  it('tracks dependencies and is readonly', () => {
    const count = signal(1)
    const double = computed(() => count.value * 2)
    expect(double.value).toBe(2)
    count.value = 3
    expect(double.value).toBe(6)
  })

  it('passes the previous value to the getter', () => {
    const count = signal(1)
    const seen: Array<number | undefined> = []
    const double = computed<number>((previous) => {
      seen.push(previous)
      return count.value * 2
    })
    expect(double.value).toBe(2)
    count.value = 2
    expect(double.value).toBe(4)
    expect(seen).toEqual([undefined, 2])
  })

  it('preserves negative zero in computed results', () => {
    const source = signal(0)
    const mirrored = computed(() => source.value)
    expect(Object.is(mirrored.value, 0)).toBe(true)

    source.value = -0
    expect(Object.is(mirrored.value, -0)).toBe(true)
  })

  it('subscribes to recomputations', () => {
    const count = signal(1)
    const double = computed(() => count.value * 2)
    const seen: number[] = []
    const stop = double.subscribe((value) => seen.push(value))
    count.value = 2
    stop()
    count.value = 3
    expect(seen).toEqual([2, 4])
  })

  it('rejects a non-function getter', () => {
    expect(() => computed(1 as never)).toThrow(TypeError)
  })

  it('is branded separately from signals and actions', () => {
    const value = computed(() => 1)
    expect(isComputedValue(value)).toBe(true)
    expect(isSignalValue(value)).toBe(false)
    expect(isComputedValue(() => 1)).toBe(false)
  })
})

describe('effect', () => {
  it('runs immediately and on dependency changes', () => {
    const count = signal(0)
    const seen: number[] = []
    const stop = effect(() => {
      seen.push(count.value)
    })
    count.value = 1
    count.value = 2
    stop()
    count.value = 3
    expect(seen).toEqual([0, 1, 2])
  })

  it('runs the cleanup returned by the previous run', () => {
    const count = signal(0)
    const cleaned: number[] = []
    const stop = effect(() => {
      const value = count.value
      return () => cleaned.push(value)
    })
    count.value = 1
    count.value = 2
    stop()
    expect(cleaned).toEqual([0, 1, 2])
  })
})

describe('batch', () => {
  it('flushes effects once after the outermost batch', () => {
    const count = signal(0)
    const seen: number[] = []
    const stop = effect(() => {
      seen.push(count.value)
    })
    batch(() => {
      count.value = 1
      count.value = 2
    })
    expect(seen).toEqual([0, 2])
    stop()
  })

  it('returns the callback result', () => {
    expect(batch(() => 42)).toBe(42)
  })
})

describe('untracked', () => {
  it('reads signals without subscribing the effect', () => {
    const count = signal(0)
    const other = signal(10)
    const seen: Array<[number, number]> = []
    const stop = effect(() => {
      seen.push([count.value, untracked(() => other.value)])
    })
    count.value = 1
    other.value = 11
    count.value = 2
    stop()
    expect(seen).toEqual([
      [0, 10],
      [1, 10],
      [2, 11],
    ])
  })

  it('returns the callback result', () => {
    expect(untracked(() => 7)).toBe(7)
  })
})

describe('action', () => {
  it('batches writes and does not track reads', () => {
    const count = signal(0)
    const seen: number[] = []
    const stop = effect(() => {
      seen.push(count.value)
    })
    const increment = action((step: number) => {
      count.value += step
      count.value += step
      return count.value
    })
    expect(increment(1)).toBe(2)
    expect(seen).toEqual([0, 2])
    stop()
  })

  it('preserves arguments and this', () => {
    const add = action(function (this: { base: number }, step: number) {
      return this.base + step
    })
    expect(add.call({ base: 1 }, 2)).toBe(3)
  })

  it('rejects a non-function', () => {
    expect(() => action(1 as never)).toThrow(TypeError)
  })
})

describe('computed helper members', () => {
  it('exposes peek, valueOf, toString and toJSON', () => {
    const count = signal(2)
    const double = computed(() => count.value * 2)

    expect(double.peek()).toBe(4)
    expect(double.valueOf()).toBe(4)
    expect(String(double)).toBe('4')
    expect(double.toJSON()).toBe(4)
  })

  it('subscribes to a computed value', () => {
    const count = signal(2)
    const double = computed(() => count.value * 2)
    const seen: number[] = []
    const stop = double.subscribe((value) => seen.push(value))

    count.value = 3
    stop()
    expect(seen).toEqual([4, 6])
  })
})

describe('effect validation', () => {
  it('rejects a non-function', () => {
    expect(() => effect(1 as never)).toThrow(TypeError)
  })
})
