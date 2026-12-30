import { createDetectHandler, type DetectAnswer, type DetectMessage } from '../integration/detectWorker'

// Taken now, because a test may replace the global one.
const clone = globalThis.structuredClone

/**
 * jsdom has no workers. This runs the real detection worker code in the same
 * thread, and copies and transfers messages as a browser does.
 */
export class InProcessWorker {
  static started: InProcessWorker[] = []

  onmessage: ((e: { data: DetectAnswer }) => void) | null = null
  onerror: ((e: { preventDefault: () => void }) => void) | null = null
  onmessageerror: (() => void) | null = null
  /** What it was sent, without the pixels. */
  readonly received: DetectMessage['kind'][] = []
  terminated = false
  private readonly handle = createDetectHandler((answer) => this.answer(clone(answer)))

  constructor() {
    InProcessWorker.started.push(this)
    this.answer({ kind: 'ready' })
  }

  postMessage(message: DetectMessage, transfer: Transferable[] = []) {
    const copy = clone(message, { transfer })
    this.received.push(copy.kind)
    setTimeout(() => {
      if (!this.terminated) void this.handle(copy)
    }, 0)
  }

  terminate() {
    this.terminated = true
  }

  /** As when the worker's script cannot be loaded, or it runs out of memory. */
  crash() {
    this.onerror?.({ preventDefault: () => {} })
  }

  private answer(data: DetectAnswer) {
    setTimeout(() => {
      if (!this.terminated) this.onmessage?.({ data })
    }, 0)
  }
}
