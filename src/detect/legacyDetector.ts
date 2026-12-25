import {
  DetectionResultSchema,
  type DetectRequest,
  type DetectedHold,
  type DetectionResult,
  type HoldDetector,
  type RouteProposal,
} from '../contracts/detection'
import { rgbToHex } from './color'
import { detectHoldsFromImageData } from './detect'

function clamp01(n: number): number {
  if (!Number.isFinite(n)) return 0
  return Math.max(0, Math.min(1, n))
}

function emptyResult(detectorId: string, warning: string, ms: number): DetectionResult {
  return {
    detectorId,
    holds: [],
    routes: [],
    wall: {
      floorV: null,
      angleDeg: null,
      metersPerPixel: null,
      homography: null,
    },
    warnings: [warning],
    ms: Math.max(0, ms),
  }
}

/**
 * Contract adapter around the existing color-based detector (classical-v0).
 * Used by the G-001 evaluation harness to establish a reproducible baseline
 * without modifying legacy UI callers.
 */
export const legacyClassicalDetector: HoldDetector = {
  id: 'classical-v0',
  async detect(image: ImageData, request: DetectRequest): Promise<DetectionResult> {
    const t0 = performance.now()
    if (request.color == null) {
      return emptyResult(
        this.id,
        'classical-v0 requires request.color; multi-color auto detection is planned for G-003.',
        performance.now() - t0,
      )
    }

    try {
      const legacy = detectHoldsFromImageData(image, {
        color: request.color,
        sensitivity: request.sensitivity,
        includeOtherColors: request.includeOtherColors,
        metersPerPixel: request.metersPerPixel,
        wallAngleDeg: request.wallAngleDeg,
      })

      const holds: DetectedHold[] = legacy.holds.map((h) => {
        const confidence = clamp01(h.confidence)
        const outline =
          h.outline && h.outline.length >= 3
            ? h.outline.slice(0, 48).map((p) => ({ u: clamp01(p.u), v: clamp01(p.v) }))
            : null
        const color = h.color && /^#[0-9a-f]{6}$/i.test(h.color) ? h.color.toLowerCase() : null
        const facing =
          h.facingDeg == null
            ? null
            : { deg: ((h.facingDeg % 360) + 360) % 360, confidence }

        return {
          id: h.id,
          center: { u: clamp01(h.u), v: clamp01(h.v) },
          radius: Math.max(0.001, Math.min(0.5, Number.isFinite(h.radius) ? h.radius : 0.02)),
          outline,
          color,
          // classical-v0 has no separate objectness score; reuse type confidence conservatively.
          score: confidence,
          types: [{ type: h.type, p: confidence }],
          facing,
          usage: { hand: h.allowHand, foot: h.allowFoot },
        }
      })

      const inRouteIds = legacy.holds.filter((h) => h.inRoute).map((h) => h.id)
      const memberSet = new Set(inRouteIds)
      const startIds = legacy.startHoldIds.filter((id) => memberSet.has(id))
      const finishIds = legacy.finishHoldIds.filter((id) => memberSet.has(id))
      const routeColor =
        typeof request.color === 'object'
          ? rgbToHex(request.color.rgb).toLowerCase()
          : holds.find((h) => memberSet.has(h.id) && h.color != null)?.color ?? null

      const routes: RouteProposal[] =
        inRouteIds.length > 0
          ? [
              {
                id: 'route-1',
                color: routeColor,
                holdIds: inRouteIds,
                startIds,
                finishIds,
                confidence: 0.5,
              },
            ]
          : []

      const result: DetectionResult = {
        detectorId: this.id,
        holds,
        routes,
        wall: {
          floorV: legacy.floorV == null ? null : clamp01(legacy.floorV),
          angleDeg: null,
          metersPerPixel: null,
          homography: null,
        },
        warnings: legacy.warnings,
        ms: Math.max(0, performance.now() - t0),
      }

      const parsed = DetectionResultSchema.safeParse(result)
      if (!parsed.success) {
        return emptyResult(
          this.id,
          `classical-v0 output failed contract validation: ${parsed.error.issues[0]?.message ?? 'unknown error'}`,
          performance.now() - t0,
        )
      }
      return parsed.data
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      return emptyResult(this.id, `classical-v0 failed: ${msg}`, performance.now() - t0)
    }
  },
}
