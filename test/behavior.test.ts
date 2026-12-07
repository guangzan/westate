import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { getBinding } from '../src/binding'
import { defineConfig, uninstall } from '../src/config'
import { setDevMode } from '../src/env'
import { flushTaskQueue } from '../src/scheduler'
import { resetSelectionState, selectState } from '../src/selection'
import { computed, signal } from '../src/signals'
import { defineStore } from '../src/store'
import { createInstance } from './helpers'

const g = globalThis as any

let originalPage: any
let originalComponent: any
let originalBehavior: any
let capturedPage: any
let capturedComponent: any

function createStore() {
  return defineStore(() => {
    const count = signal(0)
    const local = signal('ready')
    const double = computed(() => count.value * 2)
    function increment(step = 1) {
      count.value = count.value + step
    }
    return { count, local, double, increment }
  })
}

beforeEach(() => {
  originalPage = g.Page
  originalComponent = g.Component
  originalBehavior = g.Behavior
  capturedPage = undefined
  capturedComponent = undefined
  g.Page = (options: unknown) => {
    capturedPage = options
  }
  g.Component = (options: unknown) => {
    capturedComponent = options
  }
  g.Behavior = (options: unknown) => options
})

afterEach(() => {
  uninstall()
  resetSelectionState()
  g.Page = originalPage
  g.Component = originalComponent
  g.Behavior = originalBehavior
  setDevMode(false)
})

function defineBehavior(options: Record<string, any>): any {
  return g.Behavior(options)
}

