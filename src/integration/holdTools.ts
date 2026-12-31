import type { DetectedHold } from '../contracts/detection'
import { hexToRgb, matchesNamedColor, matchesSample, type NamedColorName, type Rgb } from '../detect/color'
import { groupHoldsIntoRoutes } from '../detect/routes'
import type { Normalized, Size } from '../model/coords'
import { addHold, chooseRouteHolds, DEFAULT_HOLD_RADIUS, MAX_HOLD_RADIUS, MIN_HOLD_RADIUS } from '../model/route'
import type { Hold, Route, RouteImage } from '../model/schema'
import { detectClient } from './detectClient'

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

/** How long to look for the shape of a tapped hold. After this the circle stays. */
export const TAP_LIMIT_MS = 2000

/** Whether a shape is a hold that is already there. Measured against the smaller one, so a hold on a volume is not. */
const alreadyThere = (photo: Size, found: DetectedHold, holds: readonly Hold[]) =>
  holds.some((h) => distance(photo, h, found.center) <= Math.min(h.radius, found.radius) * 0.8)

/**
 * The hold at `point` of the photo, with its outline. If no shape is found
 * there in time, or it belongs to a hold that is already there, this is a circle
 * sized from the holds nearby. It never rejects, so a tap always gives a hold.
 */
export async function segmentTap(photo: RouteImage, point: Normalized, holds: readonly Hold[]): Promise<TappedHold> {
  const circle = circleAt(photo, point, holds)
  if (!photo.dataUrl) return circle
  const limit = new AbortController()
  const timer = window.setTimeout(() => limit.abort(), TAP_LIMIT_MS)
  const tooLate = new Promise<null>((resolve) => limit.signal.addEventListener('abort', () => resolve(null)))
  try {
    const found = await Promise.race([detectClient.segment(photo.dataUrl, point, limit.signal), tooLate])
    if (!found?.outline || found.radius > MAX_HOLD_RADIUS || alreadyThere(photo, found, holds)) return circle
    return { u: found.center.u, v: found.center.v, radius: Math.max(MIN_HOLD_RADIUS, found.radius), outline: found.outline, color: found.color }
  } catch {
    return circle
  } finally {
    window.clearTimeout(timer)
  }
}

/**
 * Give a hold that was just tapped in the shape found for it. A hold the user
 * has moved, resized or deleted since is left alone.
 */
export function shapeTappedHold(route: Route, tapped: Hold, shape: TappedHold): Route {
  const untouched = (h: Hold) => h.id === tapped.id && h.u === tapped.u && h.v === tapped.v && h.radius === tapped.radius && !h.outline
  if (!shape.outline || !route.holds.some(untouched)) return route
  return { ...route, holds: route.holds.map((h) => (untouched(h) ? { ...h, ...shape } : h)) }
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

/** Below this, the planner also calls a hold's type a guess. */
const UNCERTAIN_BELOW = 0.6

/**
 * Detected holds that nobody has checked or corrected yet and that matter to
 * the climb. Holds off the route only do when the feet may use them. Holds in
 * the route come first, then the least certain.
 */
export function uncertainHolds(route: Route): Hold[] {
  return route.holds
    .filter((h) => h.source === 'model' && h.confidence < UNCERTAIN_BELOW && (h.inRoute || route.footRule === 'open'))
    .sort(
      (a, b) =>
        Number(b.inRoute) - Number(a.inRoute) || a.confidence - b.confidence || b.v - a.v || a.u - b.u || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
    )
}

/**
 * Holds that may be another part of the same physical hold, nearest first. Much
 * larger or smaller ones are left out, because a hold on a volume is its own hold.
 */
export function mergePartners(route: Route, hold: Hold): Hold[] {
  return route.holds
    .filter((h) => h.id !== hold.id)
    .map((h) => ({ h, small: Math.min(h.radius, hold.radius), gap: distance(route.image, h, hold) - h.radius - hold.radius }))
    .filter(({ h, small, gap }) => gap <= small / 2 && small * 3 >= Math.max(h.radius, hold.radius))
    .sort((a, b) => a.gap - b.gap || (a.h.id < b.h.id ? -1 : 1))
    .map(({ h }) => h)
}

/** Where the user is in checking the uncertain holds. */
export interface HoldReview {
  id: string
  /** Shown once `id` is settled. Undo makes `id` uncertain again, which goes back to it. */
  next?: string | null
  /** The hold that `id` is about to be merged with. */
  mergeWith?: string
}

export interface ReviewStep {
  hold: Hold
  index: number
  total: number
  /** The uncertain hold after this one, or null if this is the only one. */
  nextId: string | null
  partners: Hold[]
  /** Chosen for a merge, which still has to be confirmed. */
  partner: Hold | undefined
}

/** The hold to check now, or null when none is left. */
export function reviewStep(route: Route, review: HoldReview): ReviewStep | null {
  const queue = uncertainHolds(route)
  const find = (id: string | null | undefined) => queue.find((h) => h.id === id)
  const hold = find(review.id) ?? find(review.next) ?? queue[0]
  if (!hold) return null
  const index = queue.indexOf(hold)
  const partners = mergePartners(route, hold)
  return {
    hold,
    index,
    total: queue.length,
    nextId: queue.length > 1 ? queue[(index + 1) % queue.length].id : null,
    partners,
    partner: hold.id === review.id ? partners.find((h) => h.id === review.mergeWith) : undefined,
  }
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
