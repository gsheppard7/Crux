import type { DetectedHold } from '../contracts/detection'
import { hexToRgb, matchesNamedColor, matchesSample, type NamedColorName, type Rgb } from '../detect/color'
import { groupHoldsIntoRoutes } from '../detect/routes'
import type { Normalized, Size } from '../model/coords'
import { addHold, chooseRouteHolds, DEFAULT_HOLD_RADIUS } from '../model/route'
import type { Hold, Route, RouteImage } from '../model/schema'

/** The shape of a hold found under a finger. */
export type TappedHold = Pick<Hold, 'u' | 'v' | 'radius' | 'outline' | 'color'>

/** How many neighbors decide the size of a circle. */
const NEIGHBORS = 5

/** Distance as a fraction of the image width, the unit of `Hold.radius`. */
const distance = (image: Size, a: Normalized, b: Normalized) => Math.hypot(a.u - b.u, ((a.v - b.v) * image.height) / image.width)

/** A circle at `point` with the typical size of the holds around it. Volumes are left out, because they are much larger. */
export function circleAt(photo: Size, point: Normalized, holds: readonly Hold[]): TappedHold {
  const radii = holds
    .filter((h) => h.type !== 'volume')
    .map((h) => ({ radius: h.radius, away: distance(photo, h, point) }))
    .sort((a, b) => a.away - b.away)
    .slice(0, NEIGHBORS)
    .map((h) => h.radius)
    .sort((a, b) => a - b)
  const radius = radii.length > 0 ? radii[Math.floor((radii.length - 1) / 2)] : DEFAULT_HOLD_RADIUS
  return { u: point.u, v: point.v, radius, outline: null, color: null }
}

/**
 * The hold at `point` of the photo. For now this is a circle sized from the
 * holds nearby. It is asynchronous so that real segmentation can replace it
 * without a change to its callers.
 */
export async function segmentTap(photo: RouteImage, point: Normalized, holds: readonly Hold[]): Promise<TappedHold> {
  return circleAt(photo, point, holds)
}

/**
 * Add a tapped hold. `seen` are the holds when the finger went down: if another
 * tap has since put a hold on the same spot, this one was a double tap.
 */
export function addTappedHold(route: Route, seen: readonly Hold[], hold: Hold): Route {
  const known = new Set(seen.map((h) => h.id))
  const doubled = route.holds.some((h) => !known.has(h.id) && distance(route.image, h, hold) <= Math.max(h.radius, hold.radius) * 0.8)
  return doubled ? route : addHold(route, hold)
}

/** The holds of a color. Uses the detector's own rules, so this agrees with detecting only that color. */
export function holdsOfColor(holds: readonly Hold[], color: NamedColorName | Rgb): string[] {
  return holds
    .filter((h) => {
      if (h.color === null) return false
      const rgb = hexToRgb(h.color)
      return typeof color === 'string' ? matchesNamedColor(rgb, color) : matchesSample(color, rgb)
    })
    .map((h) => h.id)
}

/** The likely start and finish among the holds in the route, by the same rule as a new detection. */
function suggestEndpoints(route: Route): { startIds: string[]; finishIds: string[] } {
  const members = route.holds
    .filter((h) => h.inRoute)
    .map(
      (h): DetectedHold => ({
        id: h.id,
        center: { u: h.u, v: h.v },
        radius: h.radius,
        outline: null,
        // One color, because these holds are already known to be one route.
        color: '#808080',
        score: h.confidence,
        types: [{ type: h.type, p: 1 }],
        facing: null,
        usage: { hand: h.allowHand, foot: h.allowFoot },
      }),
    )
  const [whole] = groupHoldsIntoRoutes(members, {
    floorV: route.wall.floorV,
    imageHeight: route.image.height,
    metersPerPixel: route.wall.metersPerPixel,
    minRouteHolds: 1,
    horizontalSplitGap: 0,
    enableOverlapSplit: false,
  })
  return { startIds: whole?.startIds ?? [], finishIds: whole?.finishIds ?? [] }
}

/**
 * Make holds that are already on the photo the route, with a likely start and
 * finish, so that another color needs no new detection. A start or finish the
 * user chose stays while it is in the route, and one they emptied stays empty.
 */
export function chooseColorRoute(route: Route, ids: Iterable<string>): Route {
  const next = chooseRouteHolds(route, ids)
  if (next === route) return route
  const { startIds, finishIds } = suggestEndpoints(next)
  const pick = (suggested: string[], kept: string[], before: string[], edited = false) =>
    edited && (kept.length > 0 || before.length === 0) ? kept : suggested
  return {
    ...next,
    startHoldIds: pick(startIds, next.startHoldIds, route.startHoldIds, route.startEdited),
    finishHoldIds: pick(finishIds, next.finishHoldIds, route.finishHoldIds, route.finishEdited),
  }
}
