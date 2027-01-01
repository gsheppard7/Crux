import type { ClimberProfile } from '../climber/profile'
import type { Route } from '../model/schema'
import type { PlanAnswer, PlanMessage } from './planner.worker'
import { planBeta, type PlanBetaOptions } from './search'
import type { PlanResult } from './types'

/** A worker that has not started by then is given up. WKWebView may not report that it refused to load one. */
export const START_LIMIT_MS = 4000
/** Far longer than the default 8 s planner budget, so a worker that is silent this long has died. */
export const ANSWER_LIMIT_MS = 20_000

export interface PlanClient {
  /** Plan beta for a route and climber profile. Aborting drops the answer. */
  plan(route: Route, profile: ClimberProfile, options?: PlanBetaOptions, signal?: AbortSignal): Promise<PlanResult>
}

/** Drop the photo bytes and saved session before sending a route to the worker. */
export function stripRouteForWorker(route: Route): Route {
  return { ...route, image: { ...route.image, dataUrl: null }, session: null }
}

/** The worker is unusable. The work is then done on the main thread. */
class WorkerFailure extends Error {}

function abortError(message: string): Error {
  if (typeof DOMException === 'function') return new DOMException(message, 'AbortError')
  const err = new Error(message)
  err.name = 'AbortError'
  return err
}

interface Link {
  /** True while a request is waiting to start or running in the worker. */
  hasPending(): boolean
  /** Drops any pending request. Terminates the worker if a search is already running in it. */
  cancel(): void
  /** Waits for the worker to start, sends the request, and resolves with the answer. */
  run(route: Route, profile: ClimberProfile, options?: PlanBetaOptions, signal?: AbortSignal): Promise<PlanResult>
}

function answerLimitMs(options?: PlanBetaOptions): number {
  const budget = options?.timeBudgetMs
  return budget !== undefined && budget > 0 ? Math.max(ANSWER_LIMIT_MS, budget + 12_000) : ANSWER_LIMIT_MS
}

function waitForStart(
  started: Promise<void>,
  signal: AbortSignal | undefined,
  registerCancel: (cancel: (reason: Error) => void) => () => void,
): Promise<void> {
  if (signal?.aborted) return Promise.reject(signal.reason)
  return new Promise<void>((resolve, reject) => {
    const cleanup = () => {
      signal?.removeEventListener('abort', onAbort)
      unregister()
    }
    const onAbort = () => {
      cleanup()
      reject(signal?.reason)
    }
    const unregister = registerCancel((reason) => {
      cleanup()
      reject(reason)
    })
    signal?.addEventListener('abort', onAbort, { once: true })
    started.then(
      () => {
        cleanup()
        resolve()
      },
      (reason) => {
        cleanup()
        reject(reason)
      },
    )
  })
}

/**
 * Runs beta planning in a module worker, so the screen keeps responding.
 * Cancelling or superseding an active search terminates the worker so obsolete
 * synchronous searches do not queue ahead of newer requests. If the worker
 * cannot start, stops or fails, the same code runs on the main thread, which
 * gives the same answer but blocks the screen while it works. A worker that
 * has failed is not started again until the app is.
 */
