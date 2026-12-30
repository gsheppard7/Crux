import type { DetectionResult, DetectRequest, HoldDetector } from '../contracts/detection'
import { hexToRgb, matchesNamedColor, matchesSample } from '../detect/color'
import { classicalDetector as classicalV1 } from '../detect/detector'
import { groupHoldsIntoRoutes } from '../detect/routes'
import { MAX_HOLD_RADIUS } from '../model/route'

/** Same rule and default tolerance as classical-v1's own filter. */
function matchesColor(hex: string, color: NonNullable<DetectRequest['color']>): boolean {
  const rgb = hexToRgb(hex)
  return typeof color === 'string' ? matchesNamedColor(rgb, color) : matchesSample(color.rgb, rgb, color.tolerance ?? 22)
}

/**
 * The app's detector: classical-v1, with color as an optional filter.
 *
 * It always asks for holds of every color, then groups only the requested ones.
 * Asked for a color plus other holds, classical-v1 itself proposes routes of
 * every color, so its best proposal may not be the color the user picked. The
 * color is passed on, because classical-v1 looks harder for that color.
 */
export const classicalDetector: HoldDetector = {
  id: classicalV1.id,
  async detect(image, request): Promise<DetectionResult> {
    const t0 = performance.now()
    const { color } = request
    const found = await classicalV1.detect(image, { ...request, includeOtherColors: true })
    // Larger than the editor allows, so not a hold. The shaded strip above a mat can look like one.
    const holds = found.holds.filter((h) => h.radius <= MAX_HOLD_RADIUS)
    const wanted = color === null ? holds : holds.filter((h) => h.color !== null && matchesColor(h.color, color))
    return {
      ...found,
      holds: request.includeOtherColors ? holds : wanted,
      routes: groupHoldsIntoRoutes(wanted, {
        floorV: found.wall.floorV,
        imageHeight: image.height,
        metersPerPixel: request.metersPerPixel ?? null,
      }),
      ms: performance.now() - t0,
    }
  },
}
