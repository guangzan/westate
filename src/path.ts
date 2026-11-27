const FORBIDDEN_KEYS = new Set(['__proto__', 'prototype', 'constructor'])

/**
 * Parses a dotted/bracket path such as `user.name` or `todos[0].title`.
 */
export function parsePath(path: string): Array<string | number> {
  if (typeof path !== 'string') {
    throw new TypeError(`Path must be a string, received ${typeof path}`)
  }
  if (path === '') return []

  const normalised = path.replace(/\[(\d+)\]/g, '.$1')
  const parts = normalised.split('.')
  const result: Array<string | number> = []

  for (const part of parts) {
    if (part === '') continue
    if (FORBIDDEN_KEYS.has(part)) {
      throw new TypeError(`Unsafe path segment "${part}" in "${path}"`)
    }
    // Only convert canonical numeric segments. Keys such as "007" keep their
    // exact string form instead of silently becoming 7.
    result.push(
      /^\d+$/.test(part) && !/^0\d/.test(part) ? Number(part) : part,
    )
  }

  return result
}

/** Reads a value from `source` following a dotted path. Reactive reads are tracked. */
export function getByPath(source: unknown, path: string): unknown {
  const segments = parsePath(path)
  let current: unknown = source
  for (const segment of segments) {
    if (current === null || current === undefined) return undefined
    current = (current as Record<string | number, unknown>)[segment]
  }
  return current
}

/**
 * Writes a value into `target` following a dotted path, creating plain objects
 * for missing intermediate segments. Reactive writes are tracked.
 *
 * When `create` is false, a missing or non-object intermediate segment makes
 * the write a no-op and returns `false` instead of materialising or throwing.
 */
export function setByPath(
  target: unknown,
  path: string,
  value: unknown,
  options: { create?: boolean } = {},
): boolean {
  const segments = parsePath(path)
  if (segments.length === 0) {
    throw new TypeError('Cannot set an empty path')
  }

  const create = options.create !== false
  let current = target as Record<string | number, unknown>
  for (let i = 0; i < segments.length - 1; i++) {
    const segment = segments[i]!
    const nextSegment = segments[i + 1]!
    let next = current[segment]
    if (next === null || next === undefined) {
      if (!create) return false
      next = typeof nextSegment === 'number' ? [] : {}
      current[segment] = next
    } else if (typeof next !== 'object') {
      if (!create) return false
      throw new TypeError(
        `Cannot set "${path}": segment "${String(segment)}" is not an object`,
      )
    }
    current = next as Record<string | number, unknown>
  }

  current[segments[segments.length - 1]!] = value
  return true
}
