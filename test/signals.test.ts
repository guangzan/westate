import { describe, expect, it } from 'vitest'
import { isReactive, markRaw, toRaw } from '../src/reactive'
import { computed, isComputedValue, isSignalValue, signal } from '../src/signals'

describe('signal', () => {
  it('reads and writes primitives', () => {
    const count = signal(0)
    expect(count()).toBe(0)
    count(2)
    expect(count()).toBe(2)
  })

  it('supports an absent initial value', () => {
    const value = signal<number>()
    expect(value()).toBeUndefined()
    value(1)
    expect(value()).toBe(1)
  })

  it('wraps plain objects and arrays on creation and write', () => {
    const user = signal({ name: 'Ada' })
    expect(isReactive(user())).toBe(true)
    expect(toRaw(user())).toEqual({ name: 'Ada' })

    user().name = 'Grace'
    expect(user().name).toBe('Grace')

    user({ name: 'Linus' })
    expect(isReactive(user())).toBe(true)
    expect(user().name).toBe('Linus')

    const items = signal<string[]>([])
    items().push('x')
    expect(items()).toEqual(['x'])
    expect(isReactive(items())).toBe(true)
  })

  it('leaves markRaw values and non-plain objects untouched', () => {
    const raw = markRaw({ name: 'raw' })
    const value = signal(raw)
    expect(value()).toBe(raw)
    expect(isReactive(value())).toBe(false)

    const date = new Date(0)
    const when = signal(date)
    expect(when()).toBe(date)
  })

  it('is branded', () => {
    expect(isSignalValue(signal(1))).toBe(true)
    expect(isSignalValue(() => 1)).toBe(false)
  })
})

describe('computed', () => {
  it('tracks dependencies and is readonly', () => {
    const count = signal(1)
    const double = computed(() => count() * 2)
    expect(double()).toBe(2)
    count(3)
    expect(double()).toBe(6)
  })

  it('is branded separately from signals and actions', () => {
    const value = computed(() => 1)
    expect(isComputedValue(value)).toBe(true)
    expect(isSignalValue(value)).toBe(false)
    expect(isComputedValue(() => 1)).toBe(false)
  })
})
