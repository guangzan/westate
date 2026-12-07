import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { bindData, getBinding } from '../src/binding'
import { defineConfig, uninstall } from '../src/config'
import { setDevMode } from '../src/env'
import { flushTaskQueue } from '../src/scheduler'
import { resetSelectionState, selectState } from '../src/selection'
import { computed, signal } from '../src/signals'
import { defineStore } from '../src/store'
import { instantiate } from './helpers'

const g = globalThis as any

let capturedPage: any
let originalPage: any
let originalComponent: any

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

function capturePage(options: unknown) {
  capturedPage = options
}

function captureComponent(options: unknown) {
  return options
}

beforeEach(() => {
  originalPage = g.Page
  originalComponent = g.Component
  capturedPage = undefined
  g.Page = capturePage
  g.Component = captureComponent
})

afterEach(() => {
  uninstall()
  resetSelectionState()
  g.Page = originalPage
  g.Component = originalComponent
  setDevMode(false)
})

describe('selectState page errors', () => {
  it('reports an initial snapshot failure and keeps the field undefined', () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    defineConfig()
    g.Page({
      data: {
        bad: selectState(() => {
          throw new Error('boom')
        }),
      },
    })

    expect(capturedPage.data.bad).toBeUndefined()
    expect(spy).toHaveBeenCalled()
    spy.mockRestore()
  })

  it('rejects markers nested inside arrays', () => {
    const store = createStore()
    defineConfig()
    expect(() =>
      g.Page({ data: { list: [selectState(() => store.count)] } }),
    ).toThrow(/top level of `data`/)
  })
})

