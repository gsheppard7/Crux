import { describe, expect, it } from 'vitest'
import { DEFAULT_CLIMBER } from '../climber/profile'
import { emptySession } from './session'
import {
  addHold,
  chooseRouteHolds,
  clearHolds,
  confirmHold,
  createEmptyRoute,
  createHold,
  holdRole,
  holdsByHeight,
  MAX_HOLD_RADIUS,
  mergeDetected,
  mergeHolds,
  duplicateHold,
  moveHold,
  newRouteFromPhoto,
  nextHoldLabel,
  removeHold,
  replaceImage,
  setHoldType,
  setWall,
  toggleFinish,
  toggleInRoute,
  toggleStart,
  updateHold,
  validateRoute,
} from './route'
import type { Route } from './schema'
import { parseRouteJson, serializeRoute } from './serialize'

const image = { name: 'wall.jpg', width: 1000, height: 1500, dataUrl: null }

function routeWith(...holds: ReturnType<typeof createHold>[]): Route {
  return holds.reduce(addHold, createEmptyRoute({ image, id: 'r1', now: '2026-01-01T00:00:00.000Z' }))
}

describe('hold modifications', () => {
  it('adds holds with sequential labels', () => {
    const r = routeWith(createHold({ id: 'a', u: 0.1, v: 0.2 }), createHold({ id: 'b', u: 0.3, v: 0.4 }))
    expect(r.holds.map((h) => h.label)).toEqual(['1', '2'])
    expect(nextHoldLabel(r)).toBe('3')
  })

  it('does not mutate the input route', () => {
    const r = routeWith(createHold({ id: 'a', u: 0.1, v: 0.2 }))
    const frozen = JSON.stringify(r)
    moveHold(r, 'a', { u: 0.9, v: 0.9 })
    removeHold(r, 'a')
    toggleStart(r, 'a')
    expect(JSON.stringify(r)).toBe(frozen)
  })

  it('moves an outline with the hold and can paste a copy', () => {
    const outline = [
      { u: 0.2, v: 0.2 },
      { u: 0.3, v: 0.2 },
      { u: 0.25, v: 0.35 },
    ]
    const r = routeWith(createHold({ id: 'a', u: 0.25, v: 0.25, outline, type: 'jug', radius: 0.05 }))
    const moved = moveHold(r, 'a', { u: 0.45, v: 0.4 }).holds[0]!
    expect(moved.outline?.[0]?.u).toBeCloseTo(0.4)
    expect(moved.outline?.[0]?.v).toBeCloseTo(0.35)
    const pasted = duplicateHold(r, 'a', { du: 0.1, dv: 0 })
    expect(pasted.id).toBeTruthy()
    const copy = pasted.route.holds.find((h) => h.id === pasted.id)!
    expect(copy.outline?.[0]?.u).toBeCloseTo(0.3)
    expect(copy.outline?.[0]?.v).toBeCloseTo(0.2)
    expect(copy.type).toBe('jug')
    expect(copy.radius).toBeCloseTo(0.05)
    expect(pasted.route.startHoldIds).not.toContain(copy.id)
  })

  it('moves and clamps coordinates to the image', () => {
    const r = routeWith(createHold({ id: 'a', u: 0.1, v: 0.2 }))
    expect(moveHold(r, 'a', { u: 0.55, v: 0.66 }).holds[0]).toMatchObject({ u: 0.55, v: 0.66 })
    expect(moveHold(r, 'a', { u: 1.4, v: -0.2 }).holds[0]).toMatchObject({ u: 1, v: 0 })
  })

  it('normalizes edited metadata', () => {
    const r = routeWith(createHold({ id: 'a', u: 0.1, v: 0.2 }))
    const h = updateHold(r, 'a', { radius: 9, facingDeg: -90, difficulty: 7.4, confidence: 3, depthCm: -1 }).holds[0]
    expect(h.radius).toBe(MAX_HOLD_RADIUS)
    expect(h.facingDeg).toBe(270)
    expect(h.difficulty).toBe(5)
    expect(h.confidence).toBe(1)
    expect(h.depthCm).toBe(0)
  })

  it('returns the same route when the hold does not exist', () => {
    const r = routeWith(createHold({ id: 'a', u: 0.1, v: 0.2 }))
    expect(updateHold(r, 'zzz', { u: 0.5 })).toBe(r)
    expect(removeHold(r, 'zzz')).toBe(r)
  })

  it('removing a hold also removes it from start/finish', () => {
    let r = routeWith(createHold({ id: 'a', u: 0.1, v: 0.9 }), createHold({ id: 'b', u: 0.1, v: 0.1 }))
    r = toggleFinish(toggleStart(r, 'a'), 'b')
    r = removeHold(removeHold(r, 'a'), 'b')
    expect(r.startHoldIds).toEqual([])
    expect(r.finishHoldIds).toEqual([])
  })

  it('start/finish toggles force route membership; leaving the route clears them', () => {
    let r = routeWith(createHold({ id: 'a', u: 0.1, v: 0.9, inRoute: false }))
    r = toggleStart(r, 'a')
    expect(r.holds[0].inRoute).toBe(true)
    expect(holdRole(r, r.holds[0])).toBe('start')
    r = toggleFinish(r, 'a')
    expect(holdRole(r, r.holds[0])).toBe('start-finish')
    r = toggleInRoute(r, 'a')
    expect(r.startHoldIds).toEqual([])
    expect(r.finishHoldIds).toEqual([])
    expect(holdRole(r, r.holds[0])).toBe('off-route')
    expect(toggleStart(toggleStart(r, 'a'), 'a').startHoldIds).toEqual([])
  })

  it('orders holds bottom-to-top', () => {
    const r = routeWith(createHold({ id: 'top', u: 0.5, v: 0.1 }), createHold({ id: 'low', u: 0.5, v: 0.9 }))
    expect(holdsByHeight(r).map((h) => h.id)).toEqual(['low', 'top'])
  })

  it('setWall clamps angle and rejects invalid scale', () => {
    const r = routeWith()
    expect(setWall(r, { angleDeg: 120 }).wall.angleDeg).toBe(90)
    expect(setWall(r, { metersPerPixel: -1 }).wall.metersPerPixel).toBe(r.wall.metersPerPixel)
  })

  it('replaceImage preserves calibrated real-world width across resolutions', () => {
    let r = routeWith(createHold({ id: 'a', u: 0.25, v: 0.5 }))
    r = setWall(r, { metersPerPixel: 0.004, scaleSource: 'wall-width' }) // 4 m wide
    const half = replaceImage(r, { ...image, width: 500, height: 750 }, true)
    expect(half.wall.metersPerPixel * 500).toBeCloseTo(4)
    expect(half.holds[0]).toMatchObject({ u: 0.25, v: 0.5 })
    expect(replaceImage(r, image, false).holds).toEqual([])
  })
})

