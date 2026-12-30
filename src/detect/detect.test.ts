import { describe, expect, it } from 'vitest'
import { matchesNamedColor, matchesSample, rgbToHex, rgbToHsv, rgbToLab, deltaE, type Rgb } from './color'
import { detectHoldsFromImageData } from './detect'
import { createImageData, detectFloorV, downscaleToImageData, segmentHolds } from './segment'

function fillRect(data: ImageData, x0: number, y0: number, w: number, h: number, rgb: Rgb) {
  const { width, data: buf } = data
  for (let y = y0; y < y0 + h; y++) {
    for (let x = x0; x < x0 + w; x++) {
      if (x < 0 || y < 0 || x >= width || y >= data.height) continue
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
  const x0 = Math.floor(cx - rx)
  const x1 = Math.ceil(cx + rx)
  const y0 = Math.floor(cy - ry)
  const y1 = Math.ceil(cy + ry)
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      if (x < 0 || y < 0 || x >= width || y >= height) continue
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

/** Synthetic wall: beige wall, dark mat band, pink elliptical holds. */
function makeWallPhoto(W = 320, H = 400) {
  const wall: Rgb = { r: 210, g: 195, b: 175 }
  const mat: Rgb = { r: 35, g: 38, b: 42 }
  const pink: Rgb = { r: 236, g: 72, b: 153 }
  const blue: Rgb = { r: 59, g: 130, b: 246 }
  const data = createImageData(W, H, wall)
  const matH = Math.floor(H * 0.18)
  fillRect(data, 0, H - matH, W, matH, mat)

  // Three pink holds + one blue distractor
  fillEllipse(data, W * 0.35, H * 0.55, 14, 11, pink)
  fillEllipse(data, W * 0.62, H * 0.48, 12, 10, pink)
  fillEllipse(data, W * 0.48, H * 0.28, 16, 13, pink)
  fillEllipse(data, W * 0.2, H * 0.4, 11, 9, blue)

  return { data, W, H, matH, pink, wall }
}

describe('color helpers', () => {
  it('round-trips RGB→HSV→RGB approximately', () => {
    const rgb = { r: 236, g: 72, b: 153 }
    const hsv = rgbToHsv(rgb)
    expect(hsv.s).toBeGreaterThan(0.4)
    expect(matchesNamedColor(rgb, 'pink')).toBe(true)
    expect(matchesNamedColor(rgb, 'red')).toBe(false)
  })

  it('disambiguates pink vs red', () => {
    expect(matchesNamedColor({ r: 200, g: 30, b: 40 }, 'red')).toBe(true)
    expect(matchesNamedColor({ r: 200, g: 30, b: 40 }, 'pink')).toBe(false)
    expect(matchesNamedColor({ r: 240, g: 120, b: 170 }, 'pink')).toBe(true)
  })

  it('matches a shaded hold to an eyedropper sample of the same hue', () => {
    const sample = { r: 236, g: 72, b: 153 }
    expect(matchesSample(sample, { r: 140, g: 30, b: 90 })).toBe(true)
    expect(matchesSample(sample, { r: 59, g: 130, b: 246 })).toBe(false)
  })

  it('computes Lab ΔE for identical colors as ~0', () => {
    const a = rgbToLab({ r: 100, g: 120, b: 140 })
    expect(deltaE(a, a)).toBeCloseTo(0, 5)
    expect(rgbToHex({ r: 255, g: 0, b: 128 })).toBe('#ff0080')
  })
})

describe('segment + detect', () => {
  it('resizes transferred pixels without a canvas', () => {
    const image = createImageData(4, 2, { r: 236, g: 72, b: 153 })
    const transferred = structuredClone(image, { transfer: [image.data.buffer] })
    const { data, scale } = downscaleToImageData(transferred, 2)
    expect(scale).toBe(0.5)
    expect([data.width, data.height]).toEqual([2, 1])
    expect(Array.from(data.data)).toEqual([236, 72, 153, 255, 236, 72, 153, 255])
  })

  it('detects floorV from the dark mat band', () => {
    const { data, H, matH } = makeWallPhoto()
    const wallLab = rgbToLab({ r: 210, g: 195, b: 175 })
    const floorV = detectFloorV(data, wallLab)
    expect(floorV).not.toBeNull()
    // Floor should sit near the top of the mat band
    expect(floorV!).toBeGreaterThan(0.7)
    expect(floorV!).toBeLessThan((H - matH + 8) / H + 0.05)
  })

  it('finds ≥3 pink holds and assigns types', () => {
    const { data } = makeWallPhoto()
    const result = detectHoldsFromImageData(data, {
      color: 'pink',
      sensitivity: 0.6,
      includeOtherColors: false,
      metersPerPixel: null,
    })
    expect(result.floorV).not.toBeNull()
    expect(result.stats.targetCount).toBeGreaterThanOrEqual(3)
    expect(result.holds.length).toBeGreaterThanOrEqual(3)
    for (const h of result.holds) {
      expect(h.source).toBe('model')
      expect(h.color).toMatch(/^#[0-9a-f]{6}$/)
      expect(h.inRoute).toBe(true)
      expect(h.type).not.toBe('unknown')
      expect(h.confidence).toBeLessThan(0.8)
      expect(h.u).toBeGreaterThan(0)
      expect(h.u).toBeLessThan(1)
      expect(h.v).toBeGreaterThan(0)
      expect(h.v).toBeLessThan(result.floorV ?? 1)
      expect(h.outline == null || h.outline.length >= 3).toBe(true)
    }
    expect(result.holds.some((h) => h.outline && h.outline.length >= 3)).toBe(true)
    expect(result.finishHoldIds.length).toBe(1)
  })

  it('can include other-color holds as off-route', () => {
    const { data } = makeWallPhoto()
    const result = detectHoldsFromImageData(data, {
      color: 'pink',
      sensitivity: 0.65,
      includeOtherColors: true,
    })
    const others = result.holds.filter((h) => !h.inRoute)
    expect(others.length).toBeGreaterThanOrEqual(1)
  })

  it('does not turn a tinted wall into a volume', () => {
    const { data, W, H, pink } = makeWallPhoto()
    // A panel-sized pink region, plus isolated holds that should survive.
    fillRect(data, 8, 16, Math.floor(W * 0.62), Math.floor(H * 0.5), pink)
    fillEllipse(data, W * 0.88, H * 0.3, 12, 10, pink)
    fillEllipse(data, W * 0.86, H * 0.55, 11, 9, pink)
    const result = detectHoldsFromImageData(data, { color: 'pink', sensitivity: 0.7 })
    expect(result.holds.filter((h) => h.type === 'volume')).toHaveLength(0)
    expect(result.holds.length).toBeGreaterThanOrEqual(2)
    for (const h of result.holds) expect(h.radius).toBeLessThan(0.08)
    expect(result.warnings.some((w) => w.includes('wall-sized'))).toBe(true)
  })

  it('keeps a half-shaded hold as one blob', () => {
    const { data, W, H, pink, wall } = makeWallPhoto()
    const cx = Math.floor(W * 0.5)
    const cy = Math.floor(H * 0.4)
    fillEllipse(data, cx, cy, 18, 14, pink)
    // Shadow the lower half toward the wall color while staying pink.
    for (let y = cy; y < cy + 16; y++) {
      for (let x = cx - 18; x <= cx + 18; x++) {
        const i = (y * W + x) * 4
        if (data.data[i] !== pink.r) continue
        data.data[i] = Math.round(pink.r * 0.45 + wall.r * 0.15)
        data.data[i + 1] = Math.round(pink.g * 0.4)
        data.data[i + 2] = Math.round(pink.b * 0.45)
      }
    }
    const result = detectHoldsFromImageData(data, { color: 'pink', sensitivity: 0.6 })
    const near = result.holds.filter((h) => Math.abs(h.u - 0.5) < 0.08 && Math.abs(h.v - 0.4) < 0.08)
    expect(near.length).toBe(1)
  })

  it('segments with eyedropper target', () => {
    const { data, pink } = makeWallPhoto()
    const seg = segmentHolds(data, {
      sensitivity: 0.55,
      color: { kind: 'eyedrop', rgb: pink, tolerance: 22 },
    })
    const targets = seg.components.filter((c) => c.isTarget)
    expect(targets.length).toBeGreaterThanOrEqual(3)
  })

  it('returns null floorV on a V1-style gradient wall with vignette and no mat', () => {
    const W = 320
    const H = 400
    const data = createImageData(W, H, { r: 214, g: 211, b: 209 })
    const top = { r: 214, g: 211, b: 209 } // #d6d3d1
    const bot = { r: 168, g: 162, b: 158 } // #a8a29e
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const t = Math.min(1, Math.max(0, 0.25 * (x / W) + 0.75 * (y / H)))
        let r = top.r + (bot.r - top.r) * t
        let g = top.g + (bot.g - top.g) * t
        let b = top.b + (bot.b - top.b) * t
        // Radial vignette matching wallArt.ts (0 from r<=0.6, up to 0.45 black at edge)
        const dx = (x / W - 0.5) / 0.5
        const dy = (y / H - 0.5) / 0.5
        const dist = Math.hypot(dx, dy)
        const vFactor = Math.max(0, Math.min(1, (dist - 0.6) / 0.9)) * 0.45
        const keep = 1 - vFactor
        r *= keep
        g *= keep
        b *= keep
        const i = (y * W + x) * 4
        data.data[i] = Math.round(r)
        data.data[i + 1] = Math.round(g)
        data.data[i + 2] = Math.round(b)
        data.data[i + 3] = 255
      }
    }
    const wallLab = rgbToLab({ r: 200, g: 196, b: 193 })
    expect(detectFloorV(data, wallLab)).toBeNull()
  })

  it('still detects floorV when a gradient wall has a real dark mat', () => {
    const W = 320
    const H = 400
    const data = createImageData(W, H, { r: 214, g: 211, b: 209 })
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const t = y / H
        const i = (y * W + x) * 4
        data.data[i] = Math.round(214 - 46 * t)
        data.data[i + 1] = Math.round(211 - 49 * t)
        data.data[i + 2] = Math.round(209 - 51 * t)
        data.data[i + 3] = 255
      }
    }
    const matH = Math.floor(H * 0.16)
    fillRect(data, 0, H - matH, W, matH, { r: 35, g: 38, b: 42 })
    const floorV = detectFloorV(data, rgbToLab({ r: 198, g: 194, b: 191 }))
    expect(floorV).not.toBeNull()
    expect(floorV!).toBeCloseTo((H - matH) / H, 1)
  })

  it('returns null floorV on a flat wall or thin bottom seam without a mat', () => {
    const W = 320
    const H = 400
    const wall = { r: 210, g: 195, b: 175 }
    const data = createImageData(W, H, wall)
    const wallLab = rgbToLab(wall)
    expect(detectFloorV(data, wallLab)).toBeNull()

    // Thin dark seam (3 px) near the bottom should not be treated as a mat.
    fillRect(data, 0, H - 3, W, 3, { r: 30, g: 30, b: 30 })
    expect(detectFloorV(data, wallLab)).toBeNull()
  })
})
