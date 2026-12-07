import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { getBinding } from '../src/binding'
import { defineConfig, uninstall } from '../src/config'
import { setDevMode } from '../src/env'
import { flushTaskQueue } from '../src/scheduler'
import { resetSelectionState, selectState } from '../src/selection'
import { computed, signal } from '../src/signals'
import { defineStore } from '../src/store'
import { instantiate } from './helpers'

const g = globalThis as any

let capturedComponent: any
let originalPage: any
let originalComponent: any

function createStore() {
  return defineStore(() => {
    const user = signal({ name: 'Ada' })
    const count = signal(0)
    const double = computed(() => count.value * 2)
    function rename(name: string) {
      user.value.name = name
    }
    function increment(step = 1) {
      count.value += step
    }
    return { user, count, double, rename, increment }
  })
}

beforeEach(() => {
  originalPage = g.Page
  originalComponent = g.Component
  capturedComponent = undefined
  g.Page = () => {}
  g.Component = (options: unknown) => {
    capturedComponent = options
  }
})

afterEach(() => {
  uninstall()
  resetSelectionState()
  g.Page = originalPage
  g.Component = originalComponent
  setDevMode(false)
})

function mount(options: any) {
  const component = instantiate(options)
  ;(options.lifetimes ?? options).attached.call(component)
  return component
}

function unmount(options: any, component: any) {
  ;(options.lifetimes ?? options).detached.call(component)
}

describe('selectState components', () => {
  it('binds selections in attached and disposes in detached', () => {
    const store = createStore()
    defineConfig()

    g.Component({
      properties: { compact: { type: Boolean, value: false } },
      data: {
        label: '关注',
        name: selectState(() => store.user.name),
        count: selectState(() => store.count),
        double: selectState(() => store.double),
      },
      lifetimes: {
        attached: vi.fn(),
        detached: vi.fn(),
      },
      methods: {
        increment: store.increment,
        rename: store.rename,
      },
    })

    const options = capturedComponent
    expect(options.data).toEqual({
      label: '关注',
      name: 'Ada',
      count: 0,
      double: 0,
    })

    const component = mount(options)
    expect(getBinding(component)?.keys).toEqual(['name', 'count', 'double'])

    component.increment(2)
    flushTaskQueue()
    expect(component.data.count).toBe(2)
    expect(component.data.double).toBe(4)

    store.rename('Grace')
    flushTaskQueue()
    expect(component.data.name).toBe('Grace')

    unmount(options, component)
    expect(getBinding(component)).toBeUndefined()
  })

  it('adds modern lifetimes when none are defined', () => {
    const store = createStore()
    defineConfig()
    g.Component({
      data: { count: selectState(() => store.count) },
      methods: { increment: store.increment },
    })

    const options = capturedComponent
    expect(typeof options.lifetimes.attached).toBe('function')
    expect(typeof options.lifetimes.detached).toBe('function')
    const component = mount(options)
    component.increment()
    flushTaskQueue()
    expect(component.data.count).toBe(1)
    unmount(options, component)
  })

  it('supports top-level attached/detached definitions', () => {
    const store = createStore()
    defineConfig()
    const attached = vi.fn()
    const detached = vi.fn()

    g.Component({
      data: { count: selectState(() => store.count) },
      methods: { increment: store.increment },
      attached,
      detached,
    })

    const options = capturedComponent
    const component = mount(options)
    expect(attached).toHaveBeenCalledTimes(1)
    component.increment()
    flushTaskQueue()
    expect(component.data.count).toBe(1)
    unmount(options, component)
    expect(detached).toHaveBeenCalledTimes(1)
  })

  it('wraps lifetimes.attached even when a top-level hook also exists', () => {
    const store = createStore()
    defineConfig()
    const modernAttached = vi.fn()
    const topLevelAttached = vi.fn()
    const created = vi.fn()

    g.Component({
      data: { count: selectState(() => store.count) },
      methods: { increment: store.increment },
      attached: topLevelAttached,
      lifetimes: { attached: modernAttached, created },
    })

    const options = capturedComponent
    const component = mount(options)
    expect(modernAttached).toHaveBeenCalledTimes(1)
    expect(topLevelAttached).not.toHaveBeenCalled()
    expect(options.attached).toBe(topLevelAttached)
    expect(options.lifetimes.created).toBe(created)
    component.increment()
    flushTaskQueue()
    expect(component.data.count).toBe(1)
    unmount(options, component)
  })

  it('binds only once when attached runs twice', () => {
    const store = createStore()
    defineConfig()
    g.Component({
      data: { count: selectState(() => store.count) },
    })

    const component = instantiate(capturedComponent)
    capturedComponent.lifetimes.attached.call(component)
    const binding = getBinding(component)
    capturedComponent.lifetimes.attached.call(component)
    expect(getBinding(component)).toBe(binding)
    capturedComponent.lifetimes.detached.call(component)
  })

  it('rejects store actions declared outside methods', () => {
    const store = createStore()
    defineConfig()

    expect(() =>
      g.Component({
        data: { count: selectState(() => store.count) },
        increment: store.increment,
      }),
    ).toThrow(/put it in `methods`/)
  })

  it('rejects reserved and colliding method names', () => {
    const store = createStore()
    defineConfig()

    expect(() =>
      g.Component({
        data: { count: selectState(() => store.count) },
        methods: { attached: store.increment },
      }),
    ).toThrow(/reserved/)

    expect(() =>
      g.Component({
        data: { count: selectState(() => store.count) },
        methods: { count: store.increment },
      }),
    ).toThrow(/data already defines it/)
  })

  it('rejects nested selections', () => {
    const store = createStore()
    defineConfig()

    expect(() =>
      g.Component({
        data: { nested: { count: selectState(() => store.count) } },
      }),
    ).toThrow(/top level of `data`/)
  })

  it('rejects a store action placed in data', () => {
    const store = createStore()
    defineConfig()

    expect(() =>
      g.Component({
        data: { increment: store.increment },
      }),
    ).toThrow(/in component data/)
  })

  it('rejects a selected key that collides with a property', () => {
    const store = createStore()
    defineConfig()

    expect(() =>
      g.Component({
        properties: { count: { type: Number, value: 0 } },
        data: { count: selectState(() => store.count) },
      }),
    ).toThrow(/property already defines it/)
  })
})