describe('checking a detected hold', () => {
  const at = (id: string, u: number, v: number, more: object = {}) => createHold({ id, u, v, radius: 0.03, source: 'model', confidence: 0.4, ...more })
  const outline = [
    { u: 0.47, v: 0.49 },
    { u: 0.53, v: 0.49 },
    { u: 0.5, v: 0.52 },
  ]
  const again = (...holds: ReturnType<typeof createHold>[]) => ({ holds, startHoldIds: [], finishHoldIds: [], floorV: null })

  it('makes it the user’s own even if the type was right', () => {
    const r = confirmHold(routeWith(at('a', 0.5, 0.5, { type: 'jug' })), 'a', 'jug')
    expect(r.holds[0]).toMatchObject({ type: 'jug', confidence: 1, source: 'manual', detected: true })
    expect(mergeDetected(r, again(at('a2', 0.5, 0.5)), true).holds.map((h) => h.id)).toEqual(['a'])
  })

  it('keeps hands off a foot chip, and lets them back when it is not one', () => {
    const chip = setHoldType(routeWith(at('a', 0.5, 0.5)), 'a', 'foot-chip')
    expect(chip.holds[0]).toMatchObject({ allowHand: false, allowFoot: true })
    expect(setHoldType(chip, 'a', 'jug').holds[0]).toMatchObject({ allowHand: true, allowFoot: true })
    // Hands were taken off this one on purpose.
    const feetOnly = routeWith(at('a', 0.5, 0.5, { type: 'edge', allowHand: false }))
    expect(setHoldType(feetOnly, 'a', 'crimp').holds[0].allowHand).toBe(false)
  })

  it('merges two halves into one hold that covers both, keeps its roles, and survives detection and saving', () => {
    const halves = routeWith(at('a', 0.5, 0.5, { inRoute: false }), at('b', 0.5, 0.52, { outline }))
    const r: Route = { ...halves, startHoldIds: ['b'], finishHoldIds: ['b'] }
    const merged = mergeHolds(r, 'a', 'b')
    expect(merged.holds).toHaveLength(1)
    // The photo is 1.5 times as high as it is wide.
    expect(merged.holds[0]).toMatchObject({ id: 'a', label: '1', inRoute: true, source: 'manual', detected: true, u: 0.5 })
    expect(merged.holds[0].v).toBeCloseTo(0.51, 9)
    expect(merged.holds[0].radius).toBeCloseTo(0.045, 9)
    expect(merged.holds[0].outline!.length).toBeLessThanOrEqual(48)
    expect(merged).toMatchObject({ startHoldIds: ['a'], finishHoldIds: ['a'] })
    expect(parseRouteJson(serializeRoute(merged)).ok).toBe(true)
    expect(mergeDetected(merged, again(at('a2', 0.5, 0.5), at('b2', 0.5, 0.52)), true).holds.map((h) => h.id)).toEqual(['a'])
  })

  it('keeps the shape of a hold that already covers the other, and the type the user gave', () => {
    const big = createHold({ id: 'big', u: 0.5, v: 0.5, radius: 0.08, source: 'model', type: 'sloper', outline })
    const mine = createHold({ id: 'mine', u: 0.51, v: 0.5, radius: 0.03, type: 'pinch' })
    const merged = mergeHolds(routeWith(big, mine), 'big', 'mine').holds[0]
    expect(merged).toMatchObject({ id: 'big', u: 0.5, v: 0.5, radius: 0.08, type: 'pinch', outline })
    const r = routeWith(big, mine)
    expect(mergeHolds(r, 'big', 'big')).toBe(r)
    expect(mergeHolds(r, 'big', 'gone')).toBe(r)
  })
})

