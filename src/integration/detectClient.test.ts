import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { DetectRequest } from '../contracts/detection'
import { createImageData } from '../detect/segment'
import { segmentHoldAt } from '../detect/segmentAt'
import { InProcessWorker } from '../test/worker'
import { classicalDetector } from './classicalDetector'
import { ANSWER_LIMIT_MS, createDetectClient, START_LIMIT_MS } from './detectClient'
import type { DetectAnswer, DetectMessage } from './detectWorker'
import { loadImageData, runDetector } from './runDetector'

vi.mock('./runDetector', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./runDetector')>()),
  loadImageData: vi.fn(),
}))

/** A gray wall with one pink disc in the middle. `x` is the center of the disc. */
function wall(x = 180): ImageData {
  const image = createImageData(360, 240, { r: 166, g: 166, b: 166 })
  for (let py = 104; py <= 136; py++) {
    for (let px = x - 16; px <= x + 16; px++) {
      if ((px - x) ** 2 + (py - 120) ** 2 <= 256) image.data.set([235, 53, 112], (py * 360 + px) * 4)
    }
  }
  return image
}
const PHOTO = 'data:image/png;base64,YQ=='
const OTHER_PHOTO = 'data:image/png;base64,Yg=='
const MIDDLE = { u: 0.5, v: 0.5 }
const REQUEST: DetectRequest = { color: 'pink', includeOtherColors: true }

/** A worker that only answers when the test tells it to. */
class ManualWorker extends InProcessWorker {
  readonly messages: DetectMessage[] = []
  override postMessage(message: DetectMessage) {
    this.messages.push(message)
  }
  reply(data: DetectAnswer) {
    this.onmessage?.({ data })
  }
}
const make = <W extends InProcessWorker>(Kind: new () => W) => {
  const workers: W[] = []
  const start = vi.fn(() => {
    const worker = new Kind()
    workers.push(worker)
    return worker as unknown as Worker
  })
  return { client: createDetectClient(start), start, workers }
}
const expected = async () => ({ ...(await runDetector(classicalDetector, wall(), REQUEST)), ms: expect.any(Number) as number })

beforeEach(() => {
  InProcessWorker.started = []
  vi.mocked(loadImageData)
    .mockReset()
    .mockImplementation(async (photo) => wall(photo === PHOTO ? 180 : 90))
})
afterEach(() => {
  vi.useRealTimers()
})

describe('in the worker', () => {
  it('detects and segments with the same results as the main thread, and sends the photo once', async () => {
    const { client, start, workers } = make(InProcessWorker)
    expect(start).not.toHaveBeenCalled()
    expect(await client.detect(PHOTO, REQUEST)).toEqual(await expected())
    const tapped = await client.segment(PHOTO, MIDDLE)
    expect(tapped?.outline?.length).toBeGreaterThan(10)
    expect(tapped).toEqual(segmentHoldAt(wall(), MIDDLE))
    expect(await client.segment(PHOTO, { u: 0.1, v: 0.1 })).toBeNull()

    expect(start).toHaveBeenCalledTimes(1)
    expect(loadImageData).toHaveBeenCalledTimes(1)
    expect(workers[0].received).toEqual(['photo', 'detect', 'segment', 'segment'])
  })

  it('transfers the pixels instead of copying them', async () => {
    const pixels = wall()
    vi.mocked(loadImageData).mockResolvedValue(pixels)
    await make(InProcessWorker).client.segment(PHOTO, MIDDLE)
    expect(pixels.data).toHaveLength(0)
  })

  it('decodes a photo once for requests made together, and again after another photo', async () => {
    const { client } = make(InProcessWorker)
    const together = await Promise.all([client.segment(PHOTO, MIDDLE), client.segment(PHOTO, MIDDLE)])
    expect(together[0]).toEqual(together[1])
    expect(loadImageData).toHaveBeenCalledTimes(1)

    // The other photo has its disc elsewhere, so an answer about the wrong photo would show.
    expect(await client.segment(OTHER_PHOTO, MIDDLE)).toBeNull()
    expect((await client.segment(OTHER_PHOTO, { u: 0.25, v: 0.5 }))?.center.u).toBeCloseTo(0.25, 2)
    expect((await client.segment(PHOTO, MIDDLE))?.center.u).toBeCloseTo(0.5, 2)
    expect(loadImageData).toHaveBeenCalledTimes(3)
  })

  it('drops an aborted request and its late answer', async () => {
    const { client, workers } = make(ManualWorker)
    const cancel = new AbortController()
    const dropped = client.segment(PHOTO, MIDDLE, cancel.signal)
    const refused = expect(dropped).rejects.toMatchObject({ name: 'AbortError' })
    await vi.waitFor(() => expect(workers[0].messages).toHaveLength(2))
    cancel.abort()
    await refused

    const next = client.segment(PHOTO, MIDDLE)
    await vi.waitFor(() => expect(workers[0].messages).toHaveLength(3))
    const [, first, second] = workers[0].messages as { id: number }[]
    workers[0].reply({ kind: 'done', id: first.id, value: segmentHoldAt(wall(), MIDDLE) })
    workers[0].reply({ kind: 'done', id: second.id, value: null })
    expect(await next).toBeNull()
    expect(workers[0].terminated).toBe(false)
  })
})

