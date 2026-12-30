import { describe, expect, it } from 'vitest'
import { DetectionResultSchema, type DetectedHold } from '../contracts/detection'
import { type Rgb } from './color'
import { buildLocalBackgroundLab, classicalDetector } from './detector'
import { buildSyntheticFixtures } from './fixtures/synthetic'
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
  it('bilinearly interpolates the b* wall background using i01 (not i11)', () => {
    const W = 4
    const H = 4
    const n = W * H
    const L = new Float32Array(n)
    const A = new Float32Array(n)
    const B = new Float32Array(n)
    // Distinct cell medians on a 2x2 grid: (0,0)=10, (1,0)=20, (0,1)=30, (1,1)=80.
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const val = y < 2 ? (x < 2 ? 10 : 20) : (x < 2 ? 30 : 80)
        const i = y * W + x
        L[i] = val
        A[i] = val
        B[i] = val
      }
    }
    const { bgL, bgA, bgB } = buildLocalBackgroundLab(L, A, B, W, H, 2, 2)
    expect(Array.from(bgA)).toEqual(Array.from(bgL))
    expect(Array.from(bgB)).toEqual(Array.from(bgL))
    // Interior pixel (1,2): fx=0.25, fy=0.75 => 0.1875*10 + 0.0625*20 + 0.5625*30 + 0.1875*80 = 35.
    expect(bgB[2 * W + 1]).toBeCloseTo(35, 5)
    // Bottom-left pixel (0,3): fx=-0.25 (tx=0), fy=1.25 (y0=1,y1=1) => 30 (using gB[i11] gave 42.5).
    expect(bgB[3 * W + 0]).toBeCloseTo(30, 5)
    // Opt-in legacy flag reproduces the pre-Repair-5 typo for reproducible baseline comparison.
    const preFix = buildLocalBackgroundLab(L, A, B, W, H, 2, 2, true)
    expect(preFix.bgB[2 * W + 1]).toBeCloseTo(63.125, 5)
    expect(preFix.bgB[3 * W + 0]).toBeCloseTo(42.5, 5)
  })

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

  it('splits crossing same-color routes without a horizontal gap and lowers confidence', () => {
    const routeA: DetectedHold[] = [
      makeHold('pa1', 0.28, 0.78, '#ec4899'),
      makeHold('pa2', 0.39, 0.61, '#ec4899'),
      makeHold('pa3', 0.54, 0.45, '#ec4899'),
      makeHold('pa4', 0.62, 0.28, '#ec4899'),
      makeHold('pa5', 0.7, 0.14, '#ec4899'),
    ]
    const routeB: DetectedHold[] = [
      makeHold('pb1', 0.68, 0.76, '#ec4899'),
      makeHold('pb2', 0.58, 0.59, '#ec4899'),
      makeHold('pb3', 0.42, 0.43, '#ec4899'),
      makeHold('pb4', 0.34, 0.26, '#ec4899'),
      makeHold('pb5', 0.28, 0.12, '#ec4899'),
    ]
    const combined = [...routeA, ...routeB]
    const routes = groupHoldsIntoRoutes(combined, { floorV: 0.88 })
    const reversed = groupHoldsIntoRoutes([...combined].reverse(), { floorV: 0.88 })
    const singleBaseline = groupHoldsIntoRoutes(routeA, { floorV: 0.88 })

    expect(routes).toHaveLength(2)
    expect(routes).toEqual(reversed)
    expect(routes.map((r) => r.id)).toEqual(['route-1', 'route-2'])

    const memberSets = routes.map((r) => [...r.holdIds].sort())
    expect(memberSets).toContainEqual(['pa1', 'pa2', 'pa3', 'pa4', 'pa5'])
    expect(memberSets).toContainEqual(['pb1', 'pb2', 'pb3', 'pb4', 'pb5'])

    for (const r of routes) {
      expect(r.confidence).toBeLessThan(singleBaseline[0]!.confidence)
      expect(r.startIds.every((id) => r.holdIds.includes(id))).toBe(true)
      expect(r.finishIds.every((id) => r.holdIds.includes(id))).toBe(true)
    }
    const routeAProp = routes.find((r) => r.holdIds.includes('pa5'))!
    const routeBProp = routes.find((r) => r.holdIds.includes('pb5'))!
    expect(routeAProp.finishIds).toEqual(['pa5'])
    expect(routeBProp.finishIds).toEqual(['pb5'])
  })

  it('splits closely spaced parallel same-color routes below horizontalSplitGap', () => {
    const holds: DetectedHold[] = [
      makeHold('l1', 0.35, 0.8, '#22c55e'),
      makeHold('l2', 0.35, 0.62, '#22c55e'),
      makeHold('l3', 0.35, 0.44, '#22c55e'),
      makeHold('l4', 0.35, 0.26, '#22c55e'),
      makeHold('l5', 0.35, 0.12, '#22c55e'),
      makeHold('r1', 0.57, 0.78, '#22c55e'),
      makeHold('r2', 0.57, 0.6, '#22c55e'),
      makeHold('r3', 0.57, 0.42, '#22c55e'),
      makeHold('r4', 0.57, 0.24, '#22c55e'),
      makeHold('r5', 0.57, 0.14, '#22c55e'),
    ]
    const routes = groupHoldsIntoRoutes(holds, { floorV: 0.9 })
    expect(routes).toHaveLength(2)
    const memberSets = routes.map((r) => [...r.holdIds].sort())
    expect(memberSets).toContainEqual(['l1', 'l2', 'l3', 'l4', 'l5'])
    expect(memberSets).toContainEqual(['r1', 'r2', 'r3', 'r4', 'r5'])
  })

  it('keeps a single wide-start route converging to one finish together', () => {
    const holds: DetectedHold[] = [
      makeHold('s1', 0.25, 0.8, '#3b82f6'),
      makeHold('s2', 0.65, 0.78, '#3b82f6'),
      makeHold('m1', 0.45, 0.6, '#3b82f6'),
      makeHold('m2', 0.45, 0.45, '#3b82f6'),
      makeHold('m3', 0.45, 0.3, '#3b82f6'),
      makeHold('f1', 0.45, 0.15, '#3b82f6'),
    ]
    const routes = groupHoldsIntoRoutes(holds, { floorV: 0.9 })
    expect(routes).toHaveLength(1)
    expect(routes[0]!.holdIds).toHaveLength(6)
  })

  it('produces deterministic proposals with valid endpoints on all synthetic fixtures (hues, lighting, perspective, overlap)', async () => {
    const fixtures = buildSyntheticFixtures()
    for (const fx of fixtures) {
      const r1 = await classicalDetector.detect(fx.image, fx.request)
      const r2 = await classicalDetector.detect(fx.image, fx.request)
      expect(DetectionResultSchema.safeParse(r1).success).toBe(true)
      expect(r1.routes).toEqual(r2.routes)
      r1.routes.forEach((p, idx) => {
        expect(p.id).toBe(`route-${idx + 1}`)
        expect(p.startIds.every((id) => p.holdIds.includes(id))).toBe(true)
        expect(p.finishIds.every((id) => p.holdIds.includes(id))).toBe(true)
      })
    }

    const byId = new Map(fixtures.map((f) => [f.photo.id, f]))
    const hueRes = await classicalDetector.detect(byId.get('syn-ambig-similar-hues')!.image, { color: null, sensitivity: 0.55 })
    expect(hueRes.routes).toHaveLength(3)

    const litRes = await classicalDetector.detect(byId.get('syn-ambig-shaded-lit')!.image, { color: null, sensitivity: 0.55 })
    expect(litRes.routes).toHaveLength(2)

    const perspRes = await classicalDetector.detect(byId.get('syn-perspective-warp')!.image, { color: null, sensitivity: 0.55 })
    expect(perspRes.routes).toHaveLength(2)

    const overlapDiffRes = await classicalDetector.detect(byId.get('syn-overlap-diff-color')!.image, { color: null, sensitivity: 0.55 })
    expect(overlapDiffRes.routes).toHaveLength(2)

    const overlapSameRes = await classicalDetector.detect(byId.get('syn-overlap-same-color')!.image, { color: null, sensitivity: 0.55 })
    expect(overlapSameRes.routes).toHaveLength(2)
    expect(overlapSameRes.routes[0]!.holdIds).toHaveLength(5)
    expect(overlapSameRes.routes[1]!.holdIds).toHaveLength(5)
  })
})