describe('semantic validation', () => {
  it('flags missing start/finish as warnings', () => {
    const r = routeWith(createHold({ id: 'a', u: 0.1, v: 0.2 }))
    const msgs = validateRoute(r).map((i) => `${i.level}:${i.message}`)
    expect(msgs).toContain('warning:No start hold selected.')
    expect(msgs).toContain('warning:No finish hold selected.')
  })

  it('flags dangling references and duplicates as errors', () => {
    const r = routeWith(createHold({ id: 'a', u: 0.1, v: 0.2 }))
    const bad: Route = { ...r, holds: [...r.holds, r.holds[0]], startHoldIds: ['ghost'] }
    const errors = validateRoute(bad).filter((i) => i.level === 'error')
    expect(errors.map((e) => e.message)).toEqual(
      expect.arrayContaining(['Duplicate hold id "a".', 'Start references missing hold "ghost".']),
    )
  })

  it('a complete route has no errors or warnings', () => {
    let r = routeWith(createHold({ id: 'a', u: 0.1, v: 0.9 }), createHold({ id: 'b', u: 0.1, v: 0.1 }))
    r = toggleFinish(toggleStart(r, 'a'), 'b')
    r = setWall(r, { scaleSource: 'wall-width' })
    expect(validateRoute(r).filter((i) => i.level !== 'info')).toEqual([])
  })
})

