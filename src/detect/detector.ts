import {
  DetectionResultSchema,
  type DetectRequest,
  type DetectedHold,
  type DetectionResult,
  type HoldDetector,
} from '../contracts/detection'
import type { HoldType } from '../model/schema'
import { deltaE, matchesNamedColor, matchesSample, rgbToHex, rgbToLab, type Lab, type Rgb } from './color'
import { groupHoldsIntoRoutes } from './routes'
import { detectFloorV, downscaleToImageData } from './segment'

const MAX_DIM = 640

function clamp01(n: number): number {
  if (!Number.isFinite(n)) return 0
  return Math.max(0, Math.min(1, n))
}

function medianOf(arr: number[]): number {
  if (arr.length === 0) return 0
  arr.sort((a, b) => a - b)
  const mid = arr.length >> 1
  return arr.length & 1 ? arr[mid]! : (arr[mid - 1]! + arr[mid]!) * 0.5
}

function quantileOf(sorted: readonly number[], q: number): number {
  if (sorted.length === 0) return 0
  const idx = Math.max(0, Math.min(sorted.length - 1, Math.floor(q * (sorted.length - 1))))
  return sorted[idx]!
}

function samplePixelRgb(buf: Uint8ClampedArray, idx: number): Rgb {
  return { r: buf[idx]!, g: buf[idx + 1]!, b: buf[idx + 2]! }
}

/**
 * Compute a smooth lighting-compensated wall background in Lab space using
 * a coarse grid of cell medians (robust to holds & chalk covering <50% of a cell),
 * bilinearly interpolated back to every pixel.
 */
export function buildLocalBackgroundLab(
  L: Float32Array,
  A: Float32Array,
  B: Float32Array,
  W: number,
  H: number,
  gridCols: number,
  gridRows: number,
  legacyBgInterpTypo = false,
): { bgL: Float32Array; bgA: Float32Array; bgB: Float32Array; globalWallLab: Lab } {
  const cellW = W / gridCols
  const cellH = H / gridRows
  const gL = new Float32Array(gridCols * gridRows)
  const gA = new Float32Array(gridCols * gridRows)
  const gB = new Float32Array(gridCols * gridRows)

  const allL: number[] = []
  const allA: number[] = []
  const allB: number[] = []

  const step = Math.max(2, Math.floor(Math.min(cellW, cellH) / 14))
  for (let gy = 0; gy < gridRows; gy++) {
    const y0 = Math.floor(gy * cellH)
    const y1 = Math.min(H, Math.ceil((gy + 1) * cellH))
    for (let gx = 0; gx < gridCols; gx++) {
      const x0 = Math.floor(gx * cellW)
      const x1 = Math.min(W, Math.ceil((gx + 1) * cellW))
      const ls: number[] = []
      const as: number[] = []
      const bs: number[] = []
      for (let y = y0; y < y1; y += step) {
        const row = y * W
        for (let x = x0; x < x1; x += step) {
          const idx = row + x
          ls.push(L[idx]!)
          as.push(A[idx]!)
          bs.push(B[idx]!)
        }
      }
      const ci = gy * gridCols + gx
      gL[ci] = medianOf(ls)
      gA[ci] = medianOf(as)
      gB[ci] = medianOf(bs)
      if (gy < Math.ceil(gridRows * 0.72)) {
        allL.push(gL[ci]!)
        allA.push(gA[ci]!)
        allB.push(gB[ci]!)
      }
    }
  }

  // Bilinear upsample of the coarse median grid.
  const n = W * H
  const bgL = new Float32Array(n)
  const bgA = new Float32Array(n)
  const bgB = new Float32Array(n)

  for (let y = 0; y < H; y++) {
    const fy = (y + 0.5) / cellH - 0.5
    const y0 = Math.max(0, Math.min(gridRows - 1, Math.floor(fy)))
    const y1 = Math.max(0, Math.min(gridRows - 1, y0 + 1))
    const ty = Math.max(0, Math.min(1, fy - y0))
    const rowOff = y * W
    const r0 = y0 * gridCols
    const r1 = y1 * gridCols
    for (let x = 0; x < W; x++) {
      const fx = (x + 0.5) / cellW - 0.5
      const x0 = Math.max(0, Math.min(gridCols - 1, Math.floor(fx)))
      const x1 = Math.max(0, Math.min(gridCols - 1, x0 + 1))
      const tx = Math.max(0, Math.min(1, fx - x0))
      const i00 = r0 + x0
      const i10 = r0 + x1
      const i01 = r1 + x0
      const i11 = r1 + x1
      const w00 = (1 - tx) * (1 - ty)
      const w10 = tx * (1 - ty)
      const w01 = (1 - tx) * ty
      const w11 = tx * ty
      const idx = rowOff + x
      bgL[idx] = w00 * gL[i00]! + w10 * gL[i10]! + w01 * gL[i01]! + w11 * gL[i11]!
      bgA[idx] = w00 * gA[i00]! + w10 * gA[i10]! + w01 * gA[i01]! + w11 * gA[i11]!
      bgB[idx] = w00 * gB[i00]! + w10 * gB[i10]! + w01 * gB[legacyBgInterpTypo ? i11 : i01]! + w11 * gB[i11]!
    }
  }

  return {
    bgL,
    bgA,
    bgB,
    globalWallLab: { L: medianOf(allL), a: medianOf(allA), b: medianOf(allB) },
  }
}

