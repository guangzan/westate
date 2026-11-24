import { reportError } from './env'
import { getShared } from './shared'

type Task = () => void

function run(): void {
  const shared = getShared()
  shared.taskScheduled = false
  const tasks = shared.taskQueue.splice(0, shared.taskQueue.length)
  for (const task of tasks) {
    try {
      task()
    } catch (error) {
      reportError(error, 'scheduler')
    }
  }
}

/**
 * Queues a callback on the microtask queue. Falls back to `setTimeout` on
 * runtimes without Promise (which WeChat never ships, but tests might stub).
 */
export function queueTask(task: Task): void {
  const shared = getShared()
  shared.taskQueue.push(task)
  if (shared.taskScheduled) return
  shared.taskScheduled = true
  if (typeof Promise !== 'undefined') {
    Promise.resolve().then(run)
  } else {
    setTimeout(run, 0)
  }
}

/** Synchronously drains all queued callbacks. Intended for tests and sync mode. */
export function flushTaskQueue(): void {
  const shared = getShared()
  if (!shared.taskScheduled && shared.taskQueue.length === 0) return
  shared.taskScheduled = false
  run()
}
