import { hexToRgb, rgbToHex, type Rgb } from '../color'
import {
  PhotoLabelSchema,
  type BenchmarkCase,
  type EvalPoint,
  type HoldLabel,
  type PhotoLabel,
} from '../metrics'
import { createImageData } from '../segment'
import { applyHomography, computeHomography4Pt, type Point2D } from '../wall'

const DEFAULT_W = 480
const DEFAULT_H = 600
const WALL_BASE: Rgb = { r: 210, g: 198, b: 184 }
const MAT_RGB: Rgb = { r: 30, g: 32, b: 38 }
const SEAM_RGB: Rgb = { r: 158, g: 146, b: 132 }
const BOLT_RGB: Rgb = { r: 120, g: 112, b: 102 }

function clampByte(v: number): number {
  return Math.max(0, Math.min(255, Math.round(v)))
}

function scaleRgb(rgb: Rgb, factor: number): Rgb {
  return {
    r: clampByte(rgb.r * factor),
    g: clampByte(rgb.g * factor),
    b: clampByte(rgb.b * factor),
  }
}

function setPixel(image: ImageData, x: number, y: number, rgb: Rgb): void {
  if (x < 0 || y < 0 || x >= image.width || y >= image.height) return
  const i = (y * image.width + x) * 4
  image.data[i] = rgb.r
  image.data[i + 1] = rgb.g
  image.data[i + 2] = rgb.b
  image.data[i + 3] = 255
}

function fillWallAndMat(
  image: ImageData,
  floorV: number | null,
  lightAt: (u: number, v: number) => number = () => 1,
): void {
  const { width: W, height: H } = image
  const matY = floorV == null ? H : Math.floor(floorV * H)
  for (let y = 0; y < H; y++) {
    const v = (y + 0.5) / H
    const isMat = y >= matY
    for (let x = 0; x < W; x++) {
      const u = (x + 0.5) / W
      const f = lightAt(u, v)
      setPixel(image, x, y, scaleRgb(isMat ? MAT_RGB : WALL_BASE, isMat ? 1 : f))
    }
  }
}

function fillEllipse(
  image: ImageData,
  u: number,
  v: number,
  rxFracW: number,
  ryFracW: number,
  rgb: Rgb,
  lightAt: (u: number, v: number) => number = () => 1,
): void {
  const { width: W, height: H } = image
  const cx = u * W
  const cy = v * H
  const rx = rxFracW * W
  const ry = ryFracW * W
  const x0 = Math.max(0, Math.floor(cx - rx))
  const x1 = Math.min(W - 1, Math.ceil(cx + rx))
  const y0 = Math.max(0, Math.floor(cy - ry))
  const y1 = Math.min(H - 1, Math.ceil(cy + ry))
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const dx = (x + 0.5 - cx) / rx
      const dy = (y + 0.5 - cy) / ry
      if (dx * dx + dy * dy > 1) continue
      const f = lightAt((x + 0.5) / W, (y + 0.5) / H)
      setPixel(image, x, y, scaleRgb(rgb, f))
    }
  }
}

function pointInPolygon(x: number, y: number, poly: readonly Point2D[]): boolean {
  let inside = false
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const pi = poly[i]!
    const pj = poly[j]!
    const hit =
      pi.y > y !== pj.y > y && x < ((pj.x - pi.x) * (y - pi.y)) / (pj.y - pi.y) + pi.x
    if (hit) inside = !inside
  }
  return inside
}

function fillPolygon(image: ImageData, polyNorm: readonly EvalPoint[], rgb: Rgb): void {
  const { width: W, height: H } = image
  const pts = polyNorm.map((p) => ({ x: p.u * W, y: p.v * H }))
  let minX = W
  let maxX = 0
  let minY = H
  let maxY = 0
  for (const p of pts) {
    if (p.x < minX) minX = p.x
    if (p.x > maxX) maxX = p.x
    if (p.y < minY) minY = p.y
    if (p.y > maxY) maxY = p.y
  }
  for (let y = Math.max(0, Math.floor(minY)); y <= Math.min(H - 1, Math.ceil(maxY)); y++) {
    for (let x = Math.max(0, Math.floor(minX)); x <= Math.min(W - 1, Math.ceil(maxX)); x++) {
      if (pointInPolygon(x + 0.5, y + 0.5, pts)) {
        setPixel(image, x, y, rgb)
      }
    }
  }
}

