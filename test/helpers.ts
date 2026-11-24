import { setByPath } from '../src/path'

export interface FakeInstance {
  data: Record<string, any>
  calls: Array<Record<string, any>>
  setData(payload: Record<string, any>, callback?: () => void): void
  [key: string]: any
}

function clone<T>(value: T): T {
  if (value === null || typeof value !== 'object') return value
  if (Array.isArray(value)) return value.map(clone) as T
  if (value instanceof Date) return new Date(value.getTime()) as T
  const output: Record<string, unknown> = {}
  for (const key of Object.keys(value as object)) {
    output[key] = clone((value as Record<string, unknown>)[key])
  }
  return output as T
}

export function createInstance(
  initial: Record<string, any> = {},
): FakeInstance {
  const instance: FakeInstance = {
    data: clone(initial),
    calls: [],
    setData(payload, callback) {
      this.calls.push(clone(payload))
      for (const key of Object.keys(payload)) {
        setByPath(this.data, key, clone(payload[key]))
      }
      callback?.()
    },
  }
  return instance
}

/** Instantiates a Page/Component options object as a live instance. */
export function instantiate(options: Record<string, any>): FakeInstance {
  const instance = createInstance(options.data ?? {})
  for (const key of Object.keys(options)) {
    if (key === 'data' || key === 'methods' || key === 'lifetimes') continue
    const value = options[key]
    if (typeof value === 'function') instance[key] = value
  }
  if (options.methods) {
    for (const key of Object.keys(options.methods)) {
      instance[key] = options.methods[key]
    }
  }
  return instance
}
