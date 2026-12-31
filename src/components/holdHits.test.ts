import { describe, expect, it } from 'vitest'
import { fitView, normalizedToScreen, viewTransform } from '../model/coords'
import { createHold } from '../model/route'
import type { Hold } from '../model/schema'
import { CHOOSER, holdHits, holdToward, orderHolds, overlapGroup, placeChooser, tapCandidates, viewShowing } from './holdHits'

const IMAGE = { width: 1000, height: 1000 }
/** One screen px per image px. */
const T = { scale: 1, offsetX: 0, offsetY: 0 }
const REACH = 22

const at = (id: string, u: number, v: number, radius: number, outline: Hold['outline'] = null) => createHold({ id, u, v, radius, outline })
const ids = (holds: Hold[]) => holds.map((h) => h.id)
/** The answer for the holds in both orders, which must be the same. */
function bothWays(holds: Hold[], answer: (holds: Hold[]) => string[]): string[] {
  const result = answer(holds)
  expect(answer([...holds].reverse())).toEqual(result)
  return result
}
const hits = (holds: Hold[], x: number, y: number, reach = REACH) => bothWays(holds, (list) => holdHits(list, T, IMAGE, { x, y }, reach).map((h) => h.hold.id))
const taps = (holds: Hold[], x: number, y: number, reach = REACH) => bothWays(holds, (list) => ids(tapCandidates(list, T, IMAGE, { x, y }, reach)))

describe('holdHits', () => {
  it('returns every hold at the point, smallest first', () => {
    const holds = [at('volume', 0.5, 0.5, 0.2), at('jug', 0.52, 0.5, 0.05), at('chip', 0.53, 0.5, 0.01)]
    expect(hits(holds, 530, 500)).toEqual(['chip', 'jug', 'volume'])
  })

  it('orders holds of one size by the nearest edge, then by ID', () => {
    expect(hits([at('b', 0.5, 0.5, 0.05), at('a', 0.5, 0.5, 0.05)], 510, 500)).toEqual(['a', 'b'])
    // 530 is 20 px from the edge of a, and 10 px from the edge of z.
    expect(hits([at('a', 0.5, 0.5, 0.05), at('z', 0.57, 0.5, 0.05)], 530, 500)).toEqual(['z', 'a'])
  })

  it('uses the outline where there is one, before a near miss of a smaller hold', () => {
    const square = [
      { u: 0.4, v: 0.4 },
      { u: 0.5, v: 0.4 },
      { u: 0.5, v: 0.5 },
      { u: 0.4, v: 0.5 },
    ]
    const holds = [at('square', 0.45, 0.45, 0.08, square), at('dot', 0.51, 0.45, 0.005)]
    expect(hits(holds, 495, 450)).toEqual(['square', 'dot'])
    // Inside the circle of the square hold, but outside its outline.
    const [first, second] = holdHits(holds, T, IMAGE, { x: 512, y: 450 }, REACH)
    expect([first.hold.id, first.precise, second.hold.id, second.precise]).toEqual(['dot', true, 'square', false])
  })
})

describe('tapCandidates', () => {
  it('needs no choice for a hold on its own, or beside another', () => {
    const holds = [at('a', 0.5, 0.5, 0.015), at('b', 0.535, 0.5, 0.015)]
    expect(taps(holds, 500, 500)).toEqual(['a'])
    expect(taps(holds, 512, 500)).toEqual(['a'])
    expect(taps(holds, 535, 500)).toEqual(['b'])
    expect(taps(holds, 700, 500)).toEqual([])
  })

  it('takes the nearest hold when none is under the finger, and asks only on a near tie', () => {
    const holds = [at('a', 0.5, 0.5, 0.005), at('b', 0.53, 0.5, 0.005)]
    expect(taps(holds, 508, 500)).toEqual(['a'])
    expect(taps(holds, 516, 500)).toEqual(['b', 'a'])
  })

  it('still offers a hold too small for a finger on a volume', () => {
    const holds = [at('volume', 0.5, 0.5, 0.2), at('chip', 0.55, 0.5, 0.004)]
    expect(taps(holds, 565, 500)).toEqual(['volume', 'chip'])
    expect(taps(holds, 450, 500)).toEqual(['volume'])
  })
})

describe('keyboard order', () => {
  const holds = [at('low', 0.5, 0.9, 0.02), at('left', 0.2, 0.5, 0.02), at('right', 0.8, 0.5, 0.02), at('top', 0.5, 0.1, 0.02), at('twin', 0.5, 0.9, 0.05)]

  it('visits every hold, also with the same center', () => {
    expect(bothWays(holds, (list) => ids(orderHolds(list)))).toEqual(['low', 'twin', 'left', 'right', 'top'])
  })

  it('goes to the hold in a direction, and stops at the last one', () => {
    const go = (from: number, direction: 'up' | 'down' | 'left' | 'right') => holdToward(holds, holds[from], direction, IMAGE)?.id
    expect(go(1, 'right')).toBe('right')
    expect(go(2, 'left')).toBe('left')
    expect(go(3, 'down')).toBe('low')
    expect(go(3, 'up')).toBeUndefined()
  })

  it('groups the holds that overlap one', () => {
    const chain = [at('a', 0.4, 0.5, 0.06), at('b', 0.5, 0.5, 0.05), at('c', 0.6, 0.5, 0.055), at('far', 0.9, 0.5, 0.05)]
    expect(bothWays(chain, (list) => ids(overlapGroup(list, chain[1], IMAGE)))).toEqual(['b', 'c', 'a'])
    expect(ids(overlapGroup(chain, chain[0], IMAGE))).toEqual(['b', 'a'])
  })
})

describe('placeChooser', () => {
  // The photo area of a 390 × 844 phone, and a phone held sideways.
  it.each([
    [390, 517],
    [600, 200],
  ])('stays inside a %i × %i canvas', (width, height) => {
    for (const count of [2, 3, 5, 12]) {
      for (const x of [0, 5, width / 2, width]) {
        for (const y of [0, 5, height / 2, height]) {
          const box = placeChooser({ x, y }, { width, height }, count)
          expect(box.left).toBeGreaterThanOrEqual(CHOOSER.margin)
          expect(box.left + box.width).toBeLessThanOrEqual(width - CHOOSER.margin)
          expect(box.top).toBeGreaterThanOrEqual(CHOOSER.margin)
          expect(box.top + box.maxHeight).toBeLessThanOrEqual(height - CHOOSER.margin)
          // The title with its close button, and two choices.
          expect(box.maxHeight).toBeGreaterThanOrEqual(3 * 44)
        }
      }
    }
  })

  it('does not cover the tapped spot on a phone', () => {
    for (let y = 0; y <= 517; y += 11) {
      const box = placeChooser({ x: 195, y }, { width: 390, height: 517 }, 4)
      expect(y < box.top || y > box.top + box.maxHeight).toBe(true)
    }
  })
})

describe('viewShowing', () => {
  const size = { width: 390, height: 517 }

  it('leaves the view alone while the hold can be seen, and moves it out from under a sheet', () => {
    const view = fitView(IMAGE)
    const low = at('low', 0.5, 0.9, 0.02)
    expect(viewShowing(low, view, size, IMAGE, 0)).toBeNull()
    const moved = viewShowing(low, view, size, IMAGE, 280)!
    const p = normalizedToScreen(viewTransform(size, IMAGE, moved), IMAGE, low)
    expect(p.y).toBeCloseTo((517 - 280) / 2, 6)
    expect(moved.zoom).toBe(view.zoom)
  })
})
