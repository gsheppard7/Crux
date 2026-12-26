import type { DetectionResult } from '../contracts/detection'
import { createHold, createId } from '../model/route'
import type { Hold, HoldType } from '../model/schema'
import { DEFAULT_DEPTH_CM } from '../planner/grip'

/** Starting guess for grip difficulty, 1 (good) to 5 (poor). A photo does not measure it. */
const DEFAULT_DIFFICULTY: Record<HoldType, number> = {
  jug: 1,
  edge: 2,
  crimp: 3,
  sloper: 3,
  pinch: 3,
  pocket: 3,
  undercling: 3,
  sidepull: 2,
  volume: 2,
  'foot-chip': 2,
  unknown: 3,
}

export interface DetectedRoute {
  holds: Hold[]
  startHoldIds: string[]
  finishHoldIds: string[]
}

/**
 * Turn a detection into editable holds. `routeIndex` picks which proposal is
 * the climb. Holds outside it are kept as off-route unless `includeOthers` is false.
 */
export function detectionToHolds(result: DetectionResult, routeIndex = 0, includeOthers = true): DetectedRoute {
  const route = result.routes[routeIndex]
  const members = new Set(route?.holdIds)
  const kept = includeOthers ? result.holds : result.holds.filter((h) => members.has(h.id))
  const newId = new Map(kept.map((h) => [h.id, createId('h')]))
  const mapIds = (ids: string[] = []) => ids.map((id) => newId.get(id)!)
  return {
    holds: kept.map((h, i) => {
      const best = h.types[0]
      return createHold({
        id: newId.get(h.id),
        label: String(i + 1),
        u: h.center.u,
        v: h.center.v,
        radius: h.radius,
        outline: h.outline,
        type: best.type,
        facingDeg: h.facing?.deg ?? null,
        inRoute: members.has(h.id),
        allowHand: h.usage.hand,
        allowFoot: h.usage.foot,
        difficulty: DEFAULT_DIFFICULTY[best.type],
        depthCm: DEFAULT_DEPTH_CM[best.type],
        confidence: Math.min(h.score, best.p),
        source: 'model',
        color: h.color,
      })
    }),
    startHoldIds: mapIds(route?.startIds),
    finishHoldIds: mapIds(route?.finishIds),
  }
}
