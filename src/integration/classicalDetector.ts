import type { DetectionResult, HoldDetector } from '../contracts/detection'
import { detectHoldsFromImageData } from '../detect/detect'

const ID = 'classical-color-v1'

/** The color-segmentation detector behind the shared contract. It needs a color. */
export const classicalDetector: HoldDetector = {
  id: ID,
  async detect(image, request): Promise<DetectionResult> {
    const t0 = performance.now()
    if (request.color === null) {
      return {
        detectorId: ID,
        holds: [],
        routes: [],
        wall: { floorV: null, angleDeg: null, metersPerPixel: null, homography: null },
        warnings: ['Pick a route color first. This detector cannot search every color.'],
        ms: performance.now() - t0,
      }
    }
    const found = detectHoldsFromImageData(image, { ...request, color: request.color })
    const members = found.holds.filter((h) => h.inRoute)
    return {
      detectorId: ID,
      holds: found.holds.map((h) => ({
        id: h.id,
        center: { u: h.u, v: h.v },
        radius: h.radius,
        outline: h.outline,
        color: h.color,
        // This detector has one confidence, for its type guess. It has no separate hold score.
        score: h.confidence,
        types: [{ type: h.type, p: h.confidence }],
        facing: h.facingDeg === null ? null : { deg: h.facingDeg, confidence: h.confidence },
        usage: { hand: h.allowHand, foot: h.allowFoot },
      })),
      routes:
        members.length === 0
          ? []
          : [
              {
                id: 'requested-color',
                color: members[0].color,
                holdIds: members.map((h) => h.id),
                startIds: found.startHoldIds,
                finishIds: found.finishHoldIds,
                confidence: members.reduce((sum, h) => sum + h.confidence, 0) / members.length,
              },
            ],
      wall: { floorV: found.floorV, angleDeg: null, metersPerPixel: null, homography: null },
      warnings: found.warnings,
      ms: performance.now() - t0,
    }
  },
}
