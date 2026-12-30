import type { DetectedHold, DetectionResult, DetectRequest } from '../contracts/detection'
import { segmentHoldAt } from '../detect/segmentAt'
import type { Normalized } from '../model/coords'
import { classicalDetector } from './classicalDetector'
import type { DetectAnswer, DetectJob, DetectMessage } from './detectWorker'
import { loadImageData, runDetector } from './runDetector'

/** A worker that has not started by then is given up. WKWebView may not report that it refused to load one. */
export const START_LIMIT_MS = 4000
/** Far longer than a detection takes, so a worker that is silent this long has died. */
export const ANSWER_LIMIT_MS = 20_000

export interface DetectClient {
  /** Find the holds on a photo, given as a data URL. Aborting drops the answer. */
  detect(photo: string, request: DetectRequest, signal?: AbortSignal): Promise<DetectionResult>
  /** The hold at a point of a photo, or null if there is none. */
  segment(photo: string, point: Normalized, signal?: AbortSignal): Promise<DetectedHold | null>
}

/** The worker is unusable. The work is then done on the main thread. */
class WorkerFailure extends Error {}

interface Link {
  /** Waits for the worker to start, sends the photo if it does not have it, and resolves with the answer. */
  run(photo: string, job: DetectJob, signal?: AbortSignal): Promise<unknown>
}

/**
 * Runs detection in a worker, so the screen keeps responding. If the worker
 * cannot start, stops or fails, the same code runs on the main thread, which
 * gives the same answer but blocks the screen while it works. A worker that has
 * failed is not started again until the app is.
 */
export function createDetectClient(startWorker: () => Worker): DetectClient {
  /** Undefined before the first use, and null once the worker is given up. */
  let link: Link | null | undefined
  /** A decode in progress, shared by everyone who asks for that photo. */
  let decoding: { photo: string; pixels: Promise<ImageData> } | null = null
  /** The last photo used on the main thread. A worker keeps its own. */
  let kept: { photo: string; pixels: ImageData } | null = null

  function decode(photo: string): Promise<ImageData> {
    if (decoding?.photo === photo) return decoding.pixels
    const pixels: Promise<ImageData> = loadImageData(photo).finally(() => {
      if (decoding?.pixels === pixels) decoding = null
    })
    decoding = { photo, pixels }
    return pixels
  }

  async function decodeHere(photo: string): Promise<ImageData> {
    if (kept?.photo === photo) return kept.pixels
    const pixels = await decode(photo)
    kept = { photo, pixels }
    return pixels
  }

  function open(): Link | null {
    let worker: Worker
    try {
      worker = startWorker()
    } catch {
      return null
    }
    let lastId = 0
    let failed = false
    /** The photo the worker has. */
    let sent: string | null = null
    /** Requests without an answer. An answer to any other request is stale, and is ignored. */
    const waiting = new Map<number, { resolve: (value: unknown) => void; reject: (reason: unknown) => void }>()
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
    const startTimer = window.setTimeout(() => giveUp('The detection worker did not start.'), START_LIMIT_MS)

    worker.onerror = (e) => {
      e.preventDefault()
      giveUp('The detection worker stopped.')
    }
    worker.onmessageerror = () => giveUp('The detection worker sent an unreadable answer.')
    worker.onmessage = ({ data }: MessageEvent<DetectAnswer>) => {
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

    const post = (message: DetectMessage, transfer: Transferable[] = []) => {
      try {
        worker.postMessage(message, transfer)
      } catch (e) {
        giveUp(String(e))
        throw new WorkerFailure(String(e))
      }
    }
    const checkAlive = () => {
      if (failed) throw new WorkerFailure('The detection worker stopped.')
    }

    return {
      async run(photo, job, signal) {
        // Decoding needs an image element, so it happens here, while the worker starts.
        while (sent !== photo) {
          const pixels = await decode(photo)
          await started
          checkAlive()
          if (signal?.aborted) throw signal.reason
          // Another request for this photo can have sent it in the meantime, which empties `pixels`.
          if (sent === photo) break
          if (pixels.data.length === 0) continue
          const { width, height, data } = pixels
          post({ kind: 'photo', width, height, data }, [data.buffer as ArrayBuffer])
          sent = photo
        }
        checkAlive()
        if (signal?.aborted) throw signal.reason
        // Nothing is awaited between here and the last check of `sent`, so the worker has the right photo.
        return new Promise((resolve, reject) => {
          const id = ++lastId
          const timer = window.setTimeout(() => giveUp('The detection worker did not answer.'), ANSWER_LIMIT_MS)
          const onAbort = () => finish(() => reject(signal?.reason))
          const finish = (settle: () => void) => {
            window.clearTimeout(timer)
            signal?.removeEventListener('abort', onAbort)
            waiting.delete(id)
            settle()
          }
          signal?.addEventListener('abort', onAbort)
          waiting.set(id, { resolve: (value) => finish(() => resolve(value)), reject: (reason) => finish(() => reject(reason)) })
          try {
            post({ ...job, id })
          } catch (e) {
            finish(() => reject(e))
          }
        })
      },
    }
  }

  async function run<T>(photo: string, job: DetectJob, here: (pixels: ImageData) => T | Promise<T>, signal?: AbortSignal): Promise<T> {
    if (link === undefined) link = open()
    if (link) {
      try {
        // The worker runs the same functions as `here`, so its answer has the same type.
        return (await link.run(photo, job, signal)) as T
      } catch (e) {
        if (!(e instanceof WorkerFailure)) throw e
      }
    }
    if (signal?.aborted) throw signal.reason
    const pixels = await decodeHere(photo)
    if (signal?.aborted) throw signal.reason
    return here(pixels)
  }

  return {
    detect: (photo, request, signal) => run(photo, { kind: 'detect', request }, (pixels) => runDetector(classicalDetector, pixels, request), signal),
    segment: (photo, point, signal) => run(photo, { kind: 'segment', point }, (pixels) => segmentHoldAt(pixels, point), signal),
  }
}

/** The app's one client. Vite finds the worker by this exact form of `new Worker`. */
export const detectClient = createDetectClient(() => new Worker(new URL('./detectWorker.ts', import.meta.url), { type: 'module' }))
