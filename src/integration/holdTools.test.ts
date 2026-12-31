import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { DetectedHold } from '../contracts/detection'
import { createEmptyRoute, createHold, DEFAULT_HOLD_RADIUS, moveHold, newRouteFromPhoto, removeHold, toggleInRoute, toggleStart } from '../model/route'
import type { Hold, Route } from '../model/schema'
import { detectClient } from './detectClient'
import {
  addTappedHold,
  chooseColorRoute,
  circleAt,
  holdsOfColor,
  mergePartners,
  reviewStep,
  segmentTap,
  shapeTappedHold,
  TAP_LIMIT_MS,
  uncertainHolds,
} from './holdTools'

/** Has its own tests. */
vi.mock('./detectClient', () => ({ detectClient: { detect: vi.fn(), segment: vi.fn() } }))

const IMAGE = { name: 'wall.jpg', width: 1000, height: 1500, dataUrl: 'data:image/png;base64,AAAA' }
const PINK = '#ec4899'
const BLUE = '#3b82f6'

const found = (id: string, u: number, v: number, color: string, inRoute: boolean, radius = 0.03): Hold =>
  createHold({ id, label: id, u, v, radius, color, inRoute, source: 'model', type: 'jug' })

/** A scanned photo: pink is the route, and blue is off-route. */
const scanned = (): Route => ({
  ...createEmptyRoute({ id: 'tools', image: IMAGE }),
  holds: [
    found('p1', 0.2, 0.8, PINK, true),
    found('p2', 0.25, 0.5, PINK, true),
    found('p3', 0.3, 0.2, PINK, true),
    found('b1', 0.8, 0.75, BLUE, false),
    found('b2', 0.7, 0.45, BLUE, false),
    found('b3', 0.75, 0.15, BLUE, false),
  ],
  startHoldIds: ['p1'],
  finishHoldIds: ['p3'],
})
const members = (r: Route) => r.holds.filter((h) => h.inRoute).map((h) => h.id)

/** A hold the detector finds near (0.5, 0.5). */
const SHAPE: DetectedHold = {
  id: 'tap',
  center: { u: 0.51, v: 0.49 },
  radius: 0.04,
  outline: [
    { u: 0.47, v: 0.49 },
    { u: 0.51, v: 0.46 },
    { u: 0.55, v: 0.49 },
    { u: 0.51, v: 0.52 },
  ],
  color: '#ec4899',
  score: 0.8,
  types: [{ type: 'jug', p: 0.5 }],
  facing: null,
  usage: { hand: true, foot: true },
}
const TAP = { u: 0.5, v: 0.5 }

beforeEach(() => {
  vi.mocked(detectClient.segment).mockReset().mockResolvedValue(null)
})
afterEach(() => {
  vi.useRealTimers()
})

