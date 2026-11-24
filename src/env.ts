import { getShared } from './shared'

const PREFIX = '[westate]'

/** Whether development-only warnings are enabled. Default `false`. */
export function isDevMode(): boolean {
  return getShared().devMode
}

/** @internal Sets the development warning flag. */
export function setDevMode(enabled: boolean): void {
  getShared().devMode = enabled
}

/** @internal Restores the default (disabled) flag. Exposed for tests. */
export function resetDevMode(): void {
  getShared().devMode = false
}

export function warn(message: string, ...args: unknown[]): void {
  if (!isDevMode()) return
  // eslint-disable-next-line no-console
  console.warn(`${PREFIX} ${message}`, ...args)
}

export function reportError(error: unknown, context?: string): void {
  // eslint-disable-next-line no-console
  console.error(`${PREFIX} ${context ? `${context}: ` : ''}`, error)
}