function drawLine(image: ImageData, a: EvalPoint, b: EvalPoint, rgb: Rgb, thickness = 1): void {
  const { width: W, height: H } = image
  const x0 = a.u * W
  const y0 = a.v * H
  const x1 = b.u * W
  const y1 = b.v * H
  const steps = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0)))
  const r = Math.max(0, Math.floor((thickness - 1) / 2))
  for (let s = 0; s <= steps; s++) {
    const t = s / steps
    const cx = Math.round(x0 + (x1 - x0) * t)
    const cy = Math.round(y0 + (y1 - y0) * t)
    for (let dy = -r; dy <= r; dy++) {
      for (let dx = -r; dx <= r; dx++) {
        setPixel(image, cx + dx, cy + dy, rgb)
      }
    }
  }
}

function makeHoldLabel(
  id: string,
  u: number,
  v: number,
  radius: number,
  routeId: string,
  color: string,
  opts: Partial<Pick<HoldLabel, 'type' | 'isStart' | 'isFinish' | 'outline' | 'facingDeg'>> = {},
): HoldLabel {
  return {
    id,
    center: { u, v },
    radius,
    outline: opts.outline ?? null,
    type: opts.type ?? 'jug',
    facingDeg: opts.facingDeg ?? 0,
    routeId,
    isStart: opts.isStart ?? false,
    isFinish: opts.isFinish ?? false,
    color: color.toLowerCase(),
  }
}

function buildValidatedPhoto(photo: PhotoLabel): PhotoLabel {
  return PhotoLabelSchema.parse(photo)
}

/**
 * 1. Ambiguous similar hues: red, orange, and pink routes interleaved on one wall.
 * Exercises hue separation in both color-hinted legacy detection and Lab clustering.
 */
function buildSimilarHuesCase(): BenchmarkCase {
  const W = DEFAULT_W
  const H = DEFAULT_H
  const floorV = 0.88
  const image = createImageData(W, H, WALL_BASE)
  fillWallAndMat(image, floorV)

  const redHex = '#dc2626'
  const orangeHex = '#f97316'
  const pinkHex = '#ec4899'

  const specs: { id: string; u: number; v: number; r: number; route: string; color: string; start?: boolean; finish?: boolean }[] = [
    // Red route (5 holds, 2 starts, 1 finish)
    { id: 'r1', u: 0.22, v: 0.76, r: 0.042, route: 'r-red', color: redHex, start: true },
    { id: 'r2', u: 0.34, v: 0.74, r: 0.038, route: 'r-red', color: redHex, start: true },
    { id: 'r3', u: 0.28, v: 0.56, r: 0.04, route: 'r-red', color: redHex },
    { id: 'r4', u: 0.42, v: 0.37, r: 0.04, route: 'r-red', color: redHex },
    { id: 'r5', u: 0.32, v: 0.17, r: 0.044, route: 'r-red', color: redHex, finish: true },
    // Orange route (5 holds, interleaved with red)
    { id: 'o1', u: 0.48, v: 0.75, r: 0.042, route: 'r-orange', color: orangeHex, start: true },
    { id: 'o2', u: 0.44, v: 0.58, r: 0.038, route: 'r-orange', color: orangeHex },
    { id: 'o3', u: 0.56, v: 0.44, r: 0.04, route: 'r-orange', color: orangeHex },
    { id: 'o4', u: 0.5, v: 0.29, r: 0.039, route: 'r-orange', color: orangeHex },
    { id: 'o5', u: 0.6, v: 0.15, r: 0.042, route: 'r-orange', color: orangeHex, finish: true },
    // Pink route (4 holds, adjacent warm hue)
    { id: 'p1', u: 0.72, v: 0.73, r: 0.042, route: 'r-pink', color: pinkHex, start: true },
    { id: 'p2', u: 0.66, v: 0.53, r: 0.04, route: 'r-pink', color: pinkHex },
    { id: 'p3', u: 0.76, v: 0.34, r: 0.039, route: 'r-pink', color: pinkHex },
    { id: 'p4', u: 0.74, v: 0.18, r: 0.043, route: 'r-pink', color: pinkHex, finish: true },
  ]

  const holds: HoldLabel[] = []
  for (const s of specs) {
    fillEllipse(image, s.u, s.v, s.r, s.r, hexToRgb(s.color))
    holds.push(makeHoldLabel(s.id, s.u, s.v, s.r, s.route, s.color, { isStart: s.start, isFinish: s.finish }))
  }

  const photo = buildValidatedPhoto({
    id: 'syn-ambig-similar-hues',
    imagePath: 'synthetic/syn-ambig-similar-hues.png',
    width: W,
    height: H,
    gym: 'Syn Hue Lab',
    split: 'tune',
    lighting: 'even',
    wallAngleDeg: 0,
    knownMeasurement: null,
    targetColor: 'red',
    holds,
    notes: 'Synthetic fixture: interleaved warm hues (red #dc2626, orange #f97316, pink #ec4899).',
  })

  return { photo, image, request: { color: null, sensitivity: 0.55 } }
}