describe('segmentTap', () => {
  it('returns the outlined hold that is under the finger', async () => {
    vi.mocked(detectClient.segment).mockResolvedValue(SHAPE)
    expect(await segmentTap(IMAGE, TAP, [])).toEqual({ u: 0.51, v: 0.49, radius: 0.04, outline: SHAPE.outline, color: '#ec4899' })
    expect(detectClient.segment).toHaveBeenCalledWith(IMAGE.dataUrl, TAP, expect.any(AbortSignal))
  })

  it.each([
    ['nothing is found', () => Promise.resolve(null)],
    ['the shape has no outline', () => Promise.resolve({ ...SHAPE, outline: null })],
    ['the shape is as big as a wall', () => Promise.resolve({ ...SHAPE, radius: 0.6 })],
    ['the search fails', () => Promise.reject(new Error('Out of memory'))],
  ])('keeps the circle when %s', async (_name, answer) => {
    vi.mocked(detectClient.segment).mockImplementation(answer)
    expect(await segmentTap(IMAGE, TAP, [])).toEqual(circleAt(IMAGE, TAP, []))
  })

  it('keeps the circle when the answer is slow, and cancels the search', async () => {
    vi.useFakeTimers()
    let signal: AbortSignal | undefined
    vi.mocked(detectClient.segment).mockImplementation((_photo, _point, given) => {
      signal = given
      return new Promise(() => {})
    })
    const result = segmentTap(IMAGE, TAP, [])
    await vi.advanceTimersByTimeAsync(TAP_LIMIT_MS)
    expect(await result).toEqual(circleAt(IMAGE, TAP, []))
    expect(signal?.aborted).toBe(true)
  })

  it('does not outline a hold that is already there a second time', async () => {
    vi.mocked(detectClient.segment).mockResolvedValue(SHAPE)
    const holds = [found('there', 0.515, 0.49, PINK, true, 0.04)]
    expect(await segmentTap(IMAGE, TAP, holds)).toEqual(circleAt(IMAGE, TAP, holds))
    // A small hold on a big volume is another hold.
    const volume = [found('volume', 0.6, 0.55, PINK, true, 0.2)]
    expect((await segmentTap(IMAGE, TAP, volume)).outline).toEqual(SHAPE.outline)
  })

  it('returns a circle under the finger with the size of the holds nearby', async () => {
    const holds = [
      ...[0.02, 0.022, 0.024].map((radius, i) => found(`near${i}`, 0.5 + i * 0.05, 0.5, PINK, true, radius)),
      ...[0.06, 0.07].map((radius, i) => found(`far${i}`, 0.05, 0.05 + i * 0.1, PINK, true, radius)),
      { ...found('volume', 0.52, 0.52, PINK, true, 0.2), type: 'volume' as const },
    ]
    expect(await segmentTap(IMAGE, { u: 0.55, v: 0.55 }, holds)).toEqual({ u: 0.55, v: 0.55, radius: 0.024, outline: null, color: null })
  })

  it('uses the normal size on an empty photo', async () => {
    expect((await segmentTap(IMAGE, { u: 0.1, v: 0.9 }, [])).radius).toBe(DEFAULT_HOLD_RADIUS)
  })
})

describe('shapeTappedHold', () => {
  const hold = createHold({ id: 'new', ...circleAt(IMAGE, TAP, []) })
  const shape = { u: 0.51, v: 0.49, radius: 0.04, outline: SHAPE.outline, color: SHAPE.color }
  const withHold = () => addTappedHold(scanned(), scanned().holds, hold)

  it('gives the circle its shape, and changes nothing else about it', () => {
    const shaped = shapeTappedHold(withHold(), hold, shape)
    expect(shaped.holds).toHaveLength(7)
    expect(shaped.holds[6]).toEqual({ ...withHold().holds[6], ...shape })
    // Taken out of the route in the meantime, it stays out.
    expect(shapeTappedHold(toggleInRoute(withHold(), 'new'), hold, shape).holds[6]).toMatchObject({ inRoute: false, outline: SHAPE.outline })
  })

  it('leaves a hold that was moved or deleted in the meantime alone', () => {
    const moved = moveHold(withHold(), 'new', { u: 0.6, v: 0.6 })
    expect(shapeTappedHold(moved, hold, shape)).toBe(moved)
    const deleted = removeHold(withHold(), 'new')
    expect(shapeTappedHold(deleted, hold, shape)).toBe(deleted)
  })

  it('leaves the circle when no shape was found', () => {
    const route = withHold()
    expect(shapeTappedHold(route, hold, circleAt(IMAGE, TAP, []))).toBe(route)
  })
})

describe('addTappedHold', () => {
  const tapped = (id: string, u: number) => createHold({ id, u, v: 0.5, radius: 0.03 })

  it('ignores the second half of a double tap', () => {
    const route = scanned()
    const once = addTappedHold(route, route.holds, tapped('t1', 0.5))
    expect(once.holds).toHaveLength(7)
    expect(once.holds[6]).toMatchObject({ inRoute: true, source: 'manual' })
    expect(addTappedHold(once, route.holds, tapped('t2', 0.505))).toBe(once)
  })

  it('still adds a hold beside one that was already there', () => {
    const route = addTappedHold(scanned(), scanned().holds, tapped('t1', 0.5))
    expect(addTappedHold(route, route.holds, tapped('t2', 0.51)).holds).toHaveLength(8)
  })
})