export function createPlanClient(startWorker: () => Worker): PlanClient {
  /** Undefined before the first use (or after a reset), and null once the worker is given up. */
  let link: Link | null | undefined

  function open(): Link | null {
    let worker: Worker
    try {
      worker = startWorker()
    } catch {
      return null
    }
    let lastId = 0
    let failed = false
    let closed = false
    /** Requests waiting for the worker to send `ready`. Nothing has been posted for these yet. */
    const starting = new Set<(reason: Error) => void>()
    /** Requests without an answer. An answer to any other request is stale, and is ignored. */
    const waiting = new Map<number, { resolve: (value: PlanResult) => void; reject: (reason: unknown) => void }>()
    let onStarted = () => {}
    let onNotStarted = (_reason: WorkerFailure) => {}
    const started = new Promise<void>((resolve, reject) => {
      onStarted = resolve
      onNotStarted = reject
    })
    // Every request waits for it and handles the failure. This is for when there is no request.
    started.catch(() => {})

    const self: Link = {
      hasPending: () => starting.size > 0 || waiting.size > 0,
      cancel: () => {
        const reason = abortError('Superseded by a newer request.')
        if (waiting.size > 0) {
          reset(reason)
          return
        }
        for (const rejectStart of [...starting]) rejectStart(reason)
      },
      async run(route, profile, options, signal) {
        await waitForStart(started, signal, (cancelStart) => {
          starting.add(cancelStart)
          return () => starting.delete(cancelStart)
        })
        checkAlive()
        if (signal?.aborted) throw signal.reason
        return new Promise<PlanResult>((resolve, reject) => {
          const id = ++lastId
          const timer = window.setTimeout(() => giveUp('The planner worker did not answer.'), answerLimitMs(options))
          const finish = (settle: () => void) => {
            window.clearTimeout(timer)
            signal?.removeEventListener('abort', onAbort)
            waiting.delete(id)
            settle()
          }
          const onAbort = () => {
            finish(() => reject(signal?.reason))
            reset(abortError('Planning cancelled.'))
          }
          signal?.addEventListener('abort', onAbort, { once: true })
          waiting.set(id, {
            resolve: (value) => finish(() => resolve(value)),
            reject: (reason) => finish(() => reject(reason)),
          })
          try {
            post({ id, route, profile, options })
          } catch (e) {
            finish(() => reject(e))
          }
        })
      },
    }

    const reset = (reason: Error) => {
      if (failed || closed) return
      closed = true
      if (link === self) link = undefined
      window.clearTimeout(startTimer)
      worker.onmessage = null
      worker.onerror = null
      worker.onmessageerror = null
      worker.terminate()
      for (const rejectStart of [...starting]) rejectStart(reason)
      for (const { reject } of [...waiting.values()]) reject(reason)
    }

    const giveUp = (reason: string) => {
      if (failed || closed) return
      failed = true
      link = null
      window.clearTimeout(startTimer)
      worker.terminate()
      const err = new WorkerFailure(reason)
      onNotStarted(err)
      for (const { reject } of [...waiting.values()]) reject(err)
    }
    const startTimer = window.setTimeout(() => giveUp('The planner worker did not start.'), START_LIMIT_MS)

    worker.onerror = (e) => {
      e.preventDefault()
      if (failed || closed) return
      giveUp('The planner worker stopped.')
    }
    worker.onmessageerror = () => {
      if (failed || closed) return
      giveUp('The planner worker sent an unreadable answer.')
    }
    worker.onmessage = ({ data }: MessageEvent<PlanAnswer>) => {
      if (failed || closed) return
      if (data.kind === 'ready') {
        window.clearTimeout(startTimer)
        onStarted()
        return
      }
      const request = waiting.get(data.id)
      if (data.kind === 'done') request?.resolve(data.value)
      // Tried again on the main thread, which reports the error if it is not the worker's fault.
      else request?.reject(new WorkerFailure(data.message))
    }

    const post = (message: PlanMessage) => {
      try {
        worker.postMessage(message)
      } catch (e) {
        giveUp(String(e))
        throw new WorkerFailure(String(e))
      }
    }
    const checkAlive = () => {
      if (failed) throw new WorkerFailure('The planner worker stopped.')
      if (closed) throw abortError('Superseded by a newer request.')
    }

    return self
  }

  return {
    async plan(route, profile, options, signal) {
      if (signal?.aborted) throw signal.reason
      const stripped = stripRouteForWorker(route)
      if (link?.hasPending()) link.cancel()
      if (link === undefined) link = open()
      if (link) {
        try {
          return await link.run(stripped, profile, options, signal)
        } catch (e) {
          if (!(e instanceof WorkerFailure)) throw e
        }
      }
      if (signal?.aborted) throw signal.reason
      return planBeta(stripped, profile, options)
    },
  }
}

/** The app's one client. Vite finds the worker by this exact form of `new Worker`. */
export const planClient = createPlanClient(() => {
  if (typeof Worker === 'undefined') throw new Error('Web Workers are not available.')
  return new Worker(new URL('./planner.worker.ts', import.meta.url), { type: 'module' })
})