/**
 * 2. Shaded and lit holds of one route under strong directional lighting.
 * Upper-left spotlight vs lower-right deep shadow hits both wall and holds.
 */
function buildShadedLitCase(): BenchmarkCase {
  const W = DEFAULT_W
  const H = DEFAULT_H
  const floorV = 0.87
  // Strong deterministic diagonal illumination gradient: 1.08 top-left -> 0.40 bottom-right.
  const lightAt = (u: number, v: number) => 1.08 - 0.68 * (0.55 * u + 0.45 * v)

  const image = createImageData(W, H, WALL_BASE)
  fillWallAndMat(image, floorV, lightAt)

  const blueHex = '#2563eb'
  const yellowHex = '#eab308'

  const specs: { id: string; u: number; v: number; r: number; route: string; color: string; start?: boolean; finish?: boolean }[] = [
    // Blue route spanning lit upper-left to shaded lower-right
    { id: 'b1', u: 0.72, v: 0.76, r: 0.044, route: 'r-blue', color: blueHex, start: true },
    { id: 'b2', u: 0.58, v: 0.64, r: 0.04, route: 'r-blue', color: blueHex },
    { id: 'b3', u: 0.45, v: 0.5, r: 0.04, route: 'r-blue', color: blueHex },
    { id: 'b4', u: 0.34, v: 0.36, r: 0.042, route: 'r-blue', color: blueHex },
    { id: 'b5', u: 0.2, v: 0.22, r: 0.044, route: 'r-blue', color: blueHex, finish: true },
    // Yellow route spanning lit upper-middle to shaded right
    { id: 'y1', u: 0.82, v: 0.62, r: 0.042, route: 'r-yellow', color: yellowHex, start: true },
    { id: 'y2', u: 0.68, v: 0.46, r: 0.04, route: 'r-yellow', color: yellowHex },
    { id: 'y3', u: 0.54, v: 0.28, r: 0.041, route: 'r-yellow', color: yellowHex },
    { id: 'y4', u: 0.42, v: 0.14, r: 0.043, route: 'r-yellow', color: yellowHex, finish: true },
  ]

  const holds: HoldLabel[] = []
  for (const s of specs) {
    const baseRgb = hexToRgb(s.color)
    fillEllipse(image, s.u, s.v, s.r, s.r, baseRgb, lightAt)
    // Store the shaded center RGB as hold label color hint while routes share one physical hue.
    const shaded = rgbToHex(scaleRgb(baseRgb, lightAt(s.u, s.v)))
    holds.push(makeHoldLabel(s.id, s.u, s.v, s.r, s.route, shaded, { isStart: s.start, isFinish: s.finish }))
  }

  const photo = buildValidatedPhoto({
    id: 'syn-ambig-shaded-lit',
    imagePath: 'synthetic/syn-ambig-shaded-lit.png',
    width: W,
    height: H,
    gym: 'Syn Light Lab',
    split: 'tune',
    lighting: 'directional-shadow',
    wallAngleDeg: 0,
    knownMeasurement: null,
    targetColor: 'blue',
    holds,
    notes: 'Synthetic fixture: strong diagonal lighting (1.08 top-left to 0.40 bottom-right) shading holds within each route.',
  })

  return { photo, image, request: { color: null, sensitivity: 0.55 } }
}

