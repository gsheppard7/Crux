import { describe, expect, it } from 'vitest'
import { DetectionResultSchema, type DetectedHold } from '../contracts/detection'
import { type Rgb } from './color'
import { classicalDetector } from './detector'
import { groupHoldsIntoRoutes, routeColorDistance } from './routes'
import { createImageData } from './segment'

function fillRect(data: ImageData, x0: number, y0: number, w: number, h: number, rgb: Rgb) {
  const { width, height, data: buf } = data
  for (let y = Math.max(0, y0); y < Math.min(height, y0 + h); y++) {
    for (let x = Math.max(0, x0); x < Math.min(width, x0 + w); x++) {
      const i = (y * width + x) * 4
      buf[i] = rgb.r
      buf[i + 1] = rgb.g
      buf[i + 2] = rgb.b
      buf[i + 3] = 255
    }
  }
}

function fillEllipse(data: ImageData, cx: number, cy: number, rx: number, ry: number, rgb: Rgb) {
  const { width, height, data: buf } = data
  for (let y = Math.max(0, Math.floor(cy - ry)); y <= Math.min(height - 1, Math.ceil(cy + ry)); y++) {
    for (let x = Math.max(0, Math.floor(cx - rx)); x <= Math.min(width - 1, Math.ceil(cx + rx)); x++) {
      const dx = (x - cx) / rx
      const dy = (y - cy) / ry
      if (dx * dx + dy * dy > 1) continue
      const i = (y * width + x) * 4
      buf[i] = rgb.r
      buf[i + 1] = rgb.g
      buf[i + 2] = rgb.b
      buf[i + 3] = 255
    }
  }
}

function makeHold(id: string, u: number, v: number, color: string, score = 0.8): DetectedHold {
  return {
    id,
    center: { u, v },
    radius: 0.03,
    outline: null,
    color,
    score,
    types: [{ type: 'jug', p: 0.5 }],
    facing: null,
    usage: { hand: true, foot: true },
  }
}

describe('classicalDetector (G-003)', () => {
  it('finds holds of multiple colors with NO color input and returns valid RouteProposals', async () => {
    const W = 400
    const H = 500
    const data = createImageData(W, H, { r: 215, g: 205, b: 192 })
    // Add a vertical lighting gradient across the wall to test lighting compensation.
    for (let y = 0; y < H; y++) {
      const dark = (y / H) * 55
      for (let x = 0; x < W; x++) {
        const i = (y * W + x) * 4
        data.data[i] = Math.round(215 - dark)
        data.data[i + 1] = Math.round(205 - dark)
        data.data[i + 2] = Math.round(192 - dark)
      }
    }
    // Dark crash mat at bottom.
    const matH = 75
    fillRect(data, 0, H - matH, W, matH, { r: 30, g: 32, b: 36 })

    const pink: Rgb = { r: 235, g: 60, b: 145 }
    const blue: Rgb = { r: 45, g: 120, b: 240 }
    // Pink route
    fillEllipse(data, 120, 340, 16, 13, pink)
    fillEllipse(data, 140, 230, 15, 12, pink)
    fillEllipse(data, 115, 120, 17, 13, pink)
    // Blue route
    fillEllipse(data, 290, 330, 15, 12, blue)
    fillEllipse(data, 275, 210, 16, 12, blue)
    fillEllipse(data, 295, 100, 15, 12, blue)

    const res = await classicalDetector.detect(data, { color: null, sensitivity: 0.55 })
    expect(DetectionResultSchema.safeParse(res).success).toBe(true)
    expect(res.detectorId).toBe('classical-v1')
    expect(res.wall.floorV).not.toBeNull()
    expect(res.holds.length).toBeGreaterThanOrEqual(6)
    expect(res.routes.length).toBeGreaterThanOrEqual(2)
    // Every route proposal has valid start/finish members.
    for (const r of res.routes) {
      expect(r.holdIds.length).toBeGreaterThanOrEqual(2)
      expect(r.finishIds.length).toBeGreaterThanOrEqual(1)
      expect(r.startIds.every((id) => r.holdIds.includes(id))).toBe(true)
      expect(r.finishIds.every((id) => r.holdIds.includes(id))).toBe(true)
    }
  })

  it('handles a 2400 px wide synthetic photo well under 1 second', async () => {
    const W = 2400
    const H = 1800
    const data = createImageData(W, H, { r: 205, g: 195, b: 185 })
    fillEllipse(data, 700, 600, 65, 50, { r: 230, g: 70, b: 40 })
    fillEllipse(data, 1500, 900, 70, 55, { r: 40, g: 140, b: 235 })
    const res = await classicalDetector.detect(data, { color: null, sensitivity: 0.55 })
    expect(DetectionResultSchema.safeParse(res).success).toBe(true)
    expect(res.holds.length).toBeGreaterThanOrEqual(2)
    expect(res.ms).toBeLessThan(1000)
  })
})

describe('route grouping (G-005)', () => {
  it('splits two same-color problems separated by a clear horizontal gap', () => {
    const holds: DetectedHold[] = [
      makeHold('l1', 0.15, 0.7, '#ec4899'),
      makeHold('l2', 0.2, 0.5, '#ec4899'),
      makeHold('l3', 0.18, 0.25, '#ec4899'),
      makeHold('r1', 0.8, 0.72, '#ec4899'),
      makeHold('r2', 0.84, 0.48, '#ec4899'),
      makeHold('r3', 0.82, 0.22, '#ec4899'),
    ]
    const routes = groupHoldsIntoRoutes(holds, { floorV: 0.9 })
    expect(routes).toHaveLength(2)
    expect(routes[0]!.holdIds).toHaveLength(3)
    expect(routes[1]!.holdIds).toHaveLength(3)
    expect(routes[0]!.finishIds.length).toBe(1)
    expect(routes[0]!.startIds.length).toBeGreaterThanOrEqual(1)
  })

  it('keeps similar distinct hues separate (e.g. orange vs red)', () => {
    const holds: DetectedHold[] = [
      makeHold('o1', 0.3, 0.7, '#f97316'),
      makeHold('o2', 0.35, 0.5, '#f97316'),
      makeHold('o3', 0.32, 0.3, '#f97316'),
      makeHold('r1', 0.55, 0.7, '#dc2626'),
      makeHold('r2', 0.6, 0.5, '#dc2626'),
      makeHold('r3', 0.58, 0.3, '#dc2626'),
    ]
    const routes = groupHoldsIntoRoutes(holds, { floorV: 0.9 })
    expect(routes.length).toBeGreaterThanOrEqual(2)
  })

  it('returns consistent deterministic distances between chromatic and achromatic colors', () => {
    const white = { L: 95, a: 0, b: 0 }
    const black = { L: 10, a: 0, b: 0 }
    const blue = { L: 45, a: 10, b: -50 }
    expect(routeColorDistance(white, black)).toBeGreaterThan(60)
    expect(routeColorDistance(white, blue)).toBeGreaterThan(40)
  })
})
