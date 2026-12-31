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

interface Link {
  /** Waits for the worker to start, sends the request, and resolves with the answer. */
  run(route: Route, profile: ClimberProfile, options?: PlanBetaOptions, signal?: AbortSignal): Promise<PlanResult>
}

function answerLimitMs(options?: PlanBetaOptions): number {
  const budget = options?.timeBudgetMs
  return budget !== undefined && budget > 0 ? Math.max(ANSWER_LIMIT_MS, budget + 12_000) : ANSWER_LIMIT_MS
}

function waitForStart(started: Promise<void>, signal?: AbortSignal): Promise<void> {
  if (!signal) return started
  if (signal.aborted) return Promise.reject(signal.reason)
  return new Promise<void>((resolve, reject) => {
    const onAbort = () => reject(signal.reason)
    signal.addEventListener('abort', onAbort, { once: true })
    started.then(
      () => {
        signal.removeEventListener('abort', onAbort)
        resolve()
      },
      (reason) => {
        signal.removeEventListener('abort', onAbort)
        reject(reason)
      },
    )
  })
}

/**
 * Runs beta planning in a module worker, so the screen keeps responding. If the
 * worker cannot start, stops or fails, the same code runs on the main thread,
 * which gives the same answer but blocks the screen while it works. A worker
 * that has failed is not started again until the app is.
 */
export function createPlanClient(startWorker: () => Worker): PlanClient {
  /** Undefined before the first use, and null once the worker is given up. */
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

    const giveUp = (reason: string) => {
      if (failed) return
      failed = true
      link = null
      window.clearTimeout(startTimer)
      worker.terminate()
      onNotStarted(new WorkerFailure(reason))
      for (const { reject } of [...waiting.values()]) reject(new WorkerFailure(reason))
    }
    const startTimer = window.setTimeout(() => giveUp('The planner worker did not start.'), START_LIMIT_MS)

    worker.onerror = (e) => {
      e.preventDefault()
      giveUp('The planner worker stopped.')
    }
    worker.onmessageerror = () => giveUp('The planner worker sent an unreadable answer.')
    worker.onmessage = ({ data }: MessageEvent<PlanAnswer>) => {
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
    }

    return {
      async run(route, profile, options, signal) {
        await waitForStart(started, signal)
        checkAlive()
        if (signal?.aborted) throw signal.reason
        return new Promise<PlanResult>((resolve, reject) => {
          const id = ++lastId
          const timer = window.setTimeout(() => giveUp('The planner worker did not answer.'), answerLimitMs(options))
          const onAbort = () => finish(() => reject(signal?.reason))
          const finish = (settle: () => void) => {
            window.clearTimeout(timer)
            signal?.removeEventListener('abort', onAbort)
            waiting.delete(id)
            settle()
          }
          signal?.addEventListener('abort', onAbort)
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
  }

  return {
    async plan(route, profile, options, signal) {
      if (signal?.aborted) throw signal.reason
      const stripped = stripRouteForWorker(route)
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
