import type { DetectedHold, RouteProposal } from '../contracts/detection'
import { hexToRgb, rgbToLab, type Lab } from './color'

export interface RouteGroupingOptions {
  /** Normalized floor/mat line; null treats bottom of image (1.0) as floor. */
  floorV: number | null
  /** Original image height & scale for min start-hold height heuristic. */
  imageHeight?: number
  metersPerPixel?: number | null
  /** Maximum Lab route distance for merging two holds into one color cluster. */
  colorThreshold?: number
  /** Minimum holds to keep a cluster as a RouteProposal. */
  minRouteHolds?: number
  /**
   * Horizontal gap (fraction of image width) above which a same-color cluster
   * splits into two separate RouteProposals (handles two same-color problems).
   */
  horizontalSplitGap?: number
  /**
   * Enable G-005 2-line decomposition for overlapping same-color routes.
   * Defaults to true; set to false to run the pre-G-005 grouping baseline.
   */
  enableOverlapSplit?: boolean
}

interface ColorItem {
  hold: DetectedHold
  lab: Lab
  chroma: number
}

function chromaOf(lab: Lab): number {
  return Math.hypot(lab.a, lab.b)
}

/**
 * Perceptual distance tuned for route grouping: down-weights lightness (L) on
 * chromatic holds so shaded and lit holds of one route stay together, while
 * keeping achromatic holds (white, gray, black) separated by L.
 */
export function routeColorDistance(a: Lab, b: Lab): number {
  const ca = chromaOf(a)
  const cb = chromaOf(b)
  const aAchromatic = ca < 12
  const bAchromatic = cb < 12
  const dL = a.L - b.L
  const da = a.a - b.a
  const db = a.b - b.b
  if (aAchromatic && bAchromatic) {
    return Math.hypot(dL, da, db)
  }
  if (aAchromatic !== bAchromatic) {
    // Penalize mixing gray/white/black holds into a saturated color route.
    return Math.hypot(dL, 1.35 * da, 1.35 * db) + 12
  }
  return Math.hypot(0.35 * dL, 1.1 * da, 1.1 * db)
}

function meanLab(items: readonly ColorItem[]): Lab {
  let L = 0
  let a = 0
  let b = 0
  for (const it of items) {
    L += it.lab.L
    a += it.lab.a
    b += it.lab.b
  }
  const n = items.length || 1
  return { L: L / n, a: a / n, b: b / n }
}

/** Split a same-color cluster when two subsets have a wide horizontal gap. */
function splitByHorizontalGap(items: readonly ColorItem[], gapThreshold: number): ColorItem[][] {
  if (items.length < 4 || gapThreshold <= 0) return [items.slice()]
  const sorted = [...items].sort((x, y) => x.hold.center.u - y.hold.center.u || x.hold.id.localeCompare(y.hold.id))
  const groups: ColorItem[][] = [[sorted[0]!]]
  for (let i = 1; i < sorted.length; i++) {
    const prev = sorted[i - 1]!
    const curr = sorted[i]!
    const gap = curr.hold.center.u - prev.hold.center.u
    if (gap >= gapThreshold) {
      groups.push([curr])
    } else {
      groups[groups.length - 1]!.push(curr)
    }
  }
  // Keep only non-trivial sub-groups if splitting produced real multi-hold routes.
  if (groups.length > 1 && groups.every((g) => g.length >= 2)) {
    return groups
  }
  return [items.slice()]
}

interface LineFit {
  intercept: number
  slope: number
}

function evalLine(line: LineFit, v: number): number {
  return line.intercept + line.slope * v
}

function varianceV(items: readonly ColorItem[]): number {
  if (items.length === 0) return 0
  let sum = 0
  for (const it of items) sum += it.hold.center.v
  const mean = sum / items.length
  let sq = 0
  for (const it of items) {
    const dv = it.hold.center.v - mean
    sq += dv * dv
  }
  return sq / items.length
}

function verticalSpanOf(items: readonly ColorItem[]): { minV: number; maxV: number; span: number } {
  let minV = 1
  let maxV = 0
  for (const it of items) {
    const v = it.hold.center.v
    if (v < minV) minV = v
    if (v > maxV) maxV = v
  }
  return { minV, maxV, span: Math.max(0, maxV - minV) }
}

