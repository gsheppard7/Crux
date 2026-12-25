import { describe, expect, it } from 'vitest'
import { COLOR_NAMES, DetectionResultSchema, type DetectionResult, type HoldDetector } from '../contracts/detection'
import { NAMED_COLORS } from '../detect/color'
import { detectHoldsFromImageData } from '../detect/detect'
import { createImageData } from '../detect/segment'
import type { Hold } from '../model/schema'
import { classicalDetector } from './classicalDetector'
import { detectionToHolds } from './detectionToHolds'
import { runDetector } from './runDetector'

type Rgb = { r: number; g: number; b: number }
const PINK = { r: 236, g: 72, b: 153 }
const BLUE = { r: 59, g: 130, b: 246 }

/** Beige wall, dark mat, pink holds of several shapes and sizes, two blue ones. */
function wallPhoto(): ImageData {
  const W = 480
  const H = 640
  const img = createImageData(W, H, { r: 210, g: 195, b: 175 })
  const paint = (test: (x: number, y: number) => boolean, c: Rgb) => {
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) {
        if (!test(x, y)) continue
        const i = (y * W + x) * 4
        img.data[i] = c.r
        img.data[i + 1] = c.g
        img.data[i + 2] = c.b
      }
  }
  const ellipse = (cx: number, cy: number, rx: number, ry: number, c: Rgb) =>
    paint((x, y) => ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 <= 1, c)
  paint((_x, y) => y >= H * 0.85, { r: 35, g: 38, b: 42 })
  ellipse(150, 430, 20, 16, PINK)
  ellipse(260, 400, 34, 9, PINK)
  ellipse(200, 290, 9, 28, PINK)
  ellipse(330, 210, 45, 40, PINK)
  ellipse(240, 90, 24, 20, PINK)
  ellipse(300, 480, 5, 5, PINK)
  ellipse(90, 200, 16, 14, BLUE)
  ellipse(400, 330, 22, 12, BLUE)
  return img
}

const valid = (): DetectionResult => ({
  detectorId: 'fake',
  holds: ['a', 'b'].map((id, i) => ({
    id,
    center: { u: 0.5, v: 0.2 + 0.5 * i },
    radius: 0.02,
    outline: null,
    color: null,
    score: 0.9,
    types: [{ type: 'jug' as const, p: 0.7 }],
    facing: null,
    usage: { hand: true, foot: true },
  })),
  routes: [{ id: 'r', color: null, holdIds: ['a', 'b'], startIds: ['b'], finishIds: ['a'], confidence: 0.8 }],
  wall: { floorV: null, angleDeg: null, metersPerPixel: null, homography: null },
  warnings: [],
  ms: 1,
})

describe('detection contract', () => {
  it('accepts a valid result and rejects broken references', () => {
    expect(DetectionResultSchema.safeParse(valid()).success).toBe(true)
    const missing = valid()
    missing.routes[0].holdIds.push('ghost')
    expect(DetectionResultSchema.safeParse(missing).success).toBe(false)
    const outside = valid()
    outside.routes[0].holdIds = ['a']
    expect(DetectionResultSchema.safeParse(outside).success).toBe(false)
    const twice = valid()
    twice.holds[1].id = 'a'
    expect(DetectionResultSchema.safeParse(twice).success).toBe(false)
  })

  it('names the same colors as the picker', () => {
    expect([...COLOR_NAMES].sort()).toEqual(NAMED_COLORS.map((c) => c.name).sort())
  })

  it('refuses invalid output from a detector', async () => {
    const bad: HoldDetector = { id: 'bad', detect: async () => ({ ...valid(), holds: [] }) }
    await expect(runDetector(bad, wallPhoto(), { color: 'pink' })).rejects.toThrow(/"bad" returned an invalid result/)
  })
})

describe('classical detector through the contract', () => {
  it.each([
    ['named color', { color: 'pink' as const, sensitivity: 0.6 }],
    ['other colors and scale', { color: 'pink' as const, includeOtherColors: true, metersPerPixel: 0.007 }],
    ['eyedropper', { color: { rgb: BLUE, tolerance: 18 } }],
    ['no matches', { color: 'green' as const }],
  ])('gives the same route as calling it directly: %s', async (_name, request) => {
    const direct = detectHoldsFromImageData(wallPhoto(), request)
    const result = await runDetector(classicalDetector, wallPhoto(), request)
    const viaContract = detectionToHolds(result)
    const strip = (holds: Hold[]) => holds.map((h) => ({ ...h, id: '' }))
    const labels = (holds: Hold[], ids: string[]) => ids.map((id) => holds.find((h) => h.id === id)?.label)

    expect(strip(viaContract.holds)).toEqual(strip(direct.holds))
    expect(labels(viaContract.holds, viaContract.startHoldIds)).toEqual(labels(direct.holds, direct.startHoldIds))
    expect(labels(viaContract.holds, viaContract.finishHoldIds)).toEqual(labels(direct.holds, direct.finishHoldIds))
    expect(result.wall.floorV).toBe(direct.floorV)
    expect(result.warnings).toEqual(direct.warnings)
    if (request.color !== 'green') expect(viaContract.holds.length).toBeGreaterThan(1)
  })

  it('asks for a color instead of guessing', async () => {
    const result = await runDetector(classicalDetector, wallPhoto(), { color: null })
    expect(result.holds).toEqual([])
    expect(result.warnings[0]).toMatch(/color/)
  })
})