describe('merging detected holds', () => {
  const none = { holds: [], startHoldIds: [], finishHoldIds: [], floorV: null }
  const detected = (id: string) => createHold({ id, u: 0.5, v: 0.5, source: 'model' })
  const route = (): Route => ({
    ...routeWith(createHold({ id: 'mine', u: 0.2, v: 0.8 }), detected('old')),
    startHoldIds: ['mine', 'old'],
    finishHoldIds: ['old'],
  })

  it('leaves a route that reloads when detection finds nothing', () => {
    const next = mergeDetected(route(), none, true)
    expect(next.holds.map((h) => h.id)).toEqual(['mine'])
    expect(next.startHoldIds).toEqual(['mine'])
    expect(next.finishHoldIds).toEqual([])
    expect(parseRouteJson(serializeRoute(next)).ok).toBe(true)
  })

  it('uses suggested start, finish, and floor, and can keep earlier detections', () => {
    const found = { holds: [detected('new')], startHoldIds: [], finishHoldIds: ['new'], floorV: 0.9 }
    const next = mergeDetected(route(), found, false)
    expect(next.holds.map((h) => h.id)).toEqual(['mine', 'old', 'new'])
    expect(next.startHoldIds).toEqual(['mine', 'old'])
    expect(next.finishHoldIds).toEqual(['new'])
    expect(next.wall.floorV).toBe(0.9)
  })
})

