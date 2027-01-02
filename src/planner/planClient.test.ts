import { afterEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_CLIMBER } from '../climber/profile'
import { sampleRoutes } from '../samples/sampleRoutes'
import { ANSWER_LIMIT_MS, createPlanClient, START_LIMIT_MS, stripRouteForWorker } from './planClient'
import { createPlanHandler, type PlanAnswer, type PlanMessage } from './planner.worker'
import { planBeta, type PlanBetaOptions } from './search'
import type { PlanResult } from './types'

const clone = globalThis.structuredClone

/** Runs the real planner worker handler in the same thread, cloning messages like a browser. */
class InProcessPlanWorker {
  onmessage: ((e: { data: PlanAnswer }) => void) | null = null
  onerror: ((e: { preventDefault: () => void }) => void) | null = null
  onmessageerror: (() => void) | null = null
  readonly messages: PlanMessage[] = []
  terminated = false
  private readonly handle = createPlanHandler((answer) => this.answer(clone(answer)))

  constructor() {
    this.answer({ kind: 'ready' })
  }

  postMessage(message: PlanMessage) {
    const copy = clone(message)
    this.messages.push(copy)
    setTimeout(() => {
      if (!this.terminated) this.handle(copy)
    }, 0)
  }

  terminate() {
    this.terminated = true
  }

  crash() {
    this.onerror?.({ preventDefault: () => {} })
  }

  protected answer(data: PlanAnswer) {
    setTimeout(() => {
      if (!this.terminated) this.onmessage?.({ data })
    }, 0)
  }
}

/** A worker that records messages and only replies when the test tells it to. */
class ManualPlanWorker extends InProcessPlanWorker {
  override postMessage(message: PlanMessage) {
    this.messages.push(clone(message))
  }
  reply(data: PlanAnswer) {
    this.onmessage?.({ data })
  }
}

const make = <W extends InProcessPlanWorker>(Kind: new () => W) => {
  const workers: W[] = []
  const start = vi.fn(() => {
    const worker = new Kind()
    workers.push(worker)
    return worker as unknown as Worker
  })
  return { client: createPlanClient(start), start, workers }
}

/** Wall-clock ms differs between runs; compare everything else identically. */
const withoutMs = (res: PlanResult) => ({ ...res, stats: { ...res.stats, ms: 0 } })

const FAST_OPTIONS: PlanBetaOptions = { beamWidth: 40, maxBetas: 1, timeBudgetMs: 4000 }

afterEach(() => {
  vi.useRealTimers()
})