describe('multi-scale detection', () => {
  it('separates touching colors and skips tiny neutral bolt holes', async () => {
    const image = createImageData(960, 640, { r: 174, g: 174, b: 174 })
    fillEllipse(image, 350, 240, 11, 10, { r: 215, g: 30, b: 35 })
    fillEllipse(image, 372, 240, 11, 10, { r: 30, g: 85, b: 225 })
    fillEllipse(image, 600, 240, 2, 2, { r: 15, g: 15, b: 15 })
    const result = await classicalDetector.detect(image, { color: null })
    expect(result.holds).toHaveLength(2)
    const xs = result.holds.map(h => h.center.u * image.width)
    expect(Math.abs(Math.min(...xs) - 350)).toBeLessThan(2)
    expect(Math.abs(Math.max(...xs) - 372)).toBeLessThan(2)
  })

  it('recovers a low-contrast requested chip with or without the other colors, without duplicating holds', async () => {
    const image = createImageData(480, 600, { r: 204, g: 127, b: 165 })
    fillRect(image, 110, 120, 4, 4, { r: 215, g: 140, b: 175 })
    fillEllipse(image, 200, 345, 24, 19, { r: 40, g: 100, b: 225 })
    const all = await classicalDetector.detect(image, { color: null })
    expect(all.holds).toHaveLength(1)
    for (const color of ['pink', { rgb: { r: 215, g: 140, b: 175 } }] as const) {
      const only = await classicalDetector.detect(image, { color })
      const both = await classicalDetector.detect(image, { color, includeOtherColors: true })
      expect(only.holds).toHaveLength(1)
      expect(only.holds[0].center.u).toBeCloseTo(112 / 480, 2)
      expect(both.holds).toEqual([...all.holds, ...only.holds])
    }
  })
})