/**
 * 3. Perspective-warped wall rendered with a known 4-point homography.
 * Panel seams, bolt grid dots, and hold outlines are all foreshortened toward the top.
 */
function buildPerspectiveWarpCase(): BenchmarkCase {
  const W = DEFAULT_W
  const H = DEFAULT_H
  const floorV = 0.89
  const image = createImageData(W, H, WALL_BASE)
  fillWallAndMat(image, floorV)

  const frontal: [Point2D, Point2D, Point2D, Point2D] = [
    { x: 0, y: 0 },
    { x: 1, y: 0 },
    { x: 1, y: 1 },
    { x: 0, y: 1 },
  ]
  const warped: [Point2D, Point2D, Point2D, Point2D] = [
    { x: 0.24, y: 0.1 },
    { x: 0.78, y: 0.12 },
    { x: 0.94, y: 0.87 },
    { x: 0.06, y: 0.86 },
  ]
  const homography = computeHomography4Pt(frontal, warped)
  if (!homography) throw new Error('Failed to construct synthetic perspective homography')

  const project = (fx: number, fy: number): EvalPoint => {
    const pt = applyHomography(homography, { x: fx, y: fy })
    if (!pt) throw new Error('Synthetic homography projection became degenerate')
    return {
      u: Math.max(0, Math.min(1, pt.x)),
      v: Math.max(0, Math.min(1, pt.y)),
    }
  }

  // Draw warped plywood panel seams.
  for (const s of [0, 0.25, 0.5, 0.75, 1]) {
    drawLine(image, project(s, 0), project(s, 1), SEAM_RGB, 2)
    drawLine(image, project(0, s), project(1, s), SEAM_RGB, 2)
  }
  // Subtle T-nut bolt holes.
  for (let gx = 1; gx <= 7; gx++) {
    for (let gy = 1; gy <= 7; gy++) {
      const pt = project(gx / 8, gy / 8)
      fillEllipse(image, pt.u, pt.v, 0.004, 0.004, BOLT_RGB)
    }
  }

  const greenHex = '#16a34a'
  const purpleHex = '#7c3aed'
  const specs: { id: string; fx: number; fy: number; fr: number; route: string; color: string; start?: boolean; finish?: boolean }[] = [
    // Green route in frontal wall coords
    { id: 'g1', fx: 0.22, fy: 0.84, fr: 0.052, route: 'r-green', color: greenHex, start: true },
    { id: 'g2', fx: 0.34, fy: 0.66, fr: 0.05, route: 'r-green', color: greenHex },
    { id: 'g3', fx: 0.24, fy: 0.45, fr: 0.05, route: 'r-green', color: greenHex },
    { id: 'g4', fx: 0.42, fy: 0.27, fr: 0.052, route: 'r-green', color: greenHex },
    { id: 'g5', fx: 0.3, fy: 0.1, fr: 0.055, route: 'r-green', color: greenHex, finish: true },
    // Purple route in frontal wall coords
    { id: 'v1', fx: 0.74, fy: 0.82, fr: 0.052, route: 'r-purple', color: purpleHex, start: true },
    { id: 'v2', fx: 0.62, fy: 0.58, fr: 0.05, route: 'r-purple', color: purpleHex },
    { id: 'v3', fx: 0.76, fy: 0.34, fr: 0.05, route: 'r-purple', color: purpleHex },
    { id: 'v4', fx: 0.64, fy: 0.12, fr: 0.055, route: 'r-purple', color: purpleHex, finish: true },
  ]

  const holds: HoldLabel[] = []
  const outlineSides = 20
  for (const s of specs) {
    const outline: EvalPoint[] = []
    let sumU = 0
    let sumV = 0
    for (let k = 0; k < outlineSides; k++) {
      const ang = (k / outlineSides) * Math.PI * 2
      const p = project(s.fx + Math.cos(ang) * s.fr, s.fy + Math.sin(ang) * s.fr * (W / H))
      outline.push(p)
      sumU += p.u
      sumV += p.v
    }
    const cu = sumU / outlineSides
    const cv = sumV / outlineSides
    let maxDu = 0.01
    for (const p of outline) {
      const du = Math.abs(p.u - cu)
      if (du > maxDu) maxDu = du
    }
    fillPolygon(image, outline, hexToRgb(s.color))
    holds.push(
      makeHoldLabel(s.id, cu, cv, maxDu, s.route, s.color, {
        outline,
        isStart: s.start,
        isFinish: s.finish,
      }),
    )
  }

  const photo = buildValidatedPhoto({
    id: 'syn-perspective-warp',
    imagePath: 'synthetic/syn-perspective-warp.png',
    width: W,
    height: H,
    gym: 'Syn Persp Lab',
    split: 'holdout',
    lighting: 'even',
    wallAngleDeg: 20,
    knownMeasurement: null,
    targetColor: 'green',
    holds,
    notes: 'Synthetic fixture: 4-pt perspective-warped wall with seams, bolt dots, and foreshortened polygon hold outlines.',
  })

  return { photo, image, request: { color: null, sensitivity: 0.55 } }
}

