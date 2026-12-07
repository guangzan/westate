import { describe, expect, it } from 'vitest'
import { getHost, getShared, resetHostCache } from '../src/shared'

const host = globalThis as any

type HostKey = 'globalThis' | 'global' | 'self' | 'window' | 'Function'

function withHosts(
  values: Partial<Record<HostKey, unknown>>,
  run: () => void,
): void {
  const saved: Partial<Record<HostKey, unknown>> = {}
  const keys = Object.keys(values) as HostKey[]
  for (const key of keys) {
    saved[key] = host[key]
    host[key] = values[key]
  }
  resetHostCache()
  try {
    run()
  } finally {
    for (const key of keys) host[key] = saved[key]
    resetHostCache()
  }
}

describe('host resolution', () => {
  function resolve(
    values: Partial<Record<HostKey, unknown>>,
  ): Record<PropertyKey, unknown> {
    let resolved: Record<PropertyKey, unknown> | undefined
    withHosts(values, () => {
      resolved = getHost()
    })
    return resolved!
  }

  it('falls back to global, self and window', () => {
    expect(resolve({ globalThis: undefined })).toBe(host)

    const fakeSelf = { name: 'self' }
    expect(
      resolve({ globalThis: undefined, global: undefined, self: fakeSelf }),
    ).toBe(fakeSelf)

    const fakeWindow = { name: 'window' }
    expect(
      resolve({
        globalThis: undefined,
        global: undefined,
        self: undefined,
        window: fakeWindow,
      }),
    ).toBe(fakeWindow)
  })

  it('falls back to Function when no global name exists', () => {
    expect(
      resolve({
        globalThis: undefined,
        global: undefined,
        self: undefined,
        window: undefined,
      }),
    ).toBe(host)
  })

  it('handles a non-object or throwing Function fallback', () => {
    expect(
      resolve({
        globalThis: undefined,
        global: undefined,
        self: undefined,
        window: undefined,
        Function: () => null,
      }),
    ).toEqual({})

    expect(
      resolve({
        globalThis: undefined,
        global: undefined,
        self: undefined,
        window: undefined,
        Function: () => () => null,
      }),
    ).toEqual({})

    const functionHost = function functionHost() {}
    expect(
      resolve({
        globalThis: undefined,
        global: undefined,
        self: undefined,
        window: undefined,
        Function: () => () => functionHost,
      }),
    ).toBe(functionHost)

    expect(
      resolve({
        globalThis: undefined,
        global: undefined,
        self: undefined,
        window: undefined,
        Function: () => {
          throw new Error('blocked')
        },
      }),
    ).toEqual({})
  })

  it('keeps working when the host rejects the shared key', () => {
    const key = Symbol.for('xinhao.shared.v1')
    const descriptor = Object.getOwnPropertyDescriptor(host, key)
    Object.defineProperty(host, key, {
      configurable: true,
      writable: false,
      value: undefined,
    })

    try {
      const shared = getShared()
      expect(shared.proxyNode).toBeInstanceOf(WeakMap)
    } finally {
      if (descriptor !== undefined) {
        Object.defineProperty(host, key, descriptor)
      } else {
        delete host[key]
      }
    }
  })
})