describe('corrections survive re-detection', () => {
  const at = (id: string, u: number, v: number, radius = 0.03) => createHold({ id, u, v, radius, source: 'model' })
  const found = (holds: ReturnType<typeof createHold>[], startHoldIds: string[] = [], finishHoldIds: string[] = []) => ({
    holds,
    startHoldIds,
    finishHoldIds,
    floorV: null,
  })
  const outline = [
    { u: 0.48, v: 0.48 },
    { u: 0.52, v: 0.48 },
    { u: 0.5, v: 0.52 },
  ]

  it.each<[string, (r: Route) => Route]>([
    ['position', (r) => moveHold(r, 'a', { u: 0.51, v: 0.5 })],
    ['size', (r) => updateHold(r, 'a', { radius: 0.04 })],
    ['shape', (r) => updateHold(r, 'a', { outline })],
    ['type', (r) => updateHold(r, 'a', { type: 'crimp' })],
    ['usage', (r) => updateHold(r, 'a', { allowHand: false })],
    ['route membership', (r) => toggleInRoute(r, 'a')],
    ['start', (r) => toggleStart(r, 'a')],
    ['finish', (r) => toggleFinish(r, 'a')],
  ])('keeps a detected hold after the user edits its %s, without a duplicate', (_name, edit) => {
    const edited = edit(routeWith(at('a', 0.5, 0.5), at('b', 0.2, 0.2)))
    expect(edited.holds.map((h) => h.source)).toEqual(['manual', 'model'])
    const next = mergeDetected(edited, found([at('a2', 0.502, 0.499), at('b2', 0.2, 0.2)]), true)
    expect(next.holds.map((h) => h.id)).toEqual(['a', 'b2'])
    expect(next.holds[0]).toEqual(edited.holds[0])
  })

  it('leaves the source alone when nothing was corrected', () => {
    const r = routeWith(at('a', 0.5, 0.5), createHold({ id: 's', u: 0.1, v: 0.1, source: 'sample' }))
    expect(updateHold(r, 'a', { radius: 0.03, note: 'polished' }).holds[0].source).toBe('model')
    expect(moveHold(r, 'a', { u: 0.5, v: 0.5 }).holds[0].source).toBe('model')
    expect(moveHold(r, 's', { u: 0.2, v: 0.2 }).holds[1].source).toBe('sample')
  })

  it('keeps nearby holds and small holds on a volume', () => {
    const r = routeWith(createHold({ id: 'volume', u: 0.5, v: 0.5, radius: 0.15 }), createHold({ id: 'mine', u: 0.2, v: 0.2, radius: 0.03 }))
    const next = mergeDetected(r, found([at('on-volume', 0.5, 0.5), at('beside', 0.25, 0.2)]), true)
    expect(next.holds.map((h) => h.id)).toEqual(['volume', 'mine', 'on-volume', 'beside'])
  })

  it('keeps manual start and finish choices over new suggestions', () => {
    let r = routeWith(at('wrong', 0.2, 0.9), at('right', 0.5, 0.9), at('top', 0.5, 0.1))
    r = { ...r, startHoldIds: ['wrong'] }
    r = toggleFinish(toggleStart(toggleStart(r, 'wrong'), 'right'), 'top')
    const again = found([at('w2', 0.2, 0.9), at('r2', 0.5, 0.9), at('t2', 0.5, 0.1), at('x2', 0.8, 0.1)], ['w2'], ['x2'])
    const next = mergeDetected(r, again, true)
    expect(next.holds.map((h) => h.id)).toEqual(['wrong', 'right', 'top', 'x2'])
    expect(next.startHoldIds).toEqual(['right'])
    expect(next.finishHoldIds).toEqual(['top'])
    expect(parseRouteJson(serializeRoute(next)).ok).toBe(true)
  })

  describe.each([
    ['start', 'startHoldIds', toggleStart],
    ['finish', 'finishHoldIds', toggleFinish],
  ] as const)('after the user edits the suggested %s', (_name, list, toggle) => {
    const suggested = (): Route => ({ ...routeWith(at('a', 0.3, 0.5), at('b', 0.6, 0.5)), [list]: ['a'] })
    /** The same two holds and a new one, which the detector now suggests. */
    const again = () => found([at('a2', 0.3, 0.5), at('b2', 0.6, 0.5), at('x2', 0.8, 0.5)], ['x2'], ['x2'])
    const reopen = (r: Route): Route => {
      const parsed = parseRouteJson(serializeRoute(r))
      if (!parsed.ok) throw new Error(parsed.errors.join(' '))
      return parsed.route
    }

    it.each<[string, (r: Route) => Route]>([
      ['toggling it off', (r) => toggle(r, 'a')],
      ['taking it out of the route', (r) => toggleInRoute(r, 'a')],
      ['deleting the hold', (r) => removeHold(r, 'a')],
    ])('keeps the list empty after %s, also when reopened', (_how, edit) => {
      const cleared = edit(suggested())
      expect(cleared[list]).toEqual([])
      expect(mergeDetected(cleared, again(), true)[list]).toEqual([])
      expect(mergeDetected(reopen(cleared), again(), true)[list]).toEqual([])
    })

    it('finds the remaining choice again after another hold was removed from it', () => {
      const trimmed = toggle({ ...suggested(), [list]: ['a', 'b'] }, 'b')
      const next = mergeDetected(trimmed, again(), true)
      expect(next[list]).toEqual(['a2'])
      expect(parseRouteJson(serializeRoute(next)).ok).toBe(true)
    })

    it('uses suggestions when it was not edited, every choice is gone, or all holds were cleared', () => {
      const elsewhere = found([at('x2', 0.8, 0.5)], ['x2'], ['x2'])
      expect(mergeDetected(suggested(), again(), true)[list]).toEqual(['x2'])
      expect(mergeDetected(toggle({ ...suggested(), [list]: ['a', 'b'] }, 'b'), elsewhere, true)[list]).toEqual(['x2'])
      expect(mergeDetected(clearHolds(toggle(suggested(), 'a')), again(), true)[list]).toEqual(['x2'])
    })
  })

  it('keeps corrected, added and deleted holds as they are through detection, saving and detection again', () => {
    let r = routeWith(at('corrected', 0.5, 0.5), at('deleted', 0.2, 0.2), at('fixed then deleted', 0.8, 0.2), at('plain', 0.8, 0.8))
    r = updateHold(r, 'corrected', { type: 'crimp' })
    r = addHold(r, createHold({ id: 'added', u: 0.35, v: 0.65 }))
    r = removeHold(r, 'deleted')
    r = removeHold(updateHold(r, 'fixed then deleted', { type: 'jug' }), 'fixed then deleted')
    expect(r.dismissed).toEqual([
      { u: 0.2, v: 0.2, radius: 0.03 },
      { u: 0.8, v: 0.2, radius: 0.03 },
    ])
    const again = (run: string) =>
      found([at(`c${run}`, 0.5, 0.5), at(`d${run}`, 0.201, 0.199), at(`f${run}`, 0.8, 0.2), at(`p${run}`, 0.8, 0.8), at(`n${run}`, 0.1, 0.9)])

    const once = mergeDetected(r, again('1'), true)
    expect(once.holds.map((h) => h.id)).toEqual(['corrected', 'added', 'p1', 'n1'])
    const reopened = parseRouteJson(serializeRoute(once))
    if (!reopened.ok) throw new Error(reopened.errors.join())
    const twice = mergeDetected(reopened.route, again('2'), true)
    expect(twice.holds.map((h) => h.id)).toEqual(['corrected', 'added', 'p2', 'n2'])
    expect(twice.holds.slice(0, 2)).toEqual(r.holds.filter((h) => h.source === 'manual'))
    // Starting over allows them again.
    expect(clearHolds(twice)).not.toHaveProperty('dismissed')
    expect(mergeDetected(clearHolds(twice), again('3'), true).holds).toHaveLength(5)
  })

  it('does not dismiss the place of a hold the user added, or of a smaller hold on a deleted volume', () => {
    const own = removeHold(routeWith(createHold({ id: 'mine', u: 0.5, v: 0.5 })), 'mine')
    expect(own.dismissed).toBeUndefined()
    const volume = removeHold(routeWith(at('volume', 0.5, 0.5, 0.15)), 'volume')
    expect(mergeDetected(volume, found([at('on it', 0.5, 0.5)]), true).holds.map((h) => h.id)).toEqual(['on it'])
  })

  it('keeps both start holds when only one was corrected', () => {
    let r: Route = { ...routeWith(at('l', 0.4, 0.9), at('r', 0.6, 0.9)), startHoldIds: ['l', 'r'] }
    r = updateHold(r, 'l', { type: 'jug' })
    const next = mergeDetected(r, found([at('l2', 0.4, 0.9), at('r2', 0.6, 0.9)], ['l2', 'r2']), true)
    expect(next.startHoldIds).toEqual(['l', 'r2'])
  })
})

