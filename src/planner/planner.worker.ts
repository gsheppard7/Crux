import type { ClimberProfile } from '../climber/profile'
import type { Route } from '../model/schema'
import { planBeta, type PlanBetaOptions } from './search'
import type { PlanResult } from './types'

/*
 * Runs beta planning off the main thread. Only planClient.ts talks to it,
 * and falls back to calling planBeta directly if this cannot run.
 */

/** One planning request. `route` should have `image.dataUrl` stripped before posting. */
export interface PlanMessage {
  id: number
  route: Route
  profile: ClimberProfile
  options?: PlanBetaOptions
}

export type PlanAnswer =
  /** The first message, which shows that the worker started. */
  | { kind: 'ready' }
  | { kind: 'done'; id: number; value: PlanResult }
  | { kind: 'failed'; id: number; message: string }

/** Handles the messages of one client. Separate from the worker itself, so tests can run it. */
export function createPlanHandler(post: (answer: PlanAnswer) => void): (message: PlanMessage) => void {
  return (message) => {
    const { id, route, profile, options } = message
    try {
      const value = planBeta(route, profile, options)
      post({ kind: 'done', id, value })
    } catch (e) {
      post({ kind: 'failed', id, message: e instanceof Error ? e.message : String(e) })
    }
  }
}

// Only a worker has no document. Tests import this file on the main thread.
if (typeof document === 'undefined') {
  // The app's TypeScript settings have no worker types.
  const scope = self as unknown as { onmessage: ((e: MessageEvent<PlanMessage>) => void) | null; postMessage: (answer: PlanAnswer) => void }
  const handle = createPlanHandler((answer) => scope.postMessage(answer))
  scope.onmessage = (e) => handle(e.data)
  scope.postMessage({ kind: 'ready' })
}