/** Light 3×3 majority/opening filter to drop isolated chalk specks and T-nuts. */
function cleanMask(mask: Uint8Array, W: number, H: number): Uint8Array {
  const opened = new Uint8Array(mask.length)
  for (let y = 1; y < H - 1; y++) {
    const row = y * W
    for (let x = 1; x < W - 1; x++) {
      const i = row + x
      if (!mask[i]) continue
      const n =
        mask[i - 1]! +
        mask[i + 1]! +
        mask[i - W]! +
        mask[i + W]! +
        mask[i - W - 1]! +
        mask[i - W + 1]! +
        mask[i + W - 1]! +
        mask[i + W + 1]!
      if (n >= 3) opened[i] = 1
    }
  }
  // Fill single-pixel bolt holes / cracks inside holds.
  const closed = new Uint8Array(opened)
  for (let y = 1; y < H - 1; y++) {
    const row = y * W
    for (let x = 1; x < W - 1; x++) {
      const i = row + x
      if (opened[i]) continue
      const n4 = opened[i - 1]! + opened[i + 1]! + opened[i - W]! + opened[i + W]!
      if (n4 >= 3) closed[i] = 1
    }
  }
  return closed
}

/** Trace a compact radial outline (up to 24 vertices) around a component's pixels. */
function buildOutline(
  pixels: readonly number[],
  W: number,
  H: number,
  cx: number,
  cy: number,
  sectors = 20,
): { u: number; v: number }[] | null {
  if (pixels.length < 8) return null
  const bestR = new Float32Array(sectors)
  const bestX = new Float32Array(sectors)
  const bestY = new Float32Array(sectors)
  const has = new Uint8Array(sectors)
  for (const idx of pixels) {
    const x = idx % W
    const y = (idx - x) / W
    const dx = x - cx
    const dy = y - cy
    const r = Math.hypot(dx, dy)
    let a = Math.atan2(dy, dx)
    if (a < 0) a += Math.PI * 2
    const s = Math.min(sectors - 1, Math.floor((a / (Math.PI * 2)) * sectors))
    if (r >= bestR[s]!) {
      bestR[s] = r
      bestX[s] = x
      bestY[s] = y
      has[s] = 1
    }
  }
  const pts: { u: number; v: number }[] = []
  for (let s = 0; s < sectors; s++) {
    if (!has[s]) continue
    pts.push({
      u: clamp01((bestX[s]! + 0.5) / W),
      v: clamp01((bestY[s]! + 0.5) / H),
    })
  }
  return pts.length >= 3 ? pts : null
}

function guessHoldType(
  areaFrac: number,
  widthFrac: number,
  elongation: number,
  orientationDeg: number,
  solidity: number,
): { types: { type: HoldType; p: number }[]; usage: { hand: boolean; foot: boolean } } {
  const horiz = elongation >= 1.85 && (orientationDeg < 35 || orientationDeg > 145)
  const vert = elongation >= 1.85 && orientationDeg >= 55 && orientationDeg <= 125
  if (areaFrac >= 0.01 && solidity >= 0.62 && elongation < 2.4) {
    return { types: [{ type: 'volume', p: 0.45 }, { type: 'sloper', p: 0.25 }], usage: { hand: true, foot: true } }
  }
  if (widthFrac < 0.016) {
    return { types: [{ type: 'foot-chip', p: 0.4 }, { type: 'edge', p: 0.25 }], usage: { hand: false, foot: true } }
  }
  if (horiz) {
    return { types: [{ type: 'edge', p: 0.35 }, { type: 'crimp', p: 0.25 }], usage: { hand: true, foot: true } }
  }
  if (vert) {
    return { types: [{ type: 'sidepull', p: 0.32 }, { type: 'pinch', p: 0.25 }], usage: { hand: true, foot: true } }
  }
  if (widthFrac > 0.032) {
    return { types: [{ type: 'jug', p: 0.35 }, { type: 'sloper', p: 0.25 }], usage: { hand: true, foot: true } }
  }
  return { types: [{ type: 'unknown', p: 0.4 }, { type: 'edge', p: 0.2 }], usage: { hand: true, foot: true } }
}