const inRoute = (r: Route) => r.holds.filter((h) => h.inRoute).map((h) => h.id)

describe('choosing the holds of a color', () => {
  const at = (id: string, u: number, member = true) => createHold({ id, u, v: 0.5, inRoute: member, source: 'model' })

  it('sets the route without making detected holds the user’s own, so another color can follow', () => {
    const r: Route = { ...routeWith(at('pink', 0.1), at('blue', 0.5, false), at('blue2', 0.9, false)), startHoldIds: ['pink'] }
    const blue = chooseRouteHolds(r, ['blue', 'blue2'])
    expect(inRoute(blue)).toEqual(['blue', 'blue2'])
    expect(blue.holds.every((h) => h.source === 'model')).toBe(true)
    // A start outside the route would make the climb unreadable.
    expect(blue.startHoldIds).toEqual([])
    expect(parseRouteJson(serializeRoute(blue)).ok).toBe(true)
    expect(inRoute(chooseRouteHolds(blue, ['pink']))).toEqual(['pink'])
    expect(chooseRouteHolds(blue, ['blue', 'blue2'])).toBe(blue)
  })

  it('leaves holds the user added, corrected, or took in or out of the route', () => {
    let r = routeWith(at('moved', 0.1), at('out', 0.3), at('in', 0.5, false), at('plain', 0.7), createHold({ id: 'added', u: 0.9, v: 0.5 }))
    r = toggleInRoute(toggleInRoute(moveHold(r, 'moved', { u: 0.12, v: 0.5 }), 'out'), 'in')
    const next = chooseRouteHolds(r, ['out'])
    expect(inRoute(next)).toEqual(['moved', 'in', 'added'])
    expect(next.holds.filter((h) => h.id !== 'plain')).toEqual(r.holds.filter((h) => h.id !== 'plain'))
  })
})

