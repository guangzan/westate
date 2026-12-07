import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { getBinding } from '../src/binding'
import { defineConfig, uninstall } from '../src/config'
import { isDevMode, setDevMode } from '../src/env'
import { flushTaskQueue } from '../src/scheduler'
import { resetSelectionState, selectState } from '../src/selection'
import { computed, signal } from '../src/signals'
import { defineStore } from '../src/store'
import { instantiate } from './helpers'

const g = globalThis as any

let capturedPage: any
let capturedComponent: any
let originalPage: any
let originalComponent: any

function createStore() {
  return defineStore(() => {
    const count = signal(0)
    const user = signal({ name: 'Ada' })
    const double = computed(() => count.value * 2)
    function increment() {
      count.value = count.value + 1
    }
    return { count, user, double, increment }
  })
}

beforeEach(() => {
  originalPage = g.Page
  originalComponent = g.Component
  capturedPage = undefined
  capturedComponent = undefined
  g.Page = (options: unknown) => {
    capturedPage = options
  }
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

describe('defineConfig', () => {
  it('patches both constructors by default', () => {
    defineConfig()
    expect(g.Page).not.toBe(originalPage)
    expect(g.Component).not.toBe(originalComponent)
  })

  it('binds explicitly selected state and actions, with no store field', () => {
    const store = createStore()
    defineConfig()

    g.Page({
      data: {
        title: 'Counter',
        count: selectState(() => store.count),
        double: selectState(() => store.double),
      },
      increment: store.increment,
      onLoad() {
        this.increment()
      },
    })

    const options = capturedPage
    expect(options.data).toEqual({
      title: 'Counter',
      count: 0,
      double: 0,
    })
    expect(options.store).toBeUndefined()
    expect(options.$store).toBeUndefined()

    const page = instantiate(options)
    options.onLoad.call(page)

    expect(page.$store).toBeUndefined()
    expect(store.count).toBe(1)
    flushTaskQueue()
    expect(page.data.count).toBe(1)
    expect(page.data.double).toBe(2)

    options.onUnload.call(page)
    expect(getBinding(page)).toBeUndefined()
  })

  it('connects components that declare selections and methods', () => {
    const store = createStore()
    defineConfig()

    g.Component({
      properties: {},
      data: {
        local: true,
        user: selectState(() => store.user),
      },
      methods: {
        increment: store.increment,
      },
    })

    const options = capturedComponent
    expect(options.data).toEqual({ local: true, user: { name: 'Ada' } })
    expect(typeof options.methods.increment).toBe('function')

    const component = instantiate(options)
    options.lifetimes.attached.call(component)
    component.increment()
    flushTaskQueue()
    expect(component.data.user.name).toBe('Ada')
    expect(component.$store).toBeUndefined()

    options.lifetimes.detached.call(component)
    expect(getBinding(component)).toBeUndefined()
  })

  it('passes options without selections through as the same object', () => {
    defineConfig()
    const raw = { data: { local: 1 } }
    g.Page(raw)
    expect(capturedPage).toBe(raw)
  })

  it('forwards unknown fields untouched', () => {
    const store = createStore()
    defineConfig()

    g.Page({
      unknownOption: ['count'],
      data: { count: selectState(() => store.count) },
    })

    expect(capturedPage.unknownOption).toEqual(['count'])
    expect(capturedPage.data).toEqual({ count: 0 })
  })

  it('is idempotent and restores constructors through the internal helper', () => {
    const beforePage = g.Page
    const beforeComponent = g.Component

    defineConfig()
    const wrappedPage = g.Page
    const wrappedComponent = g.Component
    expect(wrappedPage).not.toBe(beforePage)
    expect(wrappedComponent).not.toBe(beforeComponent)

    defineConfig()
    expect(g.Page).toBe(wrappedPage)
    expect(g.Component).toBe(wrappedComponent)

    uninstall()
    expect(g.Page).toBe(beforePage)
    expect(g.Component).toBe(beforeComponent)
  })

  it('can patch pages only', () => {
    const beforeComponent = g.Component
    defineConfig({ patchComponent: false })
    expect(g.Page).not.toBe(originalPage)
    expect(g.Component).toBe(beforeComponent)
  })

  it('can patch components only', () => {
    const beforePage = g.Page
    defineConfig({ patchPage: false })
    expect(g.Page).toBe(beforePage)
    expect(g.Component).not.toBe(originalComponent)
  })

  it('does not undo an existing patch when a later call disables it', () => {
    defineConfig()
    const wrappedPage = g.Page
    const wrappedComponent = g.Component

    defineConfig({ patchPage: false, patchComponent: false })
    expect(g.Page).toBe(wrappedPage)
    expect(g.Component).toBe(wrappedComponent)
  })

  it('throws when an enabled constructor is missing', () => {
    g.Page = undefined
    expect(() => defineConfig()).toThrow(/global Page constructor/)
    expect(g.Page).toBeUndefined()
  })

  it('does not partially patch when a later target is missing', () => {
    const beforePage = g.Page
    g.Component = undefined
    expect(() => defineConfig()).toThrow(/global Component constructor/)
    expect(g.Page).toBe(beforePage)
  })

  it('only applies devMode when both patches are disabled', () => {
    g.Page = undefined
    g.Component = undefined
    defineConfig({ patchPage: false, patchComponent: false, devMode: true })

    expect(isDevMode()).toBe(true)
    expect(g.Page).toBeUndefined()
    expect(g.Component).toBeUndefined()
  })

  it('applies devMode on every call and resets omitted fields', () => {
    defineConfig({ devMode: true })
    expect(isDevMode()).toBe(true)

    defineConfig()
    expect(isDevMode()).toBe(false)
  })

  it('keeps the last devMode when options are repeated', () => {
    defineConfig({ devMode: true })
    defineConfig({ devMode: false })
    expect(isDevMode()).toBe(false)

    defineConfig({ devMode: true })
    expect(isDevMode()).toBe(true)
  })

  it('validates options before changing global state', () => {
    setDevMode(false)
    g.Page = undefined
    expect(() => defineConfig({ devMode: true })).toThrow(
      /global Page constructor/,
    )
    expect(isDevMode()).toBe(false)
  })

  it('rejects unknown options, non-objects and non-boolean values', () => {
    expect(() => defineConfig(null as never)).toThrow(/options object/)
    expect(() => defineConfig([] as never)).toThrow(/options object/)
    expect(() => defineConfig({ page: true } as never)).toThrow(
      /Unknown defineConfig\(\) option "page"/,
    )
    expect(() => defineConfig({ devMode: 'yes' } as never)).toThrow(
      /must be a boolean/,
    )
  })

  it('passes non-object options through unchanged', () => {
    defineConfig()
    g.Page(null)
    expect(capturedPage).toBeNull()
    g.Component([])
    expect(capturedComponent).toEqual([])
  })

  it('reports a marker that never reached a patched constructor', () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    defineConfig({ patchComponent: false })
    selectState(() => 1)
    flushTaskQueue()

    expect(errorSpy).toHaveBeenCalledWith(
      expect.stringContaining('selectState'),
      expect.any(Error),
    )
    errorSpy.mockRestore()
  })
})