describe('Behavior selections', () => {
  it('resolves behavior data and binds it when the component attaches', () => {
    const store = createStore()
    defineConfig()

    const behavior = defineBehavior({
      data: { count: selectState(() => store.count) },
    })

    g.Component({ behaviors: [behavior] })
    const options = capturedComponent
    expect(options.data).toBeUndefined()
    expect(typeof options.lifetimes.attached).toBe('function')

    const component = createInstance({ count: 0 })
    options.lifetimes.attached.call(component)
    expect(getBinding(component)?.keys).toEqual(['count'])

    store.increment()
    flushTaskQueue()
    expect(component.data.count).toBe(1)

    options.lifetimes.detached.call(component)
    expect(getBinding(component)).toBeUndefined()
  })

  it('folds nested behavior selections into the composed behavior', () => {
    const store = createStore()
    defineConfig()

    const base = defineBehavior({
      data: { count: selectState(() => store.count) },
    })
    const composed = defineBehavior({ behaviors: [base] })

    g.Component({ behaviors: [composed] })
    const component = createInstance({ count: 0 })
    capturedComponent.lifetimes.attached.call(component)

    store.increment(2)
    flushTaskQueue()
    expect(component.data.count).toBe(2)
  })

  it('merges behavior selections with the component selections', () => {
    const store = createStore()
    defineConfig()

    const behavior = defineBehavior({
      data: { count: selectState(() => store.count) },
    })

    g.Component({
      behaviors: [behavior],
      data: { local: selectState(() => store.local) },
    })

    const component = createInstance({ count: 0, local: 'ready' })
    capturedComponent.lifetimes.attached.call(component)
    expect(getBinding(component)?.keys).toEqual(['count', 'local'])

    store.increment()
    flushTaskQueue()
    expect(component.data).toMatchObject({ count: 1, local: 'ready' })
  })

  it('binds behavior selections on pages through onLoad and onUnload', () => {
    const store = createStore()
    defineConfig()

    const behavior = defineBehavior({
      data: { count: selectState(() => store.count) },
    })

    g.Page({ data: { title: 'Counter' }, behaviors: [behavior] })
    const options = capturedPage
    const page = createInstance({ title: 'Counter', count: 0 })

    options.onLoad.call(page)
    store.increment()
    flushTaskQueue()
    expect(page.data.count).toBe(1)

    options.onUnload.call(page)
    expect(getBinding(page)).toBeUndefined()
  })

  it('rejects the same selected key across two behaviors', () => {
    const store = createStore()
    defineConfig()

    const first = defineBehavior({
      data: { count: selectState(() => store.count) },
    })

    expect(() =>
      defineBehavior({
        behaviors: [first],
        data: { count: selectState(() => store.count) },
      }),
    ).toThrow(/selected more than once/)
  })

  it('rejects a selected key that the component data already defines', () => {
    const store = createStore()
    defineConfig()

    const behavior = defineBehavior({
      data: { count: selectState(() => store.count) },
    })

    expect(() => g.Component({ behaviors: [behavior], data: { count: 0 } })).toThrow(
      /component data already defines it/,
    )
  })

  it('rejects a selected key that the page data already defines', () => {
    const store = createStore()
    defineConfig()

    const behavior = defineBehavior({
      data: { count: selectState(() => store.count) },
    })

    expect(() => g.Page({ behaviors: [behavior], data: { count: 0 } })).toThrow(
      /page data already defines it/,
    )
  })

  it('rejects a behavior selection that collides with its property', () => {
    const store = createStore()
    defineConfig()

    expect(() =>
      defineBehavior({
        properties: { count: { type: Number } },
        data: { count: selectState(() => store.count) },
      }),
    ).toThrow(/behavior property already defines it/)
  })

  it('validates action placement and nested markers in behavior options', () => {
    const store = createStore()
    defineConfig()

    expect(() =>
      defineBehavior({ data: { increment: store.increment } }),
    ).toThrow(/in behavior data/)
    expect(() =>
      defineBehavior({ increment: store.increment }),
    ).toThrow(/behavior top level/)
    expect(() =>
      defineBehavior({
        data: { nested: { count: selectState(() => store.count) } },
      }),
    ).toThrow(/top level of `data`/)

    const behavior = defineBehavior({
      methods: { increment: store.increment },
    })
    expect(typeof behavior.methods.increment).toBe('function')
  })

  it('keeps behavior options without selections and ignores invalid input', () => {
    defineConfig()
    const raw = { data: { local: 1 } }
    expect(defineBehavior(raw)).toBe(raw)
    expect(g.Behavior(null)).toBeNull()
    expect(g.Behavior([1]) as unknown).toEqual([1])
  })

  it('registers sources when a host Behavior returns no object', () => {
    const store = createStore()
    g.Behavior = () => undefined
    defineConfig()
    const input: Record<string, any> = {
      data: { count: selectState(() => store.count) },
    }

    expect(g.Behavior(input)).toBeUndefined()

    g.Component({ behaviors: [input] })
    const component = createInstance({ count: 0 })
    capturedComponent.lifetimes.attached.call(component)
    store.increment()
    flushTaskQueue()
    expect(component.data.count).toBe(1)
  })

  it('skips the Behavior patch when disabled or unavailable', () => {
    const beforeBehavior = g.Behavior
    defineConfig({ patchBehavior: false })
    expect(g.Behavior).toBe(beforeBehavior)
    uninstall()

    g.Behavior = undefined
    expect(() => defineConfig()).not.toThrow()
    expect(g.Behavior).toBeUndefined()
  })

  it('patches Behavior once and restores it through uninstall', () => {
    const beforeBehavior = g.Behavior
    defineConfig()
    const patched = g.Behavior
    expect(patched).not.toBe(beforeBehavior)

    defineConfig()
    expect(g.Behavior).toBe(patched)

    uninstall()
    expect(g.Behavior).toBe(beforeBehavior)
  })

  it('tolerates non-array behavior lists and entries', () => {
    const store = createStore()
    defineConfig()

    const behavior = defineBehavior({
      data: { count: selectState(() => store.count) },
    })

    g.Component({ behaviors: [null, 1, behavior] })
    const component = createInstance({ count: 0 })
    capturedComponent.lifetimes.attached.call(component)
    store.increment()
    flushTaskQueue()
    expect(component.data.count).toBe(1)
  })
})