describe('without a usable worker', () => {
  it('works on the main thread when a worker cannot be made, and decodes the photo once', async () => {
    const start = vi.fn((): Worker => {
      throw new Error('Not allowed')
    })
    const client = createDetectClient(start)
    expect(await client.detect(PHOTO, REQUEST)).toEqual(await expected())
    expect(await client.segment(PHOTO, MIDDLE)).toEqual(segmentHoldAt(wall(), MIDDLE))
    expect(start).toHaveBeenCalledTimes(1)
    expect(loadImageData).toHaveBeenCalledTimes(1)
  })

  it('finishes the request on the main thread when the worker stops, and does not start another', async () => {
    const { client, start, workers } = make(ManualWorker)
    const result = client.detect(PHOTO, REQUEST)
    await vi.waitFor(() => expect(workers[0].messages).toHaveLength(2))
    workers[0].crash()
    expect(await result).toEqual(await expected())
    expect(workers[0].terminated).toBe(true)
    await client.segment(PHOTO, MIDDLE)
    expect(start).toHaveBeenCalledTimes(1)
  })

  it('does not wait forever for a worker that never starts', async () => {
    vi.useFakeTimers()
    class Silent extends ManualWorker {
      constructor() {
        super()
        this.terminate() // Never says that it is ready.
      }
    }
    const { client } = make(Silent)
    let done = false
    const result = client.segment(PHOTO, MIDDLE).finally(() => (done = true))
    await vi.advanceTimersByTimeAsync(START_LIMIT_MS - 1)
    expect(done).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    expect(await result).toEqual(segmentHoldAt(wall(), MIDDLE))
  })

  it('does not wait forever for an answer', async () => {
    vi.useFakeTimers()
    const { client, workers } = make(ManualWorker)
    const result = client.segment(PHOTO, MIDDLE)
    await vi.advanceTimersByTimeAsync(ANSWER_LIMIT_MS + 10)
    expect(await result).toEqual(segmentHoldAt(wall(), MIDDLE))
    expect(workers[0].terminated).toBe(true)
  })

  it('tries one failed request again itself, and keeps the worker', async () => {
    const { client, workers } = make(ManualWorker)
    const result = client.segment(PHOTO, MIDDLE)
    await vi.waitFor(() => expect(workers[0].messages).toHaveLength(2))
    workers[0].reply({ kind: 'failed', id: (workers[0].messages[1] as { id: number }).id, message: 'Out of memory' })
    expect(await result).toEqual(segmentHoldAt(wall(), MIDDLE))
    expect(workers[0].terminated).toBe(false)
  })
})

it.each([
  ['with a worker', () => make(InProcessWorker).client],
  [
    'without one',
    () =>
      createDetectClient(() => {
        throw new Error('Not allowed')
      }),
  ],
])('reports a photo that cannot be decoded, and tries it again next time, %s', async (_name, create) => {
  const client = create()
  vi.mocked(loadImageData).mockRejectedValueOnce(new Error('Could not decode the route photo.'))
  await expect(client.segment(PHOTO, MIDDLE)).rejects.toThrow('Could not decode')
  expect(await client.segment(PHOTO, MIDDLE)).toEqual(segmentHoldAt(wall(), MIDDLE))
})
