import type { DetectedHold } from '../contracts/detection'
import { hexToRgb, matchesSample, rgbToLab } from './color'
import { collect, proposeRegions, type Candidate } from './regions'
import { createImageData } from './segment'

function median(values: number[]) {
  values.sort((a, b) => a - b)
  return values[values.length >> 1] ?? 0
}

/**
 * Segment around a tap in normalized image coordinates. maxRadius, like the
 * returned radius, is a fraction of image width. Color is an optional hex hint.
 * Work on at most 193 x 193 pixels, even on a full-resolution camera frame.
 */
export function segmentHoldAt(
  image: ImageData,
  point: { u: number; v: number },
  options?: { maxRadius?: number; color?: string | null },
): DetectedHold | null {
  const { width, height, data } = image
  const { u, v } = point
  const limit = Math.min(0.5, options?.maxRadius ?? 0.12) * width
  if (!(u >= 0 && u <= 1 && v >= 0 && v <= 1 && limit >= 2 && height > 0)) return null

  const x = Math.min(width - 1, Math.floor(u * width))
  const y = Math.min(height - 1, Math.floor(v * height))
  const step = Math.max(1, limit / 96)
  const half = Math.min(96, Math.max(16, Math.ceil(2.08 * limit / step)))
  const side = half * 2 + 1
  const n = side * side
  const crop = createImageData(side, side)
  const L = new Float32Array(n)
  const A = new Float32Array(n)
  const B = new Float32Array(n)
  const valid = new Uint8Array(n)
  const ringL: number[] = []
  const ringA: number[] = []
  const ringB: number[] = []
  for (let i = 0; i < n; i++) {
    const dx = i % side - half
    const dy = Math.floor(i / side) - half
    const px = x + Math.round(dx * step)
    const py = y + Math.round(dy * step)
    // Extend the nearest edge for contrast samples only. Flood fills never
    // grow into this padding, so a hold clipped by the photo stays clipped.
    const sx = Math.max(0, Math.min(width - 1, px))
    const sy = Math.max(0, Math.min(height - 1, py))
    const j = (sy * width + sx) * 4
    const r = data[j], g = data[j + 1], b = data[j + 2]
    crop.data[4 * i] = r
    crop.data[4 * i + 1] = g
    crop.data[4 * i + 2] = b
    const lab = rgbToLab({ r, g, b })
    L[i] = lab.L
    A[i] = lab.a
    B[i] = lab.b
    if (px !== sx || py !== sy || data[j + 3] < 128) continue
    valid[i] = 1
    if (Math.max(Math.abs(dx), Math.abs(dy)) >= half * 0.75 && i % 3 === 0) {
      ringL.push(lab.L)
      ringA.push(lab.a)
      ringB.push(lab.b)
    }
  }

  const bgL = new Float32Array(n).fill(median(ringL))
  const bgA = new Float32Array(n).fill(median(ringA))
  const bgB = new Float32Array(n).fill(median(ringB))
  const frame = {
    image: crop, L, A, B, bgL, bgA, bgB, floorRow: side,
    fullSize: { width: width / step, height: height / step },
  }
  const center = n >> 1
  const wall = new Float32Array(n)
  const seed = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    wall[i] = (L[i] - bgL[i]) ** 2 + (A[i] - bgA[i]) ** 2 + (B[i] - bgB[i]) ** 2
    seed[i] = (L[i] - L[center]) ** 2 + (A[i] - A[center]) ** 2 + (B[i] - B[center]) ** 2
  }

  const candidates: Candidate[] = []
  const mask = new Uint8Array(n)
  const queue = new Int32Array(n)
  // The annulus works for off-center taps and bolt holes. A separate seed
  // comparison isolates touching colors even when both contrast with the wall.
  for (const t of [2.5, 6, 12, 22, 35]) {
    for (let i = 0; i < n; i++) mask[i] = +(valid[i] && wall[i] >= t * t)
    // Cut a one-pixel neck between touching lobes before flood fill.
    for (let i = side; i < n - side; i++) {
      if (!mask[i]) continue
      const horizontal = mask[i - 1] && mask[i + 1] && !mask[i - side] && !mask[i + side]
      const vertical = mask[i - side] && mask[i + side] && !mask[i - 1] && !mask[i + 1]
      if (horizontal || vertical) mask[i] = 0
    }
    collect(frame, mask, queue, 12, candidates, true)
    for (let i = 0; i < n; i++) mask[i] = +(valid[i] && seed[i] <= t * t)
    collect(frame, mask, queue, 12, candidates, true)
  }
  // Recover shaded surfaces with the full detector’s local contrast masks.
  for (const c of proposeRegions(frame, valid)) candidates.push(c)
  const hint = options?.color && /^#?[0-9a-f]{6}$/i.test(options.color) ? hexToRgb(options.color) : null
  let best: DetectedHold | null = null
  let bestScore = -Infinity
  for (const { hold, quality, x: cx, y: cy, w, h } of candidates) {
    if (!hold.outline || hold.radius * side * step > limit + 0.5 || quality < 0.12) continue
    const distance = Math.hypot((cx - half) / w, (cy - half) / h)
    if (distance > 0.8) continue
    const bonus = hint && hold.color && matchesSample(hint, hexToRgb(hold.color)) ? 0.3 : 0
    const score = quality + bonus - 3 * distance
    if (score > bestScore) {
      bestScore = score
      best = hold
    }
  }
  if (!best?.outline) return null
  const project = (p: { u: number; v: number }) => ({
    u: Math.min(1, Math.max(0, (x + 0.5 + (p.u - 0.5) * side * step) / width)),
    v: Math.min(1, Math.max(0, (y + 0.5 + (p.v - 0.5) * side * step) / height)),
  })
  return {
    ...best,
    id: `tap-${x}-${y}`,
    center: project(best.center),
    radius: Math.min(limit, best.radius * side * step) / width,
    outline: best.outline.map(project),
  }
}