function fitLineUofV(items: readonly ColorItem[]): LineFit | null {
  if (items.length < 2) return null
  let sumV = 0
  let sumU = 0
  for (const it of items) {
    sumV += it.hold.center.v
    sumU += it.hold.center.u
  }
  const meanV = sumV / items.length
  const meanU = sumU / items.length
  let num = 0
  let den = 0
  for (const it of items) {
    const dv = it.hold.center.v - meanV
    num += dv * (it.hold.center.u - meanU)
    den += dv * dv
  }
  if (den < 1e-6) return null
  const slope = num / den
  const intercept = meanU - slope * meanV
  if (!Number.isFinite(slope) || !Number.isFinite(intercept)) return null
  return { intercept, slope }
}

function lineFromPoints(a: ColorItem, b: ColorItem): LineFit | null {
  const dv = b.hold.center.v - a.hold.center.v
  if (Math.abs(dv) < 0.1) return null
  const slope = (b.hold.center.u - a.hold.center.u) / dv
  const intercept = a.hold.center.u - slope * a.hold.center.v
  if (!Number.isFinite(slope) || !Number.isFinite(intercept) || Math.abs(slope) > 3) return null
  return { intercept, slope }
}

function lineSse(items: readonly ColorItem[], line: LineFit): number {
  let sse = 0
  for (const it of items) {
    const err = it.hold.center.u - evalLine(line, it.hold.center.v)
    sse += err * err
  }
  return sse
}

/**
 * Split a same-color cluster containing two overlapping or crossing routes
 * (e.g., X-crossing or closely spaced parallel problems) without a wide
 * horizontal gap. Uses deterministic 2-line fitting u = a + b*v and only
 * splits when both tracks are tight, vertically overlapping, and clearly
 * separated at both ends.
 */
function splitOverlappingSameColor(items: readonly ColorItem[]): ColorItem[][] {
  if (items.length < 6) return [items.slice()]
  const sorted = [...items].sort(
    (a, b) => a.hold.center.v - b.hold.center.v || a.hold.center.u - b.hold.center.u || a.hold.id.localeCompare(b.hold.id),
  )
  const total = verticalSpanOf(sorted)
  if (total.span < 0.35) return [items.slice()]

  const singleLine = fitLineUofV(sorted)
  if (!singleLine) return [items.slice()]
  const r1 = Math.sqrt(lineSse(sorted, singleLine) / sorted.length)
  if (r1 < 0.1) return [items.slice()]

  const seeds: [LineFit, LineFit][] = []

  // Seed 1: split by sign of residual around the single-line fit.
  const pos: ColorItem[] = []
  const neg: ColorItem[] = []
  for (const it of sorted) {
    if (it.hold.center.u >= evalLine(singleLine, it.hold.center.v)) pos.push(it)
    else neg.push(it)
  }
  const s1a = fitLineUofV(pos)
  const s1b = fitLineUofV(neg)
  if (s1a && s1b && Math.abs(s1a.slope) <= 3 && Math.abs(s1b.slope) <= 3) {
    seeds.push([s1a, s1b])
  }

  // Seeds 2 & 3: pair top-2 and bottom-2 holds in parallel and crossing configs.
  const topPair = [sorted[0]!, sorted[1]!].sort((a, b) => a.hold.center.u - b.hold.center.u || a.hold.id.localeCompare(b.hold.id))
  const botPair = [sorted[sorted.length - 2]!, sorted[sorted.length - 1]!].sort(
    (a, b) => a.hold.center.u - b.hold.center.u || a.hold.id.localeCompare(b.hold.id),
  )
  const pA = lineFromPoints(topPair[0]!, botPair[0]!)
  const pB = lineFromPoints(topPair[1]!, botPair[1]!)
  if (pA && pB) seeds.push([pA, pB])
  const xA = lineFromPoints(topPair[0]!, botPair[1]!)
  const xB = lineFromPoints(topPair[1]!, botPair[0]!)
  if (xA && xB) seeds.push([xA, xB])

  let best: { groups: [ColorItem[], ColorItem[]]; rms: number } | null = null

  for (const seed of seeds) {
    let l1 = seed[0]
    let l2 = seed[1]
    let g1: ColorItem[] = []
    let g2: ColorItem[] = []
    let prevKey = ''
    let valid = true

    for (let iter = 0; iter < 6; iter++) {
      g1 = []
      g2 = []
      for (const it of sorted) {
        const d1 = Math.abs(it.hold.center.u - evalLine(l1, it.hold.center.v))
        const d2 = Math.abs(it.hold.center.u - evalLine(l2, it.hold.center.v))
        if (d1 <= d2) g1.push(it)
        else g2.push(it)
      }
      if (g1.length < 3 || g2.length < 3) {
        valid = false
        break
      }
      const key = g1.map((it) => it.hold.id).join(',')
      const next1 = fitLineUofV(g1)
      const next2 = fitLineUofV(g2)
      if (!next1 || !next2) {
        valid = false
        break
      }
      l1 = next1
      l2 = next2
      if (key === prevKey) break
      prevKey = key
    }

    if (!valid || Math.abs(l1.slope) > 3 || Math.abs(l2.slope) > 3) continue
    if (varianceV(g1) <= 0.01 || varianceV(g2) <= 0.01) continue

    const span1 = verticalSpanOf(g1)
    const span2 = verticalSpanOf(g2)
    if (span1.span < 0.3 || span2.span < 0.3) continue
    if (span1.span < 0.6 * total.span || span2.span < 0.6 * total.span) continue

    const vLow = Math.max(span1.minV, span2.minV)
    const vHigh = Math.min(span1.maxV, span2.maxV)
    if (vHigh - vLow < 0.25) continue

    const sepLow = Math.abs(evalLine(l1, vLow) - evalLine(l2, vLow))
    const sepHigh = Math.abs(evalLine(l1, vHigh) - evalLine(l2, vHigh))
    if (Math.min(sepLow, sepHigh) < 0.12 || (sepLow + sepHigh) * 0.5 < 0.16) continue

    const r2 = Math.sqrt((lineSse(g1, l1) + lineSse(g2, l2)) / sorted.length)
    if (r2 > 0.45 * r1 || r2 > 0.045) continue

    if (!best || r2 < best.rms) {
      best = { groups: [g1, g2], rms: r2 }
    }
  }

  if (!best) return [items.slice()]

  const meanU = (g: readonly ColorItem[]) => g.reduce((s, it) => s + it.hold.center.u, 0) / g.length
  return [...best.groups].sort((a, b) => meanU(a) - meanU(b) || a[0]!.hold.id.localeCompare(b[0]!.hold.id))
}