/**
 * 4. Overlapping routes of different colors crossing paths directly.
 * Tests whether color-based grouping separates crossing trajectories without mixing holds.
 */
function buildOverlapDiffColorCase(): BenchmarkCase {
  const W = DEFAULT_W
  const H = DEFAULT_H
  const floorV = 0.88
  const image = createImageData(W, H, WALL_BASE)
  fillWallAndMat(image, floorV)

  const tealHex = '#0d9488'
  const purpleHex = '#9333ea'

  const specs: { id: string; u: number; v: number; r: number; route: string; color: string; start?: boolean; finish?: boolean }[] = [
    // Teal route diagonal: bottom-left -> top-right
    { id: 't1', u: 0.24, v: 0.77, r: 0.042, route: 'r-teal', color: tealHex, start: true },
    { id: 't2', u: 0.36, v: 0.61, r: 0.04, route: 'r-teal', color: tealHex },
    { id: 't3', u: 0.45, v: 0.44, r: 0.039, route: 'r-teal', color: tealHex },
    { id: 't4', u: 0.6, v: 0.29, r: 0.04, route: 'r-teal', color: tealHex },
    { id: 't5', u: 0.74, v: 0.15, r: 0.043, route: 'r-teal', color: tealHex, finish: true },
    // Purple route diagonal: bottom-right -> top-left, crossing teal near center
    { id: 'u1', u: 0.72, v: 0.76, r: 0.042, route: 'r-purple', color: purpleHex, start: true },
    { id: 'u2', u: 0.6, v: 0.59, r: 0.04, route: 'r-purple', color: purpleHex },
    { id: 'u3', u: 0.55, v: 0.43, r: 0.038, route: 'r-purple', color: purpleHex },
    { id: 'u4', u: 0.38, v: 0.28, r: 0.04, route: 'r-purple', color: purpleHex },
    { id: 'u5', u: 0.26, v: 0.14, r: 0.043, route: 'r-purple', color: purpleHex, finish: true },
  ]

  const holds: HoldLabel[] = []
  for (const s of specs) {
    fillEllipse(image, s.u, s.v, s.r, s.r, hexToRgb(s.color))
    holds.push(makeHoldLabel(s.id, s.u, s.v, s.r, s.route, s.color, { isStart: s.start, isFinish: s.finish }))
  }

  const photo = buildValidatedPhoto({
    id: 'syn-overlap-diff-color',
    imagePath: 'synthetic/syn-overlap-diff-color.png',
    width: W,
    height: H,
    gym: 'Syn Overlap',
    split: 'holdout',
    lighting: 'even',
    wallAngleDeg: 0,
    knownMeasurement: null,
    targetColor: 'teal',
    holds,
    notes: 'Synthetic fixture: crossing teal (#0d9488) and purple (#9333ea) routes sharing the center horizontal band.',
  })

  return { photo, image, request: { color: null, sensitivity: 0.55 } }
}

