import {
  computed as alienComputed,
  effect as alienEffect,
  endBatch as alienEndBatch,
  setActiveSub as alienSetActiveSub,
  signal as alienSignal,
  startBatch as alienStartBatch,
} from 'alien-signals'
import type { ReactiveCore } from './core'

/**
 * alien-signals adapter.
 *
 * This is the only module allowed to import the backend. All other modules
 * consume `ReactiveCore` (see `src/core.ts`), which keeps the reactive
 * dependency behind a single, replaceable seam.
 */
export const alienCore: ReactiveCore = {
  signal: alienSignal as unknown as ReactiveCore['signal'],
  computed: alienComputed as unknown as ReactiveCore['computed'],
  effect: alienEffect as unknown as ReactiveCore['effect'],
  startBatch: alienStartBatch,
  endBatch: alienEndBatch,
  setActiveSub: alienSetActiveSub as unknown as ReactiveCore['setActiveSub'],
}