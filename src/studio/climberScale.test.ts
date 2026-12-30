import { describe, expect, it } from 'vitest'
import { DEFAULT_CLIMBER } from '../climber/profile'
import { fitView, viewTransform, wallFrame } from '../model/coords'
import { createEmptyRoute, createHold, setWall } from '../model/route'
import type { Route } from '../model/schema'
import { buildContext } from '../planner/context'
import { planStamp } from '../planner/stamp'
import {
  acceptScale,
  applyFigureScale,
  figureBox,
  figureOf,
  isOnFigure,
  MAX_START_SHARE,
  metersPerPixelFromFigure,
  moveFigure,
  placeFigure,
  resizeFigure,
} from './climberScale'

const IMAGE = { name: 'wall.jpg', width: 1200, height: 1600, dataUrl: null }
const route = (): Route => ({ ...createEmptyRoute({ id: 'scale', image: IMAGE }), holds: [createHold({ id: 'a', label: '1', u: 0.5, v: 0.5 })] })

describe('start figure', () => {
  it.each([1.2, 1.5, 1.8, 2.3])('is a sensible size for a climber of %s m, with feet near the bottom and head on the photo', (heightM) => {
    const figure = figureOf(route(), heightM)
    expect(figure.heightPx).toBeLessThanOrEqual(MAX_START_SHARE * IMAGE.height)
    expect(figure.heightPx).toBeGreaterThan(0.2 * IMAGE.height)
    expect(figure.v).toBeGreaterThan(0.9)
    expect(figure.v * IMAGE.height - figure.heightPx).toBeGreaterThanOrEqual(0)
  })

  it('stands on the floor line, unless its head would then be above the photo', () => {
    expect(figureOf(setWall(route(), { floorV: 0.8 }), 1.8).v).toBe(0.8)
    const high = figureOf(setWall(route(), { floorV: 0.1 }), 1.8)
    expect(high.v * IMAGE.height).toBeCloseTo(high.heightPx, 6)
  })

  it('shows a scale that is already set, however large that makes it', () => {
    const wall = setWall(route(), { metersPerPixel: 0.0015, scaleSource: 'wall-width' })
    expect(figureOf(wall, 1.8).heightPx).toBeCloseTo(1200, 6)
  })
})

describe('moving and resizing', () => {
  const figure = { u: 0.5, v: 0.9, heightPx: 600 }

  it('moves by image pixels and stays on the photo', () => {
    expect(moveFigure(figure, IMAGE, { x: 120, y: -160 })).toEqual({ u: 0.6, v: 0.8, heightPx: 600 })
    expect(moveFigure(figure, IMAGE, { x: -9999, y: 9999 })).toEqual({ u: 0, v: 1, heightPx: 600 })
  })

  it('resizes with the feet in place, within limits that always give a usable scale', () => {
    expect(resizeFigure(figure, IMAGE, 900)).toEqual({ u: 0.5, v: 0.9, heightPx: 900 })
    for (const height of [-50, 0, 1e9]) {
      const { heightPx } = resizeFigure(figure, IMAGE, height)
      expect(heightPx).toBeGreaterThan(0)
      expect(heightPx).toBeLessThanOrEqual(1.5 * IMAGE.height)
    }
  })

  it('has a touch area at least 44 px wide around the drawn body', () => {
    const t = viewTransform({ width: 390, height: 517 }, IMAGE, fitView(IMAGE))
    const box = figureBox(figure, IMAGE, t)
    expect(box.width).toBeGreaterThanOrEqual(44)
    expect(box.height).toBeCloseTo(600 * t.scale, 6)
    const middle = { x: box.left + box.width / 2, y: box.top + box.height / 2 }
    expect(isOnFigure(figure, IMAGE, t, middle)).toBe(true)
    expect(isOnFigure(figure, IMAGE, t, { x: box.left - 10, y: middle.y })).toBe(false)
    expect(isOnFigure(figure, IMAGE, t, { x: box.left - 10, y: middle.y }, 22)).toBe(true)
  })
})

describe('wall scale from the figure', () => {
  it('is the climber’s height over the figure’s height in image pixels', () => {
    expect(metersPerPixelFromFigure(1.8, 600)).toBeCloseTo(0.003, 12)
  })

  it('reaches the wall frame, the planner and the plan stamp', () => {
    const before = route()
    const after = applyFigureScale(before, { u: 0.2, v: 0.9, heightPx: 800 }, 1.8)
    expect(after.wall).toMatchObject({ scaleSource: 'climber' })
    expect(after.studio).toMatchObject({ sizeSet: true, figure: { u: 0.2, v: 0.9 } })

    const frame = wallFrame(after.image, after.wall)
    expect(frame.widthM).toBeCloseTo((1200 * 1.8) / 800, 9)
    // The figure measures the climber's height on the wall.
    expect(frame.toWall({ u: 0.2, v: 0.9 - 800 / 1600 }).y - frame.toWall({ u: 0.2, v: 0.9 }).y).toBeCloseTo(1.8, 9)

    const ctx = buildContext(after, DEFAULT_CLIMBER)
    expect(ctx.scaleCalibrated).toBe(true)
    expect(ctx.byId.get('a')!.x).toBeCloseTo(frame.widthM / 2, 9)
    expect(planStamp(after, DEFAULT_CLIMBER)).not.toBe(planStamp(before, DEFAULT_CLIMBER))
  })

  it('does not change when the figure only moves', () => {
    const sized = applyFigureScale(route(), { u: 0.2, v: 0.9, heightPx: 800 }, 1.8)
    const moved = placeFigure(sized, { u: 0.7, v: 0.8, heightPx: 800 })
    expect(moved.studio?.figure).toEqual({ u: 0.7, v: 0.8 })
    expect(moved.wall).toEqual(sized.wall)
    expect(planStamp(moved, DEFAULT_CLIMBER)).toBe(planStamp(sized, DEFAULT_CLIMBER))
  })

  it('stays when the climber’s height changes, and the figure is redrawn', () => {
    const sized = applyFigureScale(route(), { u: 0.2, v: 0.9, heightPx: 800 }, 1.8)
    expect(figureOf(sized, 1.8).heightPx).toBeCloseTo(800, 6)
    expect(figureOf(sized, 1.6)).toEqual({ u: 0.2, v: 0.9, heightPx: expect.closeTo((800 * 1.6) / 1.8, 6) })
  })
})

describe('accepting the size', () => {
  it('uses the start figure as it is', () => {
    const start = figureOf(route(), 1.8)
    const accepted = acceptScale(route(), 1.8)
    expect(accepted.wall.scaleSource).toBe('climber')
    expect(accepted.wall.metersPerPixel).toBeCloseTo(1.8 / start.heightPx, 12)
    expect(accepted.studio?.sizeSet).toBe(true)
    // Nothing left to change, so accepting again is not another undo step.
    expect(acceptScale(accepted, 1.8)).toBe(accepted)
  })

  it('keeps an exact wall size', () => {
    const exact = setWall(route(), { metersPerPixel: 0.0025, scaleSource: 'wall-width' })
    const accepted = acceptScale(exact, 1.8)
    expect(accepted.wall).toEqual(exact.wall)
    expect(accepted.studio?.sizeSet).toBe(true)
  })
})