describe('planClient in the worker', () => {
  it('starts lazily, strips photo data and session, and reuses the worker', async () => {
    const { client, start, workers } = make(InProcessPlanWorker)
    const sample = sampleRoutes[0].load()
    const withPhoto = { ...sample, image: { ...sample.image, dataUrl: 'data:image/png;base64,AAAA' } }
    expect(start).not.toHaveBeenCalled()

    const first = await client.plan(withPhoto, DEFAULT_CLIMBER, FAST_OPTIONS)
    const second = await client.plan(withPhoto, DEFAULT_CLIMBER, FAST_OPTIONS)

    expect(start).toHaveBeenCalledTimes(1)
    expect(workers[0].messages).toHaveLength(2)
    expect(workers[0].messages[0].route.image.dataUrl).toBeNull()
    expect(workers[0].messages[0].route.session).toBeNull()
    expect(withoutMs(first)).toEqual(withoutMs(second))
  })

  it('matches direct planBeta output on both sample routes', async () => {
    const { client } = make(InProcessPlanWorker)
    for (const sample of sampleRoutes) {
      const route = sample.load()
      const direct = planBeta(stripRouteForWorker(route), DEFAULT_CLIMBER, FAST_OPTIONS)
      const fromWorker = await client.plan(route, DEFAULT_CLIMBER, FAST_OPTIONS)
      expect(withoutMs(fromWorker)).toEqual(withoutMs(direct))
    }
  })

  it('terminates the worker on abort and starts a fresh one for the next request', async () => {
    const { client, start, workers } = make(ManualPlanWorker)
    const route = sampleRoutes[0].load()
    const cancel = new AbortController()
    const dropped = client.plan(route, DEFAULT_CLIMBER, FAST_OPTIONS, cancel.signal)
    const refused = expect(dropped).rejects.toMatchObject({ name: 'AbortError' })
    await vi.waitFor(() => expect(workers[0].messages).toHaveLength(1))
    cancel.abort()
    await refused
    expect(workers[0].terminated).toBe(true)

    const next = client.plan(route, DEFAULT_CLIMBER, FAST_OPTIONS)
    await vi.waitFor(() => expect(workers).toHaveLength(2))
    await vi.waitFor(() => expect(workers[1].messages).toHaveLength(1))
    const sentinel: PlanResult = { ok: false, reason: 'from-worker-2', diagnostics: [], warnings: [], partial: null, stats: { expanded: 7, ms: 0 } }
    workers[0].reply({ kind: 'done', id: workers[0].messages[0].id, value: { ok: false, reason: 'stale', diagnostics: [], warnings: [], partial: null, stats: { expanded: 0, ms: 0 } } })
    workers[1].reply({ kind: 'done', id: workers[1].messages[0].id, value: sentinel })
    expect(await next).toEqual(sentinel)
    expect(start).toHaveBeenCalledTimes(2)
    expect(workers[1].terminated).toBe(false)
  })

  it('repeated cancel then plan never queues obsolete searches, hits timeout, or falls back to main thread', async () => {
    const { client, start, workers } = make(ManualPlanWorker)
    const route = sampleRoutes[0].load()
    const cycles = 5

    for (let i = 0; i < cycles; i++) {
      const cancel = new AbortController()
      const pending = client.plan(route, DEFAULT_CLIMBER, FAST_OPTIONS, cancel.signal)
      const refused = expect(pending).rejects.toMatchObject({ name: 'AbortError' })
      await vi.waitFor(() => expect(workers[i]?.messages).toHaveLength(1))
      cancel.abort()
      await refused
      expect(workers[i].terminated).toBe(true)
    }

    const final = client.plan(route, DEFAULT_CLIMBER, FAST_OPTIONS)
    await vi.waitFor(() => expect(workers).toHaveLength(cycles + 1))
    await vi.waitFor(() => expect(workers[cycles].messages).toHaveLength(1))
    const sentinel: PlanResult = { ok: false, reason: 'from-fresh-worker', diagnostics: [], warnings: [], partial: null, stats: { expanded: 9, ms: 0 } }
    workers[cycles].reply({ kind: 'done', id: workers[cycles].messages[0].id, value: sentinel })
    expect(await final).toEqual(sentinel)
    expect(start).toHaveBeenCalledTimes(cycles + 1)
    expect(workers[cycles].terminated).toBe(false)
  })

  it('terminates the worker and rejects the older request when superseded without an AbortSignal', async () => {
    const { client, start, workers } = make(ManualPlanWorker)
    const route = sampleRoutes[0].load()

    const first = client.plan(route, DEFAULT_CLIMBER, FAST_OPTIONS)
    const superseded = expect(first).rejects.toMatchObject({ name: 'AbortError' })
    await vi.waitFor(() => expect(workers[0].messages).toHaveLength(1))

    const second = client.plan(route, DEFAULT_CLIMBER, FAST_OPTIONS)
    await superseded
    expect(workers[0].terminated).toBe(true)

    await vi.waitFor(() => expect(workers).toHaveLength(2))
    await vi.waitFor(() => expect(workers[1].messages).toHaveLength(1))
    const sentinel: PlanResult = { ok: false, reason: 'newest-wins', diagnostics: [], warnings: [], partial: null, stats: { expanded: 11, ms: 0 } }
    workers[1].reply({ kind: 'done', id: workers[1].messages[0].id, value: sentinel })
    expect(await second).toEqual(sentinel)
    expect(start).toHaveBeenCalledTimes(2)
    expect(workers[1].terminated).toBe(false)
  })

  it('aborts promptly while waiting for the worker to start', async () => {
    class SilentPlanWorker extends ManualPlanWorker {
      protected override answer() {
        // Never sends ready.
      }
    }
    const { client, workers } = make(SilentPlanWorker)
    const cancel = new AbortController()
    const pending = client.plan(sampleRoutes[0].load(), DEFAULT_CLIMBER, FAST_OPTIONS, cancel.signal)
    cancel.abort()
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' })
    expect(workers[0].messages).toHaveLength(0)
  })

  it('rejects an already-aborted signal without starting a worker', async () => {
    const { client, start } = make(InProcessPlanWorker)
    const cancel = new AbortController()
    cancel.abort()
    await expect(client.plan(sampleRoutes[0].load(), DEFAULT_CLIMBER, FAST_OPTIONS, cancel.signal)).rejects.toMatchObject({ name: 'AbortError' })
    expect(start).not.toHaveBeenCalled()
  })
})

