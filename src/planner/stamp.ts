import type { ClimberProfile } from '../climber/profile'
import { createId } from '../model/route'
import type { Route } from '../model/schema'

/** 53-bit string hash (cyrb53). Detects edits; not for security. */
function hash(text: string): string {
  let a = 0xdeadbeef
  let b = 0x41c6ce57
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i)
    a = Math.imul(a ^ c, 2654435761)
    b = Math.imul(b ^ c, 1597334677)
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909)
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909)
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36)
}

/**
 * Identifies the inputs a plan was made from, so an outdated plan can be
 * flagged. Covers everything `planBeta` reads, plus hold labels, which appear
 * in move titles. Leaves out what cannot change a plan: names, notes, colors,
 * outlines, the photo itself, the video, studio progress, dismissed spots, and
 * the weight and age that older profiles still have.
 *
 * Raise the version when the planner itself changes, so that plans from the old
 * model show as outdated. v3: support before release, contact quality, fatigue.
 */
export function planStamp(route: Route, profile: ClimberProfile): string {
  const holds = route.holds.map((h) => [
    h.id,
    h.label,
    h.u,
    h.v,
    h.radius,
    h.type,
    h.facingDeg,
    h.inRoute,
    h.allowHand,
    h.allowFoot,
    h.difficulty,
    h.depthCm,
    h.confidence,
    h.source,
    h.patches,
  ])
  const { name: _name, version: _version, weightKg: _weight, ageYears: _age, ...body } = profile
  const climber = Object.entries(body).sort(([a], [b]) => (a < b ? -1 : 1))
  const { angleDeg, metersPerPixel, scaleSource, floorV } = route.wall
  return `v3:${hash(
    JSON.stringify([
      route.id,
      [route.image.width, route.image.height],
      [angleDeg, metersPerPixel, scaleSource, floorV],
      route.footRule,
      route.startHoldIds,
      route.finishHoldIds,
      holds,
      climber,
    ]),
  )}`
}

/**
 * The same route as a new climb, so saving it cannot replace one that already
 * has its ID. The stamp includes the ID, so a plan that was current is stamped
 * again. An outdated plan stays outdated. A post belongs to the climb it was
 * made from, so the copy is not posted yet.
 */
export function copyAsNewClimb(route: Route, id = createId('r')): Route {
  const { session, studio } = route
  const copy = { ...route, id, ...(studio && { studio: { ...studio, postId: null } }) }
  if (!session?.plan || session.stamp !== planStamp(route, session.climber)) return copy
  return { ...copy, session: { ...session, stamp: planStamp(copy, session.climber) } }
}

/** A second climb with the same holds, color and beta. The video shows the first one, so it is left out. */
export function duplicateRoute(route: Route, now = new Date().toISOString()): Route {
  const { video: _video, ...rest } = copyAsNewClimb(route)
  return { ...rest, name: `${route.name.slice(0, 115)} copy`, createdAt: now, updatedAt: now }
}