describe('uncertain holds', () => {
  const ids = (holds: Hold[]) => holds.map((h) => h.id)
  const unsure = (footRule: Route['footRule']): Route => {
    const confidence: Record<string, number> = { p1: 0.4, p2: 0.3, p3: 0.9, b1: 0.1 }
    const base = scanned()
    return { ...base, footRule, holds: base.holds.map((h) => ({ ...h, confidence: confidence[h.id] ?? 1 })) }
  }

  it('are detected, unchecked holds, with the route first and then the least certain', () => {
    expect(ids(uncertainHolds(unsure('open')))).toEqual(['p2', 'p1', 'b1'])
    const reversed = unsure('open')
    expect(ids(uncertainHolds({ ...reversed, holds: [...reversed.holds].reverse() }))).toEqual(['p2', 'p1', 'b1'])
    // A correction settles a hold.
    expect(ids(uncertainHolds(toggleStart(unsure('open'), 'p2')))).toEqual(['p1', 'b1'])
  })

  it('leave out holds off the route when the feet cannot use them', () => {
    expect(ids(uncertainHolds(unsure('route-only')))).toEqual(['p2', 'p1'])
  })

  it('go on after an answer, and back to the hold when it is uncertain again', () => {
    const route = unsure('route-only')
    expect(reviewStep(route, { id: 'p2' })).toMatchObject({ hold: { id: 'p2' }, index: 0, total: 2, nextId: 'p1' })
    const answered = { id: 'p2', next: 'p1' }
    expect(reviewStep(removeHold(route, 'p2'), answered)).toMatchObject({ hold: { id: 'p1' }, total: 1, nextId: null })
    expect(reviewStep(route, answered)?.hold.id).toBe('p2')
    expect(reviewStep(removeHold(removeHold(route, 'p2'), 'p1'), answered)).toBeNull()
  })

  it('can be merged with holds of a similar size that they touch, nearest first', () => {
    const hold = found('h', 0.5, 0.5, PINK, true)
    const route = {
      ...scanned(),
      holds: [hold, found('gap', 0.57, 0.5, PINK, true), found('touching', 0.45, 0.5, PINK, true), found('volume', 0.5, 0.5, PINK, true, 0.2), found('far', 0.7, 0.5, PINK, true)],
    }
    expect(ids(mergePartners(route, hold))).toEqual(['touching', 'gap'])
  })
})

describe('choosing a color', () => {
  it('finds holds by name or by a sample from the photo', () => {
    const holds = [...scanned().holds, createHold({ id: 'plain', u: 0.5, v: 0.5 })]
    expect(holdsOfColor(holds, 'blue')).toEqual(['b1', 'b2', 'b3'])
    expect(holdsOfColor(holds, { r: 70, g: 140, b: 235 })).toEqual(['b1', 'b2', 'b3'])
    expect(holdsOfColor(holds, 'green')).toEqual([])
  })

  it('switches the route and suggests its start and finish', () => {
    const blue = chooseColorRoute(scanned(), ['b1', 'b2', 'b3'])
    expect(members(blue)).toEqual(['b1', 'b2', 'b3'])
    expect(blue.startHoldIds).toContain('b1')
    expect(blue.startHoldIds).not.toContain('b3')
    expect(blue.finishHoldIds).toEqual(['b3'])
    expect(members(chooseColorRoute(blue, ['p1', 'p2', 'p3']))).toEqual(['p1', 'p2', 'p3'])
  })

  it('keeps the holds and the start that the user chose', () => {
    let route = toggleInRoute(scanned(), 'b2')
    route = toggleInRoute(route, 'p2')
    route = toggleStart(route, 'b2')
    const blue = chooseColorRoute(route, ['b1', 'b3'])
    // b2 was added by hand and p2 removed by hand, so neither follows the color.
    expect(members(blue)).toEqual(['b1', 'b2', 'b3'])
    expect(blue.startHoldIds).toEqual(['b2'])
    expect(members(chooseColorRoute(blue, ['p1', 'p2', 'p3']))).toEqual(['p1', 'p3', 'b2'])
  })

  it('leaves an emptied start empty', () => {
    const none = toggleStart(scanned(), 'p1')
    expect(none.startHoldIds).toEqual([])
    expect(chooseColorRoute(none, ['b1', 'b2', 'b3']).startHoldIds).toEqual([])
  })

  it('works on a second route of the photo, and does not bring back deleted holds', () => {
    const second = newRouteFromPhoto(removeHold(toggleInRoute(scanned(), 'b2'), 'b1'))
    expect(members(second)).toEqual([])
    expect(members(chooseColorRoute(second, holdsOfColor(second.holds, 'blue')))).toEqual(['b2', 'b3'])
  })

  it('changes nothing when the route is already that color', () => {
    const route = scanned()
    expect(chooseColorRoute(route, ['p1', 'p2', 'p3'])).toBe(route)
  })
})