function matchesRequestedColor(rgb: Rgb, color: NonNullable<DetectRequest['color']>): boolean {
  if (typeof color === 'string') return matchesNamedColor(rgb, color)
  return matchesSample(color.rgb, rgb, color.tolerance ?? 22)
}

function emptyResult(detectorId: string, warning: string, ms: number): DetectionResult {
  return {
    detectorId,
    holds: [],
    routes: [],
    wall: { floorV: null, angleDeg: null, metersPerPixel: null, homography: null },
    warnings: [warning],
    ms: Math.max(0, ms),
  }
}

export interface ClassicalDetectorOptions {
  /** Override detectorId on returned DetectionResults (default: 'classical-v1'). */
  detectorId?: string
  /**
   * Reproduce the pre-Repair-5 bilinear interpolation typo (`gB[i11]` instead of
   * `gB[i01]` on the `w01` term) for baseline comparison only. Defaults to false.
   */
  legacyBgInterpTypo?: boolean
  /**
   * Enable G-005 2-line decomposition for overlapping same-color routes.
   * Defaults to true; set to false to run the pre-G-005 grouping baseline.
   */
  enableOverlapSplit?: boolean
}

/**
 * Create a classical-v1 detector instance. Use default options for production;
 * override flags only to reproduce pre-change baselines in the eval harness.
 */
