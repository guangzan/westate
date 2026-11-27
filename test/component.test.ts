import { describe, expect, it, vi } from 'vitest'
import { connectComponent } from '../src/component'
import { getBinding } from '../src/binding'
import { signal } from '../src/signals'
import { defineStore } from '../src/store'
import { flushTaskQueue } from '../src/scheduler'
import { instantiate } from './helpers'

function createStore() {
  return defineStore(() => {
    const user = signal({ name: 'Ada' })
    const count = signal(0)
    function rename(name: string) {
      user.value.name = name
    }
    function increment() {
      count.value = count.value + 1
    }
    return { user, count, rename, increment }
  })
}

describe('connectComponent', () => {
  it('auto-maps state, injects methods and sets $store', () => {
    const store = createStore()
    const userAttached = vi.fn()
    const userDetached = vi.fn()

    const options = connectComponent({
      store,
      data: { local: true },
      properties: {
        compact: { type: Boolean, value: false },
      },
      methods: {
        existing() {
          return 'existing'
        },
      },
      lifetimes: {
        attached() {
          userAttached()
        },
        detached() {
          userDetached()
        },
      },
    })

    expect(options.data).toEqual({
      local: true,
      user: { name: 'Ada' },
      count: 0,
    })
    expect(typeof options.methods.rename).toBe('function')
    expect(typeof options.methods.increment).toBe('function')
    expect(options.methods.existing()).toBe('existing')

    const component = instantiate(options)
    options.lifetimes!.attached.call(component)
    expect(userAttached).toHaveBeenCalledTimes(1)
    expect(component.$store).toBe(store)

    component.rename('Grace')
    flushTaskQueue()
    expect(component.data.user.name).toBe('Grace')

    store.increment()
    flushTaskQueue()
    expect(component.data.count).toBe(1)

    options.lifetimes!.detached.call(component)
    expect(userDetached).toHaveBeenCalledTimes(1)

    store.increment()
    flushTaskQueue()
    expect(component.data.count).toBe(1)
  })

  it('supports an explicit view without setting $store', () => {
    const store = createStore()
    const options = connectComponent({
      store: () => ({
        name: store.user.name,
        count: store.count,
        add: store.increment,
      }),
      properties: {
        compact: { type: Boolean, value: false },
      },
      data: { label: '关注' },
      methods: {
        onFollow() {
          return this.add()
        },
      },
    })

    expect(options.data).toEqual({
      label: '关注',
      name: 'Ada',
      count: 0,
    })
    expect(typeof options.methods.add).toBe('function')

    const component = instantiate(options)
    options.lifetimes!.attached.call(component)
    expect(component.$store).toBeUndefined()

    component.add()
    flushTaskQueue()
    expect(component.data.count).toBe(1)

    store.rename('Grace')
    flushTaskQueue()
    expect(component.data.name).toBe('Grace')
    options.lifetimes!.detached.call(component)
  })

  it('rejects data collisions with component data and properties', () => {
    const store = createStore()
    expect(() =>
      connectComponent({ store, data: { count: 1 } }),
    ).toThrow(/Cannot bind data key "count"/)
    expect(() =>
      connectComponent({ store, properties: { count: { type: Number } } }),
    ).toThrow(/Cannot bind data key "count"/)
    expect(() =>
      connectComponent({
        store: () => ({ name: store.user.name }),
        properties: { name: { type: String } },
      }),
    ).toThrow(/Cannot bind data key "name"/)
  })

  it('rejects method collisions', () => {
    const store = createStore()
    expect(() =>
      connectComponent({
        store,
        methods: { increment() {} },
      }),
    ).toThrow(/Cannot expose action "increment"/)

    expect(() =>
      connectComponent({
        store: () => ({ add: store.increment }),
        methods: { add() {} },
      }),
    ).toThrow(/Cannot expose action "add"/)
  })

  it('rejects reserved action names', () => {
    const reserved = defineStore(() => {
      const value = signal(1)
      function attached() {
        value.value = value.value + 1
      }
      return { value, attached }
    })
    expect(() => connectComponent({ store: reserved })).toThrow(/reserved/)
  })

  it('rejects a component-defined $store in automatic mode', () => {
    const store = createStore()
    expect(() =>
      connectComponent({ store, methods: { $store() {} } }),
    ).toThrow(/\$store/)
    expect(() =>
      connectComponent({ store, data: { $store: 'mine' } }),
    ).toThrow(/\$store/)
    expect(() =>
      connectComponent({ store, properties: { $store: { type: String } } }),
    ).toThrow(/\$store/)
  })

  it('leaves $store alone in view mode', () => {
    const store = createStore()
    const options = connectComponent({
      store: () => ({ count: store.count }),
      data: { $store: 'mine' },
    })
    expect(options.data.$store).toBe('mine')
  })

  it('throws at attach time if the instance already has $store', () => {
    const store = createStore()
    const options = connectComponent({ store })
    const component = instantiate(options)
    component.$store = 'existing'
    expect(() => options.lifetimes!.attached.call(component)).toThrow(/\$store/)
  })

  it('wraps lifetimes and registers a binding afterwards', () => {
    const store = createStore()
    let storeInAttached: unknown
    const options = connectComponent({
      store,
      lifetimes: {
        attached(this: any) {
          storeInAttached = this.$store
        },
      },
    })

    const component = instantiate(options)
    expect(getBinding(component)).toBeUndefined()
    options.lifetimes!.attached.call(component)
    expect(storeInAttached).toBe(store)
    expect(getBinding(component)?.keys).toEqual(['user', 'count'])
    options.lifetimes!.detached.call(component)
    expect(getBinding(component)).toBeUndefined()
  })

  it('supports legacy attached/detached definitions', () => {
    const store = createStore()
    const attached = vi.fn()
    const detached = vi.fn()
    const options = connectComponent({ store, attached, detached })

    const component = instantiate(options)
    options.attached!.call(component)
    expect(attached).toHaveBeenCalledTimes(1)

    store.increment()
    flushTaskQueue()
    expect(component.data.count).toBe(1)

    options.detached!.call(component)
    expect(detached).toHaveBeenCalledTimes(1)
  })

  it('keeps a legacy attached hook alongside other lifetimes', () => {
    const store = createStore()
    const attached = vi.fn()
    const created = vi.fn()
    const options = connectComponent({
      store,
      lifetimes: { created },
      attached,
    })

    expect(typeof options.attached).toBe('function')
    const component = instantiate(options)
    options.attached!.call(component)
    expect(attached).toHaveBeenCalledTimes(1)

    store.increment()
    flushTaskQueue()
    expect(component.data.count).toBe(1)
    options.lifetimes!.detached.call(component)
  })

  it('adds modern lifetimes when none are defined', () => {
    const store = createStore()
    const options = connectComponent({ store })
    expect(typeof options.lifetimes!.attached).toBe('function')
    expect(typeof options.lifetimes!.detached).toBe('function')

    const component = instantiate(options)
    options.lifetimes!.attached.call(component)
    store.increment()
    flushTaskQueue()
    expect(component.data.count).toBe(1)
    options.lifetimes!.detached.call(component)
  })

  it('only binds once when both lifetime styles run', () => {
    const store = createStore()
    const options = connectComponent({
      store,
      lifetimes: {
        attached() {},
      },
    })
    const component = instantiate(options)
    options.lifetimes!.attached.call(component)
    const binding = getBinding(component)
    options.lifetimes!.attached.call(component)
    expect(getBinding(component)).toBe(binding)
    options.lifetimes!.detached.call(component)
  })

  it('throws for invalid configuration and unsafe view keys', () => {
    expect(() => connectComponent(undefined as never)).toThrow(/options object/)
    expect(() => connectComponent({ store: undefined as never })).toThrow(
      /store/,
    )
    expect(() => connectComponent({ store: () => null as never })).toThrow(
      /plain object/,
    )
    expect(() =>
      connectComponent({ store: () => ({ 'a.b': 1 }) }),
    ).toThrow(/Invalid data key/)
    expect(() =>
      connectComponent({ store: () => ({ 'a.b': () => {} }) }),
    ).toThrow(/Invalid action key/)
    expect(() => connectComponent({ store: 'counter' as never })).toThrow(
      /store instance/,
    )
    expect(() => connectComponent({ store: {} as never })).not.toThrow()
  })
})