/**
 * 5. Overlapping same-color routes without a clear horizontal gap.
 * Both pink routes span u in [0.28, 0.70] with adjacent horizontal gaps <= 0.12,
 * below classical-v1's horizontalSplitGap (0.28).
 */
function buildOverlapSameColorCase(): BenchmarkCase {
  const W = DEFAULT_W
  const H = DEFAULT_H
  const floorV = 0.88
  const image = createImageData(W, H, WALL_BASE)
  fillWallAndMat(image, floorV)

  const pinkHex = '#ec4899'

  const specs: { id: string; u: number; v: number; r: number; route: string; color: string; start?: boolean; finish?: boolean }[] = [
    // Pink route A: diagonal bottom-left -> top-right
    { id: 'pa1', u: 0.28, v: 0.78, r: 0.041, route: 'r-pink-a', color: pinkHex, start: true },
    { id: 'pa2', u: 0.39, v: 0.61, r: 0.039, route: 'r-pink-a', color: pinkHex },
    { id: 'pa3', u: 0.54, v: 0.45, r: 0.039, route: 'r-pink-a', color: pinkHex },
    { id: 'pa4', u: 0.62, v: 0.28, r: 0.039, route: 'r-pink-a', color: pinkHex },
    { id: 'pa5', u: 0.7, v: 0.14, r: 0.042, route: 'r-pink-a', color: pinkHex, finish: true },
    // Pink route B: diagonal bottom-right -> top-left (same color, overlapping x-range, no horizontal gap)
    { id: 'pb1', u: 0.68, v: 0.76, r: 0.041, route: 'r-pink-b', color: pinkHex, start: true },
    { id: 'pb2', u: 0.58, v: 0.59, r: 0.039, route: 'r-pink-b', color: pinkHex },
    { id: 'pb3', u: 0.42, v: 0.43, r: 0.039, route: 'r-pink-b', color: pinkHex },
    { id: 'pb4', u: 0.34, v: 0.26, r: 0.039, route: 'r-pink-b', color: pinkHex },
    { id: 'pb5', u: 0.28, v: 0.12, r: 0.042, route: 'r-pink-b', color: pinkHex, finish: true },
  ]

  const holds: HoldLabel[] = []
  for (const s of specs) {
    fillEllipse(image, s.u, s.v, s.r, s.r, hexToRgb(s.color))
    holds.push(makeHoldLabel(s.id, s.u, s.v, s.r, s.route, s.color, { isStart: s.start, isFinish: s.finish }))
  }

  const photo = buildValidatedPhoto({
    id: 'syn-overlap-same-color',
    imagePath: 'synthetic/syn-overlap-same-color.png',
    width: W,
    height: H,
    gym: 'Syn Overlap',
    split: 'holdout',
    lighting: 'even',
    wallAngleDeg: 0,
    knownMeasurement: null,
    targetColor: 'pink',
    holds,
    notes: 'Synthetic fixture: two crossing pink (#ec4899) routes with overlapping u-ranges and no clear horizontal gap (max adjacent u-gap <= 0.12).',
  })

  return { photo, image, request: { color: null, sensitivity: 0.55 } }
}

/** Deterministic labeled synthetic benchmark suite (no real photos or randomness). */
export function buildSyntheticFixtures(): BenchmarkCase[] {
  return [
    buildSimilarHuesCase(),
    buildShadedLitCase(),
    buildPerspectiveWarpCase(),
    buildOverlapDiffColorCase(),
    buildOverlapSameColorCase(),
  ]
}
