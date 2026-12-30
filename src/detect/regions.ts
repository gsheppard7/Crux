import type { DetectRequest, DetectedHold } from '../contracts/detection'
import type { HoldType } from '../model/schema'
import { hexToRgb, matchesSample, matchesNamedColor, rgbToHex, type Rgb } from './color'

export interface Frame {
  image: ImageData
  L: Float32Array
  A: Float32Array
  B: Float32Array
  bgL: Float32Array
  bgA: Float32Array
  bgB: Float32Array
  floorRow: number
  /** Source size in working pixels for classifying a cropped region. */
  fullSize?: { width: number; height: number }
}

export interface Candidate {
  x: number
  y: number
  w: number
  h: number
  quality: number
  hold: DetectedHold
}

/** Separable box filter. Keep the truncated kernel normalized near photo edges. */
function localMean(a: Float32Array, W: number, H: number, r: number) {
  const tmp = new Float32Array(W * H), mean = new Float32Array(W * H)
  for (let y = 0; y < H; y++) {
    const row = y * W
    let sum = 0
    for (let x = -r; x < W; x++) {
      if (x + r < W) sum += a[row + x + r]
      if (x > r) sum -= a[row + x - r - 1]
      if (x >= 0) tmp[row + x] = sum / (1 + Math.min(x, r) + Math.min(W - 1 - x, r))
    }
  }
  for (let x = 0; x < W; x++) {
    let sum = 0
    for (let y = -r; y < H; y++) {
      if (y + r < H) sum += tmp[(y + r) * W + x]
      if (y > r) sum -= tmp[(y - r - 1) * W + x]
      if (y >= 0) mean[y * W + x] = sum / (1 + Math.min(y, r) + Math.min(H - 1 - y, r))
    }
  }
  return mean
}

function smooth(a: Float32Array, i: number, w: number) {
  return (4 * a[i] + 2 * (a[i - 1] + a[i + 1] + a[i - w] + a[i + w]) + a[i - w - 1] + a[i - w + 1] + a[i + w - 1] + a[i + w + 1]) / 16
}

