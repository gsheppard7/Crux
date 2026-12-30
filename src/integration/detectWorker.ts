import type { DetectedHold, DetectionResult, DetectRequest } from '../contracts/detection'
import { segmentHoldAt } from '../detect/segmentAt'
import type { Normalized } from '../model/coords'
import { classicalDetector } from './classicalDetector'
import { runDetector } from './runDetector'

/*
 * Runs detection and tap segmentation off the main thread. Only detectClient.ts
 * talks to it, and does the same work itself if this cannot run.
 */

/** Work on the photo sent last. */
export type DetectJob = { kind: 'detect'; request: DetectRequest } | { kind: 'segment'; point: Normalized }

/** The photo stays here until the next one, so a tap sends no pixels. */
export type DetectMessage = { kind: 'photo'; width: number; height: number; data: Uint8ClampedArray } | (DetectJob & { id: number })

export type DetectAnswer =
  /** The first message, which shows that the worker started. */
  | { kind: 'ready' }
  | { kind: 'done'; id: number; value: DetectionResult | DetectedHold | null }
  | { kind: 'failed'; id: number; message: string }

/** Handles the messages of one client. Separate from the worker itself, so tests can run it. */
export function createDetectHandler(post: (answer: DetectAnswer) => void): (message: DetectMessage) => Promise<void> {
  let photo: ImageData | null = null
  return async (message) => {
    if (message.kind === 'photo') {
      const { width, height, data } = message
      photo = { width, height, data, colorSpace: 'srgb' } as ImageData
      return
    }
    const { id } = message
    try {
      if (!photo) throw new Error('No photo to look at.')
      const value = message.kind === 'detect' ? await runDetector(classicalDetector, photo, message.request) : segmentHoldAt(photo, message.point)
      post({ kind: 'done', id, value })
    } catch (e) {
      post({ kind: 'failed', id, message: e instanceof Error ? e.message : String(e) })
    }
  }
}

// Only a worker has no document. Tests import this file on the main thread.
if (typeof document === 'undefined') {
  // The app's TypeScript settings have no worker types.
  const scope = self as unknown as { onmessage: ((e: MessageEvent<DetectMessage>) => void) | null; postMessage: (answer: DetectAnswer) => void }
  const handle = createDetectHandler((answer) => scope.postMessage(answer))
  scope.onmessage = (e) => void handle(e.data)
  scope.postMessage({ kind: 'ready' })
}