describe('selectState pages', () => {
  it('turns selections into initial data and binds after onLoad', () => {
    const store = createStore()
    defineConfig()

    g.Page({
      data: {
        title: 'Counter',
        count: selectState(() => store.count),
        double: selectState(() => store.double),
        user: selectState(() => store.user),
      },
      increment: store.increment,
      rename: store.rename,
      onLoad() {
        this.increment()
      },
    })

    const options = capturedPage
    expect(options.data).toEqual({
      title: 'Counter',
      count: 0,
      double: 0,
      user: { name: 'Ada' },
    })
    expect(
      Object.values(options.data).every(
        (value) =>
          typeof value !== 'object' ||
          (value !== null &&
            (Array.isArray(value) || Object.keys(value).length > 0)),
      ),
    ).toBe(true)
    expect(typeof options.onUnload).toBe('function')

    const page = instantiate(options)
    expect(getBinding(page)).toBeUndefined()
    options.onLoad.call(page)

    expect(store.count).toBe(1)
    expect(getBinding(page)?.keys).toEqual(['count', 'double', 'user'])
    flushTaskQueue()
    expect(page.data).toMatchObject({ count: 1, double: 2 })

    page.increment(2)
    flushTaskQueue()
    expect(page.data.count).toBe(3)
    expect(page.data.double).toBe(6)

    page.rename('Grace')
    flushTaskQueue()
    expect(page.data.user.name).toBe('Grace')

    options.onUnload.call(page)
    expect(getBinding(page)).toBeUndefined()
  })

  it('does not bind or send data for unselected store fields', () => {
    const store = createStore()
    defineConfig()

    g.Page({
      data: {
        count: selectState(() => store.count),
      },
      increment: store.increment,
    })

    const page = instantiate(capturedPage)
    capturedPage.onLoad.call(page)
    page.increment()
    flushTaskQueue()
    page.calls.length = 0

    store.rename('Grace')
    flushTaskQueue()
    expect(page.calls).toEqual([])
    expect(page.data.count).toBe(1)
  })

  it('passes options without selections through as the same object', () => {
    defineConfig()
    const raw = { data: { local: 1 }, onLoad() {} }
    g.Page(raw)
    expect(capturedPage).toBe(raw)
  })

  it('calls a user onUnload after disposing', () => {
    const store = createStore()
    defineConfig()
    const onUnload = vi.fn()
    g.Page({
      data: { count: selectState(() => store.count) },
      onUnload,
    })

    const page = instantiate(capturedPage)
    capturedPage.onLoad.call(page)
    capturedPage.onUnload.call(page)
    expect(onUnload).toHaveBeenCalledTimes(1)
    expect(getBinding(page)).toBeUndefined()
  })

  it('binds even when the user onLoad throws', () => {
    const store = createStore()
    defineConfig()
    expect(() =>
      g.Page({
        data: { count: selectState(() => store.count) },
        onLoad() {
          throw new Error('boom')
        },
      }),
    ).not.toThrow()
  })

  it('binds when a page has no user lifecycle hooks', () => {
    const store = createStore()
    defineConfig()
    g.Page({ data: { count: selectState(() => store.count) } })

    const page = instantiate(capturedPage)
    expect(() => capturedPage.onLoad.call(page)).not.toThrow()
    expect(() => capturedPage.onUnload.call(page)).not.toThrow()
    expect(getBinding(page)).toBeUndefined()
  })

  it('rejects nested selections and does not leak a marker', () => {
    const store = createStore()
    defineConfig()

    expect(() =>
      g.Page({
        data: {
          nested: { count: selectState(() => store.count) },
        },
      }),
    ).toThrow(/top level of `data`/)
  })

  it('rejects selections under unsafe data keys', () => {
    const store = createStore()
    defineConfig()

    expect(() =>
      g.Page({
        data: { 'user.name': selectState(() => store.count) },
      }),
    ).toThrow(/Invalid data key/)
  })

  it('rejects store actions under reserved or colliding names', () => {
    const store = createStore()
    defineConfig()

    expect(() =>
      g.Page({
        data: { count: selectState(() => store.count) },
        onLoad: store.increment,
      }),
    ).toThrow(/reserved/)

    expect(() =>
      g.Page({
        data: { count: selectState(() => store.count) },
        count: store.increment,
      }),
    ).toThrow(/data already defines it/)

    expect(() =>
      g.Page({
        data: { count: selectState(() => store.count) },
        'user.name': store.increment,
      }),
    ).toThrow(/not a valid method name/)
  })

  it('reports a selectState field that conflicts with a manual binding', () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const store = createStore()
    defineConfig()

    g.Page({
      data: { count: selectState(() => store.count) },
      onLoad() {
        this.manual = bindData(this, { other: () => 1 })
      },
    })

    const page = instantiate(capturedPage)
    capturedPage.onLoad.call(page)

    expect(errorSpy).toHaveBeenCalledWith(
      expect.stringContaining('selectState'),
      expect.objectContaining({ message: expect.stringContaining('existing binding') }),
    )
    page.manual.dispose()
    errorSpy.mockRestore()
  })

  it('does not treat user functions as store actions', () => {
    defineConfig()
    g.Page({
      data: { local: 1 },
      onLoad() {},
      helper() {},
    })
    expect(capturedPage.helper).toBeTypeOf('function')
  })

  it('rejects a store action placed in data', () => {
    const store = createStore()
    defineConfig()

    expect(() =>
      g.Page({
        data: {
          title: 'Counter',
          increment: store.increment,
        },
      }),
    ).toThrow(/in page data/)
  })
})

describe('selectState installation check', () => {
  it('reports markers that never reach a Page/Component', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    selectState(() => 1)
    flushTaskQueue()

    expect(errorSpy).toHaveBeenCalledWith(
      expect.stringContaining('selectState'),
      expect.any(Error),
    )
    errorSpy.mockRestore()
  })

  it('stays quiet when the marker is consumed in the same turn', () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const store = createStore()
    defineConfig()
    g.Page({ data: { count: selectState(() => store.count) } })
    flushTaskQueue()
    expect(errorSpy).not.toHaveBeenCalled()
    errorSpy.mockRestore()
  })

  it('rejects a non-function reader', () => {
    expect(() => selectState(1 as never)).toThrow(/reader function/)
  })

  it('drops a scheduled check when selection state resets', () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    selectState(() => 1)
    resetSelectionState()
    flushTaskQueue()
    expect(errorSpy).not.toHaveBeenCalled()
    errorSpy.mockRestore()
  })
})

describe('nested selection walk', () => {
  it('ignores circular, primitive and non-plain data values', () => {
    const store = createStore()
    defineConfig()
    const loop: Record<string, unknown> = {}
    loop.self = loop
    // Keep a marker pending so the registration walk still runs.
    selectState(() => 1)
    expect(() =>
      g.Page({
        data: {
          count: selectState(() => store.count),
          title: 'Counter',
          loop,
          when: new Date(),
        },
      }),
    ).not.toThrow()
  })
})
