import type { WallEstimate } from '../contracts/detection'

export interface Point2D {
  x: number
  y: number
}

/** Multiply 3×3 row-major homography H by point p (returns normalized x, y, or null if degenerate). */
export function applyHomography(H: readonly number[], p: Point2D): Point2D | null {
  if (H.length !== 9) return null
  const w = H[6]! * p.x + H[7]! * p.y + H[8]!
  if (!Number.isFinite(w) || Math.abs(w) < 1e-9) return null
  return {
    x: (H[0]! * p.x + H[1]! * p.y + H[2]!) / w,
    y: (H[3]! * p.x + H[4]! * p.y + H[5]!) / w,
  }
}

/** Gaussian elimination with partial pivoting for an n×n linear system Ax = b. */
function solveLinear(A: number[][], b: number[]): number[] | null {
  const n = b.length
  const M = A.map((row, i) => [...row, b[i]!])

  for (let col = 0; col < n; col++) {
    let pivotRow = col
    let best = Math.abs(M[col]![col]!)
    for (let r = col + 1; r < n; r++) {
      const val = Math.abs(M[r]![col]!)
      if (val > best) {
        best = val
        pivotRow = r
      }
    }
    if (best < 1e-10) return null
    if (pivotRow !== col) {
      const tmp = M[col]!
      M[col] = M[pivotRow]!
      M[pivotRow] = tmp
    }
    const pivot = M[col]![col]!
    for (let c = col; c <= n; c++) M[col]![c] = M[col]![c]! / pivot
    for (let r = 0; r < n; r++) {
      if (r === col) continue
      const factor = M[r]![col]!
      for (let c = col; c <= n; c++) {
        M[r]![c] = M[r]![c]! - factor * M[col]![c]!
      }
    }
  }
  return M.map((row) => row[n]!)
}

/**
 * Compute a 3×3 row-major homography mapping 4 source points to 4 destination
 * points using exact DLT (with h[8] = 1). Returns null for collinear/degenerate quads.
 */
export function computeHomography4Pt(
  src: readonly [Point2D, Point2D, Point2D, Point2D],
  dst: readonly [Point2D, Point2D, Point2D, Point2D],
): number[] | null {
  const A: number[][] = []
  const b: number[] = []
  for (let i = 0; i < 4; i++) {
    const { x, y } = src[i]!
    const { x: u, y: v } = dst[i]!
    A.push([x, y, 1, 0, 0, 0, -u * x, -u * y])
    b.push(u)
    A.push([0, 0, 0, x, y, 1, -v * x, -v * y])
    b.push(v)
  }
  const h = solveLinear(A, b)
  if (!h || h.some((v) => !Number.isFinite(v))) return null
  return [...h, 1]
}

/**
 * Verify a candidate homography against all observed point correspondences.
 * Returns mean reprojection error in destination units (Infinity on degeneracy).
 */
export function meanReprojectionError(
  H: readonly number[],
  src: readonly Point2D[],
  dst: readonly Point2D[],
): number {
  if (src.length === 0 || src.length !== dst.length) return Infinity
  let total = 0
  for (let i = 0; i < src.length; i++) {
    const projected = applyHomography(H, src[i]!)
    if (!projected) return Infinity
    total += Math.hypot(projected.x - dst[i]!.x, projected.y - dst[i]!.y)
  }
  return total / src.length
}

export interface GridCalibrationInput {
  /** Observed image points (normalized or pixel coords) of a regular wall grid. */
  imagePoints: readonly Point2D[]
  /** Corresponding frontal grid coordinates (same units or grid indices). */
  gridPoints: readonly Point2D[]
  /** Optional known physical spacing per grid unit (e.g. 0.20 m for standard T-nuts). */
  metersPerGridUnit?: number | null
  /** Maximum accepted mean reprojection error in grid units. Default 0.08. */
  maxReprojectionError?: number
}

/**
 * Estimate a wall homography and optional scale from observed panel-seam or
 * bolt-hole grid correspondences. Returns null values when evidence is weak so
 * weak estimates never override user calibration.
 */
export function estimateWallFromGrid(input: GridCalibrationInput): Pick<WallEstimate, 'homography' | 'metersPerPixel'> {
  const { imagePoints, gridPoints } = input
  const maxErr = input.maxReprojectionError ?? 0.08
  if (imagePoints.length < 4 || imagePoints.length !== gridPoints.length) {
    return { homography: null, metersPerPixel: null }
  }

  // Pick 4 well-spread corners using min/max (x+y) and (x-y) on gridPoints.
  let idxTL = 0
  let idxBR = 0
  let idxTR = 0
  let idxBL = 0
  for (let i = 1; i < gridPoints.length; i++) {
    const p = gridPoints[i]!
    const sum = p.x + p.y
    const diff = p.x - p.y
    if (sum < gridPoints[idxTL]!.x + gridPoints[idxTL]!.y) idxTL = i
    if (sum > gridPoints[idxBR]!.x + gridPoints[idxBR]!.y) idxBR = i
    if (diff > gridPoints[idxTR]!.x - gridPoints[idxTR]!.y) idxTR = i
    if (diff < gridPoints[idxBL]!.x - gridPoints[idxBL]!.y) idxBL = i
  }
  const distinct = new Set([idxTL, idxTR, idxBR, idxBL])
  if (distinct.size < 4) return { homography: null, metersPerPixel: null }

  const H = computeHomography4Pt(
    [imagePoints[idxTL]!, imagePoints[idxTR]!, imagePoints[idxBR]!, imagePoints[idxBL]!],
    [gridPoints[idxTL]!, gridPoints[idxTR]!, gridPoints[idxBR]!, gridPoints[idxBL]!],
  )
  if (!H) return { homography: null, metersPerPixel: null }

  const err = meanReprojectionError(H, imagePoints, gridPoints)
  if (!Number.isFinite(err) || err > maxErr) {
    return { homography: null, metersPerPixel: null }
  }

  let metersPerPixel: WallEstimate['metersPerPixel'] = null
  if (input.metersPerGridUnit != null && input.metersPerGridUnit > 0) {
    // Estimate average image-unit spacing per grid unit from adjacent corner pairs.
    const dImgTop = Math.hypot(
      imagePoints[idxTR]!.x - imagePoints[idxTL]!.x,
      imagePoints[idxTR]!.y - imagePoints[idxTL]!.y,
    )
    const dGridTop = Math.hypot(
      gridPoints[idxTR]!.x - gridPoints[idxTL]!.x,
      gridPoints[idxTR]!.y - gridPoints[idxTL]!.y,
    )
    const dImgLeft = Math.hypot(
      imagePoints[idxBL]!.x - imagePoints[idxTL]!.x,
      imagePoints[idxBL]!.y - imagePoints[idxTL]!.y,
    )
    const dGridLeft = Math.hypot(
      gridPoints[idxBL]!.x - gridPoints[idxTL]!.x,
      gridPoints[idxBL]!.y - gridPoints[idxTL]!.y,
    )
    if (dImgTop > 1e-6 && dGridTop > 1e-6 && dImgLeft > 1e-6 && dGridLeft > 1e-6) {
      const mPerUnit =
        0.5 *
        ((dGridTop * input.metersPerGridUnit) / dImgTop + (dGridLeft * input.metersPerGridUnit) / dImgLeft)
      const confidence = Math.max(0.1, Math.min(0.95, 1 - err / (maxErr * 1.5)))
      metersPerPixel = { value: mPerUnit, confidence }
    }
  }

  return { homography: H, metersPerPixel }
}