export function createClassicalDetector(options: ClassicalDetectorOptions = {}): HoldDetector {
  const detectorId = options.detectorId ?? 'classical-v1'
  const legacyBgInterpTypo = options.legacyBgInterpTypo ?? false
  const enableOverlapSplit = options.enableOverlapSplit ?? true

  return {
    id: detectorId,
    async detect(image: ImageData, request: DetectRequest): Promise<DetectionResult> {
      const t0 = performance.now()
      try {
        const { data: scaled } = downscaleToImageData(image, MAX_DIM)
        const { width: W, height: H, data: buf } = scaled
        const n = W * H
        if (n === 0) return emptyResult(detectorId, 'Empty image.', performance.now() - t0)

        const sensitivity = Math.max(0, Math.min(1, request.sensitivity ?? 0.55))
        const L = new Float32Array(n)
        const A = new Float32Array(n)
        const B = new Float32Array(n)
        for (let i = 0; i < n; i++) {
          const lab = rgbToLab(samplePixelRgb(buf, i * 4))
          L[i] = lab.L
          A[i] = lab.a
          B[i] = lab.b
        }

        const gridCols = Math.max(6, Math.min(12, Math.round(W / 60)))
        const gridRows = Math.max(6, Math.min(12, Math.round(H / 60)))
        const { bgL, bgA, bgB, globalWallLab } = buildLocalBackgroundLab(
          L,
          A,
          B,
          W,
          H,
          gridCols,
          gridRows,
          legacyBgInterpTypo,
        )

      const floorV = detectFloorV(scaled, globalWallLab)
      const floorRow = floorV != null ? Math.floor(floorV * H) : H

      // Compute weighted Lab residual emphasizing chromatic holds over gray chalk smears.
      const residual = new Float32Array(n)
      const sample: number[] = []
      const sampleStep = Math.max(1, Math.floor(Math.sqrt((W * floorRow) / 4000)))
      for (let y = 0; y < floorRow; y++) {
        const row = y * W
        for (let x = 0; x < W; x++) {
          const i = row + x
          const dL = L[i]! - bgL[i]!
          const da = A[i]! - bgA[i]!
          const db = B[i]! - bgB[i]!
          const chromaDist = Math.hypot(da, db)
          // Mild boost on saturation makes colored holds pop on chalky dark/light plywood.
          const r = Math.hypot(dL, 1.35 * chromaDist)
          residual[i] = r
          if (y % sampleStep === 0 && x % sampleStep === 0) sample.push(r)
        }
      }

      sample.sort((a, b) => a - b)
      const q25 = quantileOf(sample, 0.25)
      const q50 = quantileOf(sample, 0.5)
      const sigma = Math.max(2.0, (q50 - q25) * 1.4826)
      // Higher sensitivity lowers multiplier k.
      const k = 2.8 - sensitivity * 1.45
      const threshold = Math.max(7.5, Math.min(28, q50 + k * sigma))

      const rawMask = new Uint8Array(n)
      for (let y = 0; y < floorRow; y++) {
        const row = y * W
        for (let x = 0; x < W; x++) {
          const i = row + x
          if (residual[i]! >= threshold) rawMask[i] = 1
        }
      }
      const mask = cleanMask(rawMask, W, H)

      const minArea = Math.max(14, Math.round(n * (0.00018 - sensitivity * 0.00009)))
      const maxArea = Math.round(n * 0.065)
      const visited = new Uint8Array(n)
      const holds: DetectedHold[] = []
      const warnings: string[] = []
      if (floorV == null) {
        warnings.push('No mat/floor band detected; using the bottom of the photo as the floor.')
      }

      let droppedLarge = false
      let holdSeq = 1
      const queue = new Int32Array(n)

      for (let start = 0; start < floorRow * W; start++) {
        if (!mask[start] || visited[start]) continue
        let qHead = 0
        let qTail = 0
        queue[qTail++] = start
        visited[start] = 1

        let minX = W
        let maxX = 0
        let minY = H
        let maxY = 0
        let sumX = 0
        let sumY = 0
        let sumRes = 0
        let sumXX = 0
        let sumYY = 0
        let sumXY = 0
        let touchesTopSkylight = false
        const pixels: number[] = []

        while (qHead < qTail) {
          const idx = queue[qHead++]!
          pixels.push(idx)
          const x = idx % W
          const y = (idx - x) / W
          if (x < minX) minX = x
          if (x > maxX) maxX = x
          if (y < minY) minY = y
          if (y > maxY) maxY = y
          if (y === 0 && L[idx]! > 88) touchesTopSkylight = true
          sumX += x
          sumY += y
          sumXX += x * x
          sumYY += y * y
          sumXY += x * y
          sumRes += residual[idx]!

          // 4-connected flood fill keeps neighboring holds slightly better separated.
          if (x > 0 && mask[idx - 1] && !visited[idx - 1]) { visited[idx - 1] = 1; queue[qTail++] = idx - 1 }
          if (x + 1 < W && mask[idx + 1] && !visited[idx + 1]) { visited[idx + 1] = 1; queue[qTail++] = idx + 1 }
          if (y > 0 && mask[idx - W] && !visited[idx - W]) { visited[idx - W] = 1; queue[qTail++] = idx - W }
          if (y + 1 < floorRow && mask[idx + W] && !visited[idx + W]) { visited[idx + W] = 1; queue[qTail++] = idx + W }
        }

        const area = pixels.length
        if (area < minArea) continue
        const bw = maxX - minX + 1
        const bh = maxY - minY + 1
        if (area > maxArea || (bw / W > 0.42 && bh / H > 0.42)) {
          droppedLarge = true
          continue
        }
        // Reject blown-out skylight/window polygons along the top edge.
        if (touchesTopSkylight && area > n * 0.004) continue

        const cx = sumX / area
        const cy = sumY / area
        const mu20 = Math.max(0.01, sumXX / area - cx * cx)
        const mu02 = Math.max(0.01, sumYY / area - cy * cy)
        const mu11 = sumXY / area - cx * cy
        const disc = Math.sqrt(Math.max(0, (mu20 - mu02) * (mu20 - mu02) + 4 * mu11 * mu11))
        const l1 = Math.max(0.01, (mu20 + mu02 + disc) * 0.5)
        const l2 = Math.max(0.01, (mu20 + mu02 - disc) * 0.5)
        const elongation = Math.sqrt(l1 / l2)
        const minorPx = Math.sqrt(l2) * 2
        // Reject thin panel seams / tape lines.
        if (elongation > 6.5 && minorPx < 4.5) continue

        const solidity = area / Math.max(1, bw * bh)
        // Reject very hollow/noisy chalk smears and panel-edge L-shapes.
        if (solidity < 0.24 && area > n * 0.001) continue

        // Extract core RGB (brighter/more-saturated subset avoids dark rim shadow & bolt hole).
        const coreRs: number[] = []
        const coreGs: number[] = []
        const coreBs: number[] = []
        const pixStep = Math.max(1, Math.floor(area / 80))
        let maxCoreC = 0
        for (let pi = 0; pi < area; pi += pixStep) {
          const idx = pixels[pi]!
          const c = Math.hypot(A[idx]!, B[idx]!)
          if (c > maxCoreC) maxCoreC = c
        }
        const cGate = maxCoreC * 0.45
        for (let pi = 0; pi < area; pi += pixStep) {
          const idx = pixels[pi]!
          const c = Math.hypot(A[idx]!, B[idx]!)
          if (maxCoreC >= 12 && c < cGate) continue
          const rgb = samplePixelRgb(buf, idx * 4)
          coreRs.push(rgb.r)
          coreGs.push(rgb.g)
          coreBs.push(rgb.b)
        }
        const rgb: Rgb = {
          r: Math.round(medianOf(coreRs)),
          g: Math.round(medianOf(coreGs)),
          b: Math.round(medianOf(coreBs)),
        }
        const hex = rgbToHex(rgb).toLowerCase()

        // Drop low-contrast pale chalk smudges that match wall hue closely.
        const coreLab = rgbToLab(rgb)
        const localCenterIdx = Math.min(H - 1, Math.max(0, Math.round(cy))) * W + Math.min(W - 1, Math.max(0, Math.round(cx)))
        const bgAtCenter: Lab = { L: bgL[localCenterIdx]!, a: bgA[localCenterIdx]!, b: bgB[localCenterIdx]! }
        const coreChroma = Math.hypot(coreLab.a, coreLab.b)
        const coreBgChroma = Math.hypot(bgAtCenter.a, bgAtCenter.b)
        if (deltaE(coreLab, bgAtCenter) < threshold * 0.85 && Math.abs(coreChroma - coreBgChroma) < 8) {
          continue
        }

        const orientRad = 0.5 * Math.atan2(2 * mu11, mu20 - mu02)
        const orientationDeg = ((orientRad * 180) / Math.PI + 180) % 180
        const areaFrac = area / n
        const widthFrac = Math.max(bw / W, (2 * Math.sqrt(area / Math.PI)) / W)
        const radius = Math.max(0.004, Math.min(0.45, Math.max(bw, bh) * 0.5 / W))
        const outline = buildOutline(pixels, W, H, cx, cy, 20)
        const { types, usage } = guessHoldType(areaFrac, widthFrac, elongation, orientationDeg, solidity)

        const meanRes = sumRes / area
        const contrastScore = clamp01((meanRes / threshold - 0.8) / 1.8)
        const shapeScore = clamp01(solidity * 0.75 + 0.25)
        const score = clamp01(0.65 * contrastScore + 0.35 * shapeScore)

        holds.push({
          id: `dh-${holdSeq++}`,
          center: { u: clamp01((cx + 0.5) / W), v: clamp01((cy + 0.5) / H) },
          radius,
          outline,
          color: hex,
          score,
          types,
          facing: null,
          usage,
        })
      }

      if (droppedLarge) {
        warnings.push('Dropped one or more wall-sized or window-sized regions.')
      }

      // Apply optional color filtering only if caller explicitly asked to exclude other colors.
      let outputHolds = holds
      if (request.color != null && !request.includeOtherColors) {
        outputHolds = holds.filter((h) => h.color != null && matchesRequestedColor(sampleHexRgb(h.color), request.color!))
      }

      const routes = groupHoldsIntoRoutes(outputHolds, {
        floorV,
        imageHeight: image.height,
        metersPerPixel: request.metersPerPixel ?? null,
        enableOverlapSplit,
      })

      const result: DetectionResult = {
        detectorId,
        holds: outputHolds,
        routes,
        wall: { floorV, angleDeg: null, metersPerPixel: null, homography: null },
        warnings,
        ms: Math.max(0, performance.now() - t0),
      }

      const parsed = DetectionResultSchema.safeParse(result)
      if (!parsed.success) {
        return emptyResult(
          detectorId,
          `classical-v1 output failed contract validation: ${parsed.error.issues[0]?.message ?? 'unknown'}`,
          performance.now() - t0,
        )
      }
      return parsed.data
    } catch (err) {
      return emptyResult(
        detectorId,
        `classical-v1 failed: ${err instanceof Error ? err.message : String(err)}`,
        performance.now() - t0,
      )
    }
  },
  }
}

/**
 * Multi-color lighting-compensated classical hold detector (G-003).
 * Finds holds of every color without requiring request.color, using local
 * cell-median Lab background subtraction and deterministic color-based route
 * grouping (src/detect/routes.ts).
 */
export const classicalDetector: HoldDetector = createClassicalDetector()

function sampleHexRgb(hex: string): Rgb {
  const s = hex.replace('#', '')
  return {
    r: parseInt(s.slice(0, 2), 16),
    g: parseInt(s.slice(2, 4), 16),
    b: parseInt(s.slice(4, 6), 16),
  }
}
