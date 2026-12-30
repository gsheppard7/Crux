import { describe, expect, it } from 'vitest'
import { createEmptyRoute, createHold, DEFAULT_HOLD_RADIUS, newRouteFromPhoto, removeHold, toggleInRoute, toggleStart } from '../model/route'
import type { Hold, Route } from '../model/schema'
import { addTappedHold, chooseColorRoute, holdsOfColor, segmentTap } from './holdTools'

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

describe('segmentTap', () => {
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
