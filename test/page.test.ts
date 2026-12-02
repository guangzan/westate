import { describe, expect, it, vi } from 'vitest'
import { connectPage } from '../src/page'
import { computed, signal } from '../src/signals'
import { defineStore } from '../src/store'
import { flushTaskQueue } from '../src/scheduler'
import { instantiate } from './helpers'

function createStore() {
  return defineStore(() => {
    const count = signal(0)
    const user = signal({ name: 'Ada' })
    const double = computed(() => count.value * 2)
    function increment(step = 1) {
      count.value = count.value + step
    }
    function rename(name: string) {
      user.value.name = name
    }
    return { count, user, double, increment, rename }
  })
}

describe('connectPage', () => {
  it('auto-maps state/getters, exposes actions and sets $store', () => {
    const store = createStore()
    const options = connectPage({ store, data: { local: true } })

    expect(options.data).toEqual({
      local: true,
      count: 0,
      user: { name: 'Ada' },
      double: 0,
    })

    const page = instantiate(options)
    options.onLoad.call(page, {})

    expect(page.$store).toBe(store)
    expect(typeof page.increment).toBe('function')
    expect(typeof page.rename).toBe('function')

    page.increment(2)
    flushTaskQueue()
    expect(page.data).toMatchObject({ count: 2, double: 4 })

    store.rename('Grace')
    flushTaskQueue()
    expect(page.data.user.name).toBe('Grace')

    options.onUnload.call(page)
    store.increment()
    flushTaskQueue()
    expect(page.data.count).toBe(2)
  })

  it('skips getters whose value cannot be sent with setData', () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const store = defineStore(() => {
      const count = signal(0)
      const lookup = computed(() => new Map([['a', count.value]]))
      function increment() {
        count.value = count.value + 1
      }
      return { count, lookup, increment }
    })

    try {
      const options = connectPage({ store })
      expect(options.data).not.toHaveProperty('lookup')
      expect(options.data).toMatchObject({ count: 0 })

      const page = instantiate(options)
      options.onLoad.call(page, {})
      page.increment()
      flushTaskQueue()
      page.increment()
      flushTaskQueue()

      expect(page.data).toMatchObject({ count: 2 })
      expect(errorSpy).toHaveBeenCalledTimes(1)
      expect(errorSpy).toHaveBeenCalledWith(
        expect.stringContaining('data key "lookup"'),
        expect.any(Error),
      )
    } finally {
      errorSpy.mockRestore()
    }
  })

  it('supports an explicit view without setting $store', () => {
    const store = createStore()
    const options = connectPage({
      store: () => ({
        total: store.count,
        label: `${store.user.name}: ${store.double}`,
        add: store.increment,
      }),
      data: { local: true },
      onLoad() {
        this.add(3)
      },
    })

    expect(options.data).toEqual({
      local: true,
      total: 0,
      label: 'Ada: 0',
    })

    const page = instantiate(options)
    options.onLoad.call(page)

    expect(page.$store).toBeUndefined()
    expect(typeof page.add).toBe('function')
    expect(page.increment).toBeUndefined()

    flushTaskQueue()
    expect(page.data).toMatchObject({ total: 3, label: 'Ada: 6' })

    store.rename('Grace')
    flushTaskQueue()
    expect(page.data.label).toBe('Grace: 6')

    page.add(1)
    flushTaskQueue()
    expect(page.data.total).toBe(4)

    options.onUnload.call(page)
  })

  it('binds nothing for an empty view', () => {
    const options = connectPage({ store: () => ({}) })

    expect(options.data).toEqual({})
    const page = instantiate(options)
    options.onLoad.call(page)
    expect(page.$store).toBeUndefined()
    expect(page.increment).toBeUndefined()
    options.onUnload.call(page)
  })

  it('rejects data collisions with page data', () => {
    const store = createStore()
    expect(() => connectPage({ store, data: { count: 99 } })).toThrow(
      /Cannot bind data key "count"/,
    )
    expect(() =>
      connectPage({
        store: () => ({ count: store.count }),
        data: { count: 99 },
      }),
    ).toThrow(/Cannot bind data key "count"/)
  })

  it('rejects method collisions with page methods', () => {
    const store = createStore()
    expect(() =>
      connectPage({
        store,
        increment() {},
      }),
    ).toThrow(/Cannot expose action "increment"/)

    expect(() =>
      connectPage({
        store: () => ({ add: store.increment }),
        add() {},
      }),
    ).toThrow(/Cannot expose action "add"/)
  })

  it('rejects reserved action names', () => {
    const reserved = defineStore(() => {
      const value = signal(1)
      function onLoad() {
        value.value = value.value + 1
      }
      return { value, onLoad }
    })
    expect(() => connectPage({ store: reserved })).toThrow(/reserved/)

    const runtime = defineStore(() => {
      const value = signal(1)
      function setData() {
        value.value = value.value + 1
      }
      return { value, setData }
    })
    expect(() => connectPage({ store: runtime })).toThrow(/reserved/)

    const store = createStore()
    expect(() =>
      connectPage({
        store: () => ({ $state: store.increment }),
      }),
    ).toThrow(/reserved/)
  })

  it('rejects a page-defined $store in automatic mode', () => {
    const store = createStore()
    expect(() =>
      connectPage({
        store,
        $store() {},
      }),
    ).toThrow(/\$store/)
    expect(() =>
      connectPage({
        store,
        data: { $store: 'mine' },
      }),
    ).toThrow(/\$store/)
  })

  it('leaves $store alone in view mode', () => {
    const store = createStore()
    const options = connectPage({
      store: () => ({ count: store.count }),
      data: { $store: 'mine' },
    })
    expect(options.data.$store).toBe('mine')
  })

  it('throws for invalid configuration and unsafe keys', () => {
    expect(() => connectPage(undefined as never)).toThrow(/options object/)
    expect(() => connectPage({ store: undefined as never })).toThrow(/store/)
    expect(() => connectPage({ store: () => null as never })).toThrow(
      /plain object/,
    )
    expect(() => connectPage({ store: () => [] as never })).toThrow(
      /plain object/,
    )
    expect(() =>
      connectPage({ store: () => ({ 'user.name': 'Ada' }) }),
    ).toThrow(/Invalid data key/)
    expect(() =>
      connectPage({ store: () => ({ 'a.b': () => {} }) }),
    ).toThrow(/Invalid action key/)
    expect(() => connectPage({ store: 'counter' as never })).toThrow(
      /store instance/,
    )
    expect(() => connectPage({ store: 1 as never })).toThrow(/store instance/)
    expect(() => connectPage({ store: [1, 2] as never })).toThrow(
      /store instance/,
    )
  })

  it('reports runtime view errors and keeps the last good data', () => {
    const store = createStore()
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    let broken = false
    try {
      const options = connectPage({
        store: () => {
          const count = store.count
          if (broken) throw new Error('boom')
          return { count }
        },
      })

      const page = instantiate(options)
      options.onLoad.call(page)

      broken = true
      store.increment()
      flushTaskQueue()
      expect(errorSpy).toHaveBeenCalledWith(
        expect.stringContaining('store view'),
        expect.any(Error),
      )
      expect(page.data.count).toBe(0)

      broken = false
      store.increment()
      flushTaskQueue()
      expect(page.data.count).toBe(2)
      options.onUnload.call(page)
    } finally {
      errorSpy.mockRestore()
    }
  })

  it('freezes the view shape after registration', () => {
    const store = createStore()
    let extra = false
    let hideCount = false
    const options = connectPage({
      store: () => {
        const view: Record<string, unknown> = { count: store.count }
        if (extra) view.extra = 'new'
        if (hideCount) delete view.count
        return view
      },
    })

    const page = instantiate(options)
    options.onLoad.call(page)

    extra = true
    store.increment()
    flushTaskQueue()
    expect(page.data.count).toBe(1)
    expect(page.data.extra).toBeUndefined()

    hideCount = true
    store.increment()
    flushTaskQueue()
    expect(page.data.count).toBe(1)

    extra = false
    hideCount = false
    store.increment()
    flushTaskQueue()
    expect(page.data.count).toBe(3)
    options.onUnload.call(page)
  })

  it('tolerates pages without user lifecycle hooks', () => {
    const store = createStore()
    const options = connectPage({ store })
    const page = instantiate(options)
    expect(() => options.onLoad.call(page)).not.toThrow()
    expect(() => options.onUnload.call(page)).not.toThrow()
  })
})