describe('another route on the same photo', () => {
  const at = (id: string, u: number) => createHold({ id, u, v: 0.5, radius: 0.03, source: 'model' })
  const first = (): Route => {
    let r = routeWith(at('pink', 0.1), at('blue', 0.5), at('gone', 0.7), createHold({ id: 'added', u: 0.9, v: 0.5, radius: 0.03 }))
    r = updateHold(removeHold(r, 'gone'), 'blue', { type: 'crimp' })
    r = toggleFinish(toggleStart(r, 'pink'), 'added')
    return {
      ...setWall(r, { metersPerPixel: 0.004, scaleSource: 'climber', angleDeg: 20, floorV: 0.95 }),
      name: 'Pink',
      grade: 'V3',
      video: { id: 'v', name: 'a.mov', type: 'video/quicktime', size: 1, durationS: 1, width: 1, height: 1 },
      studio: { step: 'post', sizeSet: true, figure: { u: 0.2, v: 0.9 }, postId: 'post_1' },
      session: { ...emptySession(DEFAULT_CLIMBER), plan: { ok: true, betas: [], warnings: [] }, stamp: 's', betaIndex: 1 },
    }
  }

  it('keeps the photo, wall scale and every hold, and starts everything else afresh', () => {
    const from = first()
    const frozen = JSON.stringify(from)
    const next = newRouteFromPhoto(from, '2026-02-01T00:00:00.000Z')
    expect(JSON.stringify(from)).toBe(frozen)
    expect(next.id).not.toBe(from.id)
    expect(next).toMatchObject({ image: from.image, wall: from.wall, dismissed: from.dismissed, createdAt: '2026-02-01T00:00:00.000Z' })
    expect(next.holds.map(({ id, u, v, radius, type }) => ({ id, u, v, radius, type }))).toEqual(
      from.holds.map(({ id, u, v, radius, type }) => ({ id, u, v, radius, type })),
    )
    expect(inRoute(next)).toEqual([])
    expect(next).toMatchObject({ grade: '', startHoldIds: [], finishHoldIds: [] })
    for (const key of ['video', 'startEdited', 'finishEdited']) expect(next).not.toHaveProperty(key)
    expect(next.session).toEqual(emptySession(DEFAULT_CLIMBER))
    expect(next.studio).toEqual({ step: 'holds', sizeSet: true, figure: { u: 0.2, v: 0.9 }, postId: null })
    expect(parseRouteJson(serializeRoute(next)).ok).toBe(true)
  })

  it('lets a color include holds corrected on the first route, until they are changed on this one', () => {
    const next = newRouteFromPhoto(first())
    expect(inRoute(chooseRouteHolds(next, ['blue', 'added']))).toEqual(['blue', 'added'])
    const edited = toggleInRoute(toggleInRoute(next, 'blue'), 'blue')
    expect(inRoute(chooseRouteHolds(edited, ['blue', 'added']))).toEqual(['added'])
    const started = toggleStart(next, 'blue')
    expect(inRoute(chooseRouteHolds(started, []))).toEqual(['blue'])
  })

  it('lets a new detection include them too, keeping their corrections', () => {
    const next = newRouteFromPhoto(first())
    const found = { holds: [at('b2', 0.5), at('g2', 0.7)], startHoldIds: [], finishHoldIds: [], floorV: null }
    const detected = mergeDetected(next, found, true)
    expect(inRoute(detected)).toEqual(['blue'])
    expect(detected.holds.find((h) => h.id === 'blue')?.type).toBe('crimp')
    // Nothing is doubled, and the hold deleted on the first route stays away.
    expect(detected.holds.map((h) => h.id)).toEqual(['pink', 'blue', 'added'])
  })

  it('is a draft with the size still to set when an older, uncalibrated climb is the source', () => {
    const next = newRouteFromPhoto(routeWith(at('a', 0.5)))
    expect(next.studio).toEqual({ step: 'holds', sizeSet: false, figure: null, postId: null })
    expect(next.session).toBeNull()
  })
})