function assignStartFinish(
  holds: readonly DetectedHold[],
  floorV: number | null,
  imageHeight?: number,
  metersPerPixel?: number | null,
): { startIds: string[]; finishIds: string[] } {
  const handHolds = holds.filter((h) => h.usage.hand).sort((a, b) => a.center.v - b.center.v || a.id.localeCompare(b.id))
  if (handHolds.length === 0) return { startIds: [], finishIds: [] }

  const finishIds = [handHolds[0]!.id]
  const effectiveFloor = floorV ?? 1
  const minAboveV =
    metersPerPixel != null && metersPerPixel > 0 && imageHeight != null && imageHeight > 0
      ? 0.45 / (imageHeight * metersPerPixel)
      : 0.08

  const startCandidates = handHolds
    .filter((h) => h.id !== finishIds[0] && h.center.v < effectiveFloor - minAboveV)
    .sort((a, b) => b.center.v - a.center.v || a.id.localeCompare(b.id))

  const startIds = startCandidates.slice(0, 2).map((h) => h.id)
  return { startIds, finishIds }
}

/**
 * Deterministic color + spatial grouping of detected holds into RouteProposals.
 * Returns proposals ordered best-first by confidence.
 */
export function groupHoldsIntoRoutes(
  holds: readonly DetectedHold[],
  options: RouteGroupingOptions,
): RouteProposal[] {
  const colorThreshold = options.colorThreshold ?? 18
  const minRouteHolds = options.minRouteHolds ?? 2
  const horizontalSplitGap = options.horizontalSplitGap ?? 0.28
  const enableOverlapSplit = options.enableOverlapSplit ?? true

  const items: ColorItem[] = []
  for (const hold of holds) {
    if (!hold.color) continue
    const lab = rgbToLab(hexToRgb(hold.color))
    items.push({ hold, lab, chroma: chromaOf(lab) })
  }
  if (items.length === 0) return []

  // Sort deterministically so cluster seeding is reproducible:
  // more saturated, higher-score holds seed clusters first.
  items.sort((a, b) => b.chroma - a.chroma || b.hold.score - a.hold.score || a.hold.id.localeCompare(b.hold.id))

  const clusters: { items: ColorItem[]; centroid: Lab }[] = []
  for (const item of items) {
    let bestIdx = -1
    let bestDist = Infinity
    for (let i = 0; i < clusters.length; i++) {
      const d = routeColorDistance(item.lab, clusters[i]!.centroid)
      if (d < bestDist && d <= colorThreshold) {
        bestDist = d
        bestIdx = i
      }
    }
    if (bestIdx >= 0) {
      const c = clusters[bestIdx]!
      c.items.push(item)
      c.centroid = meanLab(c.items)
    } else {
      clusters.push({ items: [item], centroid: item.lab })
    }
  }

  // Split wide same-color clusters horizontally first; if still merged, try
  // deterministic 2-line decomposition for overlapping/crossing same-color routes.
  const finalGroups: { items: ColorItem[]; ambiguousSplit: boolean }[] = []
  for (const c of clusters) {
    const hGroups = splitByHorizontalGap(c.items, horizontalSplitGap)
    if (hGroups.length > 1) {
      for (const g of hGroups) {
        if (g.length >= minRouteHolds) finalGroups.push({ items: g, ambiguousSplit: false })
      }
      continue
    }
    const oGroups = enableOverlapSplit ? splitOverlappingSameColor(c.items) : [c.items.slice()]
    const ambiguousSplit = oGroups.length > 1
    for (const g of oGroups) {
      if (g.length >= minRouteHolds) finalGroups.push({ items: g, ambiguousSplit })
    }
  }

  const proposals: RouteProposal[] = finalGroups.map(({ items: group, ambiguousSplit }) => {
    const groupHolds = group.map((g) => g.hold)
    const centroid = meanLab(group)
    const meanDist =
      group.reduce((s, g) => s + routeColorDistance(g.lab, centroid), 0) / group.length
    const colorCohesion = Math.max(0, Math.min(1, 1 - meanDist / (colorThreshold * 1.35)))

    let minV = 1
    let maxV = 0
    for (const h of groupHolds) {
      if (h.center.v < minV) minV = h.center.v
      if (h.center.v > maxV) maxV = h.center.v
    }
    const verticalSpan = Math.min(1, (maxV - minV) / 0.55)
    // Climbing problems typically have ~4-25 holds; softly reward that range.
    const countScore =
      groupHolds.length >= 4 && groupHolds.length <= 28
        ? 1
        : groupHolds.length < 4
          ? 0.45 + 0.15 * groupHolds.length
          : Math.max(0.35, 1 - (groupHolds.length - 28) / 80)

    const { startIds, finishIds } = assignStartFinish(
      groupHolds,
      options.floorV,
      options.imageHeight,
      options.metersPerPixel,
    )
    const endpointBonus = startIds.length > 0 && finishIds.length > 0 ? 1 : 0.65
    const rawConfidence = Math.max(
      0,
      Math.min(1, 0.35 * colorCohesion + 0.25 * verticalSpan + 0.25 * countScore + 0.15 * endpointBonus),
    )
    const confidence = ambiguousSplit ? rawConfidence * 0.8 : rawConfidence

    // Pick representative hex color closest to cluster centroid.
    let rep = group[0]!
    let repDist = Infinity
    for (const g of group) {
      const d = routeColorDistance(g.lab, centroid)
      if (d < repDist) {
        repDist = d
        rep = g
      }
    }

    return {
      id: '',
      color: rep.hold.color,
      holdIds: groupHolds.map((h) => h.id),
      startIds,
      finishIds,
      confidence,
    }
  })

  proposals.sort(
    (a, b) =>
      b.confidence - a.confidence ||
      b.holdIds.length - a.holdIds.length ||
      (a.color ?? '').localeCompare(b.color ?? '') ||
      (a.holdIds[0] ?? '').localeCompare(b.holdIds[0] ?? ''),
  )
  return proposals.map((p, i) => ({ ...p, id: `route-${i + 1}` }))
}