describe('component lifecycle variants', () => {
  it('passes component options without selections through unchanged', () => {
    defineConfig()
    const raw = { data: { local: 1 } }
    g.Component(raw)
    expect(capturedComponent).toBe(raw)
  })

  it('adds attach and detach hooks when lifetimes is empty', () => {
    const store = createStore()
    defineConfig()
    g.Component({
      lifetimes: {},
      data: { count: selectState(() => store.count) },
    })

    const options = capturedComponent
    const component = instantiate(options)
    options.lifetimes.attached.call(component)
    expect(getBinding(component)?.keys).toEqual(['count'])
    options.lifetimes.detached.call(component)
    expect(getBinding(component)).toBeUndefined()
  })

  it('wraps top-level attached and detached when lifetimes lacks them', () => {
    const store = createStore()
    defineConfig()
    g.Component({
      lifetimes: {},
      attached() {},
      detached() {},
      data: { count: selectState(() => store.count) },
    })

    const options = capturedComponent
    expect(typeof options.attached).toBe('function')
    expect(typeof options.detached).toBe('function')

    const component = instantiate(options)
    options.attached.call(component)
    expect(getBinding(component)?.keys).toEqual(['count'])
    options.detached.call(component)
    expect(getBinding(component)).toBeUndefined()
  })

  it('preserves top-level hooks when lifetimes already defines them', () => {
    const store = createStore()
    defineConfig()
    const topAttached = vi.fn()
    const topDetached = vi.fn()
    g.Component({
      lifetimes: { attached() {}, detached() {} },
      attached: topAttached,
      detached: topDetached,
      data: { count: selectState(() => store.count) },
    })

    const options = capturedComponent
    expect(options.attached).toBe(topAttached)
    expect(options.detached).toBe(topDetached)

    const component = instantiate(options)
    options.lifetimes.attached.call(component)
    expect(getBinding(component)?.keys).toEqual(['count'])
    options.lifetimes.detached.call(component)
    expect(getBinding(component)).toBeUndefined()
  })
})

describe('bindData still works alongside selectState', () => {
  it('manual binding is untouched by the constructor patch', async () => {
    const store = createStore()
    defineConfig()
    const { bindData } = await import('../src/binding')
    const component = instantiate({ data: { row: { id: 1 } } })
    const handle = bindData(component, {
      row: () => ({ id: store.count }),
    })
    flushTaskQueue()
    expect(component.data.row.id).toBe(0)
    handle.dispose()
  })
})