describe('planClient without a usable worker', () => {
  it('falls back to direct planBeta when a worker cannot be constructed, and does not retry', async () => {
    const start = vi.fn((): Worker => {
      throw new Error('Workers disabled')
    })
    const client = createPlanClient(start)
    const route = sampleRoutes[0].load()
    const expected = planBeta(stripRouteForWorker(route), DEFAULT_CLIMBER, FAST_OPTIONS)
    expect(withoutMs(await client.plan(route, DEFAULT_CLIMBER, FAST_OPTIONS))).toEqual(withoutMs(expected))
    expect(withoutMs(await client.plan(route, DEFAULT_CLIMBER, FAST_OPTIONS))).toEqual(withoutMs(expected))
    expect(start).toHaveBeenCalledTimes(1)
  })

  it('finishes on the main thread when the worker crashes, and does not start another', async () => {
    const { client, start, workers } = make(ManualPlanWorker)
    const route = sampleRoutes[0].load()
    const expected = planBeta(stripRouteForWorker(route), DEFAULT_CLIMBER, FAST_OPTIONS)
    const pending = client.plan(route, DEFAULT_CLIMBER, FAST_OPTIONS)
    await vi.waitFor(() => expect(workers[0].messages).toHaveLength(1))
    workers[0].crash()
    expect(withoutMs(await pending)).toEqual(withoutMs(expected))
    expect(workers[0].terminated).toBe(true)
    expect(withoutMs(await client.plan(route, DEFAULT_CLIMBER, FAST_OPTIONS))).toEqual(withoutMs(expected))
    expect(start).toHaveBeenCalledTimes(1)
  })

  it('falls back if the worker never reports ready', async () => {
    vi.useFakeTimers()
    class Silent extends ManualPlanWorker {
      constructor() {
        super()
        this.terminate()
      }
    }
    const { client } = make(Silent)
    const route = sampleRoutes[0].load()
    const expected = planBeta(stripRouteForWorker(route), DEFAULT_CLIMBER, FAST_OPTIONS)
    let done = false
    const pending = client.plan(route, DEFAULT_CLIMBER, FAST_OPTIONS).finally(() => (done = true))
    await vi.advanceTimersByTimeAsync(START_LIMIT_MS - 1)
    expect(done).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    expect(withoutMs(await pending)).toEqual(withoutMs(expected))
  })

  it('falls back if the worker never answers', async () => {
    vi.useFakeTimers()
    const { client, workers } = make(ManualPlanWorker)
    const route = sampleRoutes[0].load()
    const expected = planBeta(stripRouteForWorker(route), DEFAULT_CLIMBER, FAST_OPTIONS)
    const pending = client.plan(route, DEFAULT_CLIMBER, FAST_OPTIONS)
    await vi.advanceTimersByTimeAsync(ANSWER_LIMIT_MS + 10)
    expect(withoutMs(await pending)).toEqual(withoutMs(expected))
    expect(workers[0].terminated).toBe(true)
  })

  it('retries one failed request on the main thread and keeps the worker', async () => {
    const { client, workers } = make(ManualPlanWorker)
    const route = sampleRoutes[0].load()
    const expected = planBeta(stripRouteForWorker(route), DEFAULT_CLIMBER, FAST_OPTIONS)
    const pending = client.plan(route, DEFAULT_CLIMBER, FAST_OPTIONS)
    await vi.waitFor(() => expect(workers[0].messages).toHaveLength(1))
    workers[0].reply({ kind: 'failed', id: workers[0].messages[0].id, message: 'Out of memory' })
    expect(withoutMs(await pending)).toEqual(withoutMs(expected))
    expect(workers[0].terminated).toBe(false)
  })
})