/** Score one four-connected island. pixels is the shared flood queue, valid up to area. */
function component(frame: Frame, pixels: Int32Array, area: number, target: boolean): Candidate | null {
  const { L, A, B, image: { width: W, height: H, data } } = frame
  let left = W, top = H, right = 0, bottom = 0
  let sx = 0, sy = 0, xx = 0, yy = 0, xy = 0
  let r = 0, g = 0, b = 0, weight = 0
  let uniform = true
  for (let k = 0; k < area; k++) {
    const i = pixels[k]
    const x = i % W, y = (i - x) / W
    left = Math.min(left, x)
    right = Math.max(right, x)
    top = Math.min(top, y)
    bottom = Math.max(bottom, y)
    sx += x
    sy += y
    xx += x * x
    xy += x * y
    yy += y * y
    if (target && uniform && (L[i] !== L[pixels[0]] || A[i] !== A[pixels[0]] || B[i] !== B[pixels[0]])) uniform = false
    const wt = 1 + (A[i] * A[i] + B[i] * B[i]) / 250
    r += wt * data[4 * i]
    g += wt * data[4 * i + 1]
    b += wt * data[4 * i + 2]
    weight += wt
  }
  const w = right - left + 1, h = bottom - top + 1
  const fill = area / (w * h)
  if (fill < 0.32 || Math.min(w, h) < 4 || Math.max(w, h) > W * (frame.fullSize ? 0.5 : 0.38)) return null
  const x = sx / area, y = sy / area
  xx = xx / area - x * x
  yy = yy / area - y * y
  xy = xy / area - x * y
  const disc = Math.sqrt((xx - yy) ** 2 + 4 * xy * xy)
  const elongation = Math.sqrt((xx + yy + disc) / Math.max(0.01, xx + yy - disc))
  const compact = area / (2 * Math.PI * Math.sqrt(Math.max(0.01, 4 * (xx * yy - xy * xy))))
  if (elongation > 4 || compact < 0.45) return null

  // The radial contour also supplies paired samples just inside and outside the rim.
  const count = 20
  const tips = new Int32Array(count).fill(-1)
  const radii = new Float32Array(count)
  for (let k = 0; k < area; k++) {
    const i = pixels[k]
    const dx = i % W - x, dy = Math.floor(i / W) - y
    const sector = Math.floor((Math.atan2(dy, dx) + Math.PI) * count / (2 * Math.PI)) % count
    const d2 = dx * dx + dy * dy
    if (d2 > radii[sector]) {
      radii[sector] = d2
      tips[sector] = i
    }
  }
  let edge = 0, chroma = 0, light = 0, noise = 0, samples = 0
  let core = 0, surround = 0, da = 0, db = 0, abs = 0, diff = 0
  let sharp = 0, texture = 0, rough = 0
  const outline = []
  for (let s = 0; s < count; s++) {
    const i = tips[s]
    if (i < 0) continue
    const tx = i % W, ty = Math.floor(i / W)
    const d = Math.sqrt(radii[s])
    const dx = (tx - x) / d, dy = (ty - y) / d
    outline.push({
      u: Math.max(0, Math.min(W, tx + 0.5 + 0.25 * dx)) / W,
      v: Math.max(0, Math.min(H, ty + 0.5 + 0.25 * dy)) / H,
    })
    const step = Math.max(0.5, Math.min(3, 0.45 * d))
    const ox = Math.round(tx + dx * (step + 1)), oy = Math.round(ty + dy * (step + 1))
    if (ox < 0 || ox >= W || oy < 0 || oy >= H) continue
    const outer = oy * W + ox
    const inner = Math.round(ty - dy * step) * W + Math.round(tx - dx * step)
    const outside = Math.round(ty + dy * (step * 0.5 + 1)) * W + Math.round(tx + dx * (step * 0.5 + 1))
    const dl = L[inner] - L[outer]
    const dc = Math.sqrt((A[inner] - A[outer]) ** 2 + (B[inner] - B[outer]) ** 2)
    const de = Math.sqrt(dl * dl + dc * dc)
    const gain = 1 + Math.max(0, 23 - frame.bgL[outer]) * 0.06
    edge += Math.min(1, de * gain / 25)
    chroma += Math.min(1, dc * gain / 16)
    light += dl
    noise += Math.min(1, Math.abs(L[outer] - L[outside]) / 18)
    core += Math.hypot(A[inner], B[inner])
    surround += Math.hypot(A[outer], B[outer])
    da += A[inner] - A[outer]
    db += B[inner] - B[outer]
    abs += de * gain
    diff += dc
    const rim = Math.round(ty + dy * 1.5) * W + Math.round(tx + dx * 1.5)
    const mid = Math.round(ty - dy * 0.6) * W + Math.round(tx - dx * 0.6)
    const jump = Math.hypot(L[mid] - L[rim], A[mid] - A[rim], B[mid] - B[rim]) * gain
    sharp += Math.min(1, jump / 20)
    const tex = Math.abs(L[outer] - L[outside]) + Math.abs(L[inner] - L[mid])
    texture += Math.min(1, tex * gain / 20)
    if (radii[(s + 1) % count] > 0) rough += Math.abs(Math.sqrt(radii[(s + 1) % count]) / d - 1)
    samples++
  }
  if (samples < 8) return null
  edge /= samples
  chroma /= samples
  light /= samples
  noise /= samples
  core /= samples
  surround /= samples
  const gainC = core - surround
  const coherent = Math.hypot(da, db) / Math.max(1, diff)
  const strength = abs / samples
  sharp /= samples
  texture /= samples
  rough /= samples
  if (!target && ((area < 50 && light < 0 && gainC < 4) || (area < 24 && gainC < 7 && light < 22))) return null
  // Reward a distinct rim around a compact body, consistent color change and shading
  // within the hold. Penalize ragged outlines and continued texture outside (chalk).
  const shape = 0.37 * compact + 0.21 * fill - 0.88 * rough - 0.04 * (elongation - 1) - Math.max(0, 1 - area / 220) * 0.3
  const quality = shape + 0.7 * edge + 0.16 * chroma - 0.045 - 0.72 * noise
    + 0.3 * Math.min(1, strength / 50) + 0.26 * Math.max(-0.5, Math.min(1, gainC / 16)) - (target ? 0 : 0.020 * Math.min(25, surround))
    + 0.25 * sharp + 0.58 * texture + (target && uniform ? 0.35 : 0)
    + 0.14 * Math.min(1, Math.max(0, -light / 20)) + 0.13 * (coherent - 0.7)
  const rgb = { r: r / weight, g: g / weight, b: b / weight }
  const full = frame.fullSize ?? frame.image
  const orientation = (Math.atan2(2 * xy, xx - yy) * 90 / Math.PI + 180) % 180
  return {
    x, y, w, h, quality, hold: {
      id: '', center: { u: (x + 0.5) / W, v: (y + 0.5) / H }, outline,
      radius: Math.max(w, h) * 0.5 / W, color: rgbToHex(rgb),
      score: Math.min(1, Math.max(0, quality / 2.3)), facing: null,
      ...guessHoldType(area / (full.width * full.height), w / full.width, elongation, orientation, fill)
    }
  }
}

