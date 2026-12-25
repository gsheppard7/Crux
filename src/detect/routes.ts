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

  // Split wide same-color clusters horizontally when separated by a clear gap.
  const finalGroups: ColorItem[][] = []
  for (const c of clusters) {
    for (const g of splitByHorizontalGap(c.items, horizontalSplitGap)) {
      if (g.length >= minRouteHolds) finalGroups.push(g)
    }
  }

  const proposals: RouteProposal[] = finalGroups.map((group) => {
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
    const confidence = Math.max(
      0,
      Math.min(1, 0.35 * colorCohesion + 0.25 * verticalSpan + 0.25 * countScore + 0.15 * endpointBonus),
    )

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

  proposals.sort((a, b) => b.confidence - a.confidence || b.holdIds.length - a.holdIds.length)
  return proposals.map((p, i) => ({ ...p, id: `route-${i + 1}` }))
}