/** Consume mask in place. A selected color or tap permits smaller, weaker components. */
export function collect(frame: Frame, mask: Uint8Array, queue: Int32Array, min: number, out: Candidate[], target = false) {
  const W = frame.image.width, n = frame.floorRow * W
  for (let start = 0; start < n; start++) {
    if (!mask[start]) continue
    let tail = 1
    queue[0] = start
    mask[start] = 0
    for (let head = 0; head < tail; head++) {
      const i = queue[head]
      if (mask[i - 1] && i % W !== 0) { mask[i - 1] = 0; queue[tail++] = i - 1 }
      if (mask[i + 1] && (i + 1) % W !== 0) { mask[i + 1] = 0; queue[tail++] = i + 1 }
      if (mask[i - W]) { mask[i - W] = 0; queue[tail++] = i - W }
      if (mask[i + W]) { mask[i + W] = 0; queue[tail++] = i + W }
    }
    if (tail < min || tail > n * (frame.fullSize ? 0.21 : 0.06)) continue
    const candidate = component(frame, queue, tail, target)
    if (candidate) out.push(candidate)
  }
}

export function proposeRegions(frame: Frame, valid?: Uint8Array): Candidate[] {
  const { L, A, B, bgL, bgA, bgB, image: { width: W, height: H }, floorRow } = frame
  const n = W * floorRow
  const luma = new Float32Array(n), chromatic = new Float32Array(n), residual = new Float32Array(n)
  const mask = new Uint8Array(n), queue = new Int32Array(n)
  const out: Candidate[] = []
  const min = 16
  function sweep(map: Float32Array, levels: number[]) {
    for (const t of levels) {
      for (let i = 0; i < n; i++) mask[i] = +((!valid || valid[i]) && (t > 0 ? map[i] >= t : map[i] <= t))
      collect(frame, mask, queue, min, out)
    }
  }
  // Coarse medians preserve volumes. A finer 29 px window separates neighboring
  // holds on panels with uneven light. Split bright/dark and chromatic residuals
  // so a shared shadow does not always join two colors into one region.
  for (const fine of [0, 14]) {
    const wallL = fine ? localMean(L, W, H, fine) : bgL
    const wallA = fine ? localMean(A, W, H, fine) : bgA
    const wallB = fine ? localMean(B, W, H, fine) : bgB
    for (let i = W + 1; i < n - W - 1; i++) {
      if (i % W === 0 || i % W === W - 1) continue
      const gain = 1 + Math.max(0, 23 - bgL[i]) * 0.06
      const l = (smooth(L, i, W) - wallL[i]) * gain
      const a = (smooth(A, i, W) - wallA[i]) * gain, b = (smooth(B, i, W) - wallB[i]) * gain
      luma[i] = l
      chromatic[i] = Math.sqrt(a * a + b * b)
      residual[i] = Math.sqrt(l * l + 2 * (a * a + b * b))
    }
    sweep(residual, [10, 18, 30])
    sweep(chromatic, [7, 14, 25])
    sweep(luma, [10, 22, -12, -25])
  }
  // Use the original pixels for fine color boundaries and dim, saturated holds.
  for (let i = 0; i < n; i++) {
    chromatic[i] = Math.sqrt(A[i] ** 2 + B[i] ** 2)
    residual[i] = A[i] - bgA[i]
    luma[i] = B[i] - bgB[i]
  }
  sweep(chromatic, [10, 18, 30])
  sweep(residual, [7, -7])
  sweep(luma, [8, -8])
  for (let i = 0; i < n; i++) chromatic[i] *= 70 / (30 + L[i])
  sweep(chromatic, [9, 17, 30])

  return out
}

export function findRegions(frame: Frame, sensitivity: number, color: DetectRequest['color']): DetectedHold[] {
  const { L, A, B, bgL, bgA, bgB, image: { width: W, height: H, data }, floorRow } = frame
  const best = selectRegions(proposeRegions(frame), W * H, sensitivity)
  // Run after selection. A hint must never displace an all-color detection.
  if (color) {
    const n = W * floorRow
    const mask = new Uint8Array(n), queue = new Int32Array(n)
    const extra: Candidate[] = []
    for (let i = 0; i < n; i++) {
      const contrast = (L[i] - bgL[i]) ** 2 + (A[i] - bgA[i]) ** 2 + (B[i] - bgB[i]) ** 2
      if (contrast >= 9 && matchesRequestedColor({ r: data[i * 4], g: data[i * 4 + 1], b: data[i * 4 + 2] }, color)) mask[i] = 1
    }
    collect(frame, mask, queue, 10, extra, true)
    for (const c of extra.sort(byQuality)) {
      if (c.quality < 0.35 - 0.4 * sensitivity || !matchesRequestedColor(hexToRgb(c.hold.color!), color)) continue
      if (!best.some(p => overlaps(c, p))) best.push(c)
    }
  }
  return best.map((c, i) => ({ ...c.hold, id: 'dh-' + (i + 1) }))
}

function byQuality(a: Candidate, b: Candidate) {
  return b.quality - a.quality
}

function overlaps(c: Candidate, p: Candidate) {
  return ((c.x - p.x) / (c.w + p.w)) ** 2 + ((c.y - p.y) / (c.h + p.h)) ** 2 < 0.33 ** 2
}

function selectRegions(out: Candidate[], area: number, sensitivity: number) {
  // Prefer regions that reappear with similar bounds at several thresholds.
  const best: Candidate[] = []
  const stable = out.filter(c => c.quality > 0.55).sort((a, b) => a.x - b.x)
  for (let j = 0; j < stable.length; j++) {
    const c = stable[j]
    let first = j
    while (first > 0 && stable[first - 1].x >= c.x - c.w * 0.24) first--
    let votes = 0
    for (let k = first; k < stable.length && stable[k].x <= c.x + c.w * 0.24; k++) {
      const p = stable[k]
      if (Math.abs(c.y - p.y) < c.h * 0.24 && p.w > c.w * 0.67 && p.w < c.w * 1.5 && p.h > c.h * 0.67 && p.h < c.h * 1.5) votes++
    }
    c.quality += 0.12 * Math.log(votes / 3)
  }
  // A small chip is more plausible when nearby high-confidence holds are
  // also small. Estimate scale locally to allow for perspective.
  const anchors: Candidate[] = []
  for (const c of out.sort(byQuality)) {
    if (c.quality < 1.7) break
    if (!anchors.some(p => overlaps(c, p))) anchors.push(c)
  }
  for (const c of out) {
    if (c.quality < 0.7) continue
    let scale = 0, sum = 0
    for (const p of anchors) {
      const weight = 1 / (1 + 200 * ((p.x - c.x) ** 2 + (p.y - c.y) ** 2) / area)
      scale += weight * Math.min(42, Math.sqrt(p.w * p.h))
      sum += weight
    }
    const typical = (scale + 20) / (sum + 1)
    c.quality += 0.40 * Math.min(1, sum / 18) * Math.min(1, 15 / typical)
    c.quality += 0.32 * Math.max(-1, Math.min(1, 1 - typical / Math.sqrt(c.w * c.h) * 0.6))
  }
  const ranked = out.sort(byQuality)
  const distinct = ranked.filter(p => p.quality > 1.45)
  for (const c of ranked) {
    if (c.quality < 1.105 - (sensitivity - 0.55) * 0.5) break
    // Two disjoint, well-supported color cores are stronger evidence than
    // a single elongated island connected by shadow or a shared edge.
    if (Math.max(c.w, c.h) > 1.5 * Math.min(c.w, c.h)) {
      const parts = distinct.filter(p => p.w * p.h < c.w * c.h * 0.68 && p.w * p.h > c.w * c.h * 0.25 &&
        Math.abs(p.x - c.x) < c.w * 0.4 && Math.abs(p.y - c.y) < c.h * 0.4)
      if (parts.some(a => parts.some(b => !overlaps(a, b)))) continue
    }
    // Allow a large volume around an already accepted smaller hold.
    if (best.some(p => c.w * c.h < p.w * p.h * 4 && overlaps(c, p))) continue
    best.push(c)
  }
  return best
}

export function guessHoldType(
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

export function matchesRequestedColor(rgb: Rgb, color: NonNullable<DetectRequest['color']>): boolean {
  if (typeof color === 'string') return matchesNamedColor(rgb, color)
  return matchesSample(color.rgb, rgb, color.tolerance ?? 22)
}

