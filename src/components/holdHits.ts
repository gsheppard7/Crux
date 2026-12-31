import { clamp, normalizedToScreen, panBy, radiusToScreen, viewTransform, type Point, type Size, type ViewState, type ViewTransform } from '../model/coords'
import type { Hold, Route } from '../model/schema'

/*
 * Which holds a tap or a key can mean. Nothing here depends on the order of
 * the holds or on which one is painted on top, so an enclosed or covered hold
 * is always among the answers.
 */

/** Holds are never drawn smaller than this. */
export const MIN_DRAWN_RADIUS_PX = 3
/** Between holds, a near miss this close to a tie does not say which one was meant. */
const TIE_PX = 6

export interface HoldHit {
  hold: Hold
  /** The point is on the hold as drawn, not only near it. */
  precise: boolean
  /** Drawn size, in square px. */
  area: number
  /** Distance to the hold's edge, in px, from either side. */
  edge: number
}

interface Shape {
  center: Point
  radius: number
  outline: Point[] | null
}

const byId = (a: Hold, b: Hold) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y)

function drawnShape(hold: Hold, t: ViewTransform, image: Size): Shape {
  return {
    center: normalizedToScreen(t, image, hold),
    radius: Math.max(MIN_DRAWN_RADIUS_PX, radiusToScreen(t, image, hold.radius)),
    outline: hold.outline && hold.outline.length >= 3 ? hold.outline.map((p) => normalizedToScreen(t, image, p)) : null,
  }
}

const sides = (points: Point[]) => points.map((a, i) => [a, points[(i + 1) % points.length]] as const)

function insidePolygon(points: Point[], p: Point): boolean {
  let inside = false
  for (const [a, b] of sides(points)) {
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside
  }
  return inside
}

function distanceToSide(p: Point, a: Point, b: Point): number {
  const dx = b.x - a.x
  const dy = b.y - a.y
  const length2 = dx * dx + dy * dy
  const k = length2 === 0 ? 0 : clamp(((p.x - a.x) * dx + (p.y - a.y) * dy) / length2, 0, 1)
  return distance(p, { x: a.x + k * dx, y: a.y + k * dy })
}

const contains = (shape: Shape, p: Point) => (shape.outline ? insidePolygon(shape.outline, p) : distance(p, shape.center) <= shape.radius)

const edgeDistance = (shape: Shape, p: Point) =>
  shape.outline ? Math.min(...sides(shape.outline).map(([a, b]) => distanceToSide(p, a, b))) : Math.abs(distance(p, shape.center) - shape.radius)

const areaOf = ({ outline, radius }: Shape) =>
  outline ? Math.abs(sides(outline).reduce((sum, [a, b]) => sum + a.x * b.y - b.x * a.y, 0)) / 2 : Math.PI * radius * radius

/**
 * Every hold at `p`, or with its center within `reach` px of it. Holds under
 * the point come first, then smaller ones, then the nearest edge, then the ID.
 */
export function holdHits(holds: readonly Hold[], t: ViewTransform, image: Size, p: Point, reach: number): HoldHit[] {
  const hits: HoldHit[] = []
  for (const hold of holds) {
    const shape = drawnShape(hold, t, image)
    const precise = contains(shape, p)
    if (!precise && distance(p, shape.center) > Math.max(shape.radius, reach)) continue
    hits.push({ hold, precise, area: areaOf(shape), edge: edgeDistance(shape, p) })
  }
  return hits.sort((a, b) => Number(b.precise) - Number(a.precise) || a.area - b.area || a.edge - b.edge || byId(a.hold, b.hold))
}

/**
 * The holds a tap at `p` can mean. One answer is clear enough to act on. The
 * enlarged `reach` is a fallback: it counts when no hold is under the point,
 * and for a hold too small to hit that sits on the larger one under the point.
 */
export function tapCandidates(holds: readonly Hold[], t: ViewTransform, image: Size, p: Point, reach: number): Hold[] {
  const hits = holdHits(holds, t, image, p, reach)
  const under = hits.filter((h) => h.precise)
  if (under.length === 0) {
    const nearest = Math.min(...hits.map((h) => h.edge))
    return hits.filter((h) => h.edge <= nearest + TIE_PX).map((h) => h.hold)
  }
  const sitsOnOne = (hit: HoldHit) => {
    const center = normalizedToScreen(t, image, hit.hold)
    return under.some((u) => u.area > hit.area && contains(drawnShape(u.hold, t, image), center))
  }
  return hits.filter((h) => h.precise || sitsOnOne(h)).map((h) => h.hold)
}

/** Offset from one hold to another in image widths, the unit of `Hold.radius`. */
const offset = (image: Size, from: Hold, to: Hold): Point => ({ x: to.u - from.u, y: ((to.v - from.v) * image.height) / image.width })

/** The hold and all that overlap it, smallest first. */
export function overlapGroup(holds: readonly Hold[], hold: Hold, image: Size): Hold[] {
  return holds
    .filter((h) => {
      const d = offset(image, hold, h)
      return h.id === hold.id || Math.hypot(d.x, d.y) < h.radius + hold.radius
    })
    .sort((a, b) => a.radius - b.radius || byId(a, b))
}

/** All holds from the bottom of the wall to the top. */
export const orderHolds = (holds: readonly Hold[]): Hold[] =>
  [...holds].sort((a, b) => b.v - a.v || a.u - b.u || a.radius - b.radius || byId(a, b))

export type Direction = 'up' | 'down' | 'left' | 'right'

/** The next hold in a direction. One straight ahead is preferred to a nearer one off to the side. */
export function holdToward(holds: readonly Hold[], from: Hold, direction: Direction, image: Size): Hold | undefined {
  let best: { hold: Hold; score: number } | undefined
  for (const hold of orderHolds(holds)) {
    const d = offset(image, from, hold)
    const [ahead, aside] = {
      up: [-d.y, d.x],
      down: [d.y, d.x],
      left: [-d.x, d.y],
      right: [d.x, d.y],
    }[direction]
    if (hold.id === from.id || ahead <= 1e-9) continue
    const score = ahead + 2 * Math.abs(aside)
    if (!best || score < best.score) best = { hold, score }
  }
  return best?.hold
}

export const holdName = (hold: Hold) => `Hold ${hold.label || hold.id}`

/** Only as good as the wall scale, which can still be a guess. */
export const diameterCm = (route: Route, hold: Hold) => Math.max(1, Math.round(hold.radius * 2 * route.image.width * route.wall.metersPerPixel * 100))

export function placeOnPhoto({ u, v }: Hold): string {
  const row = v < 1 / 3 ? 'top' : v > 2 / 3 ? 'bottom' : 'middle'
  const column = u < 1 / 3 ? 'left' : u > 2 / 3 ? 'right' : 'center'
  return `${row} ${column} of the photo`
}

const REVEAL_MARGIN_PX = 40

/** The view moved so that the hold can be seen above whatever covers the lower `covered` px. Null if it already can. */
export function viewShowing(hold: Hold, view: ViewState, size: Size, image: Size, covered: number): ViewState | null {
  const p = normalizedToScreen(viewTransform(size, image, view), image, hold)
  const bottom = Math.max(2 * REVEAL_MARGIN_PX, size.height - covered)
  const within = (x: number, max: number) => x >= REVEAL_MARGIN_PX && x <= max - REVEAL_MARGIN_PX
  if (within(p.x, size.width) && within(p.y, bottom)) return null
  return panBy(view, size, image, size.width / 2 - p.x, bottom / 2 - p.y)
}

/** Sizes of the chooser in px. Rows are full touch targets. */
export const CHOOSER = { width: 216, head: 44, row: 44, frame: 10, margin: 8, gap: 30 } as const

/** Where the chooser goes: near the tap, inside the canvas, and beside the tapped spot if there is room. */
export function placeChooser(at: Point, bounds: Size, count: number): { left: number; top: number; width: number; maxHeight: number } {
  const { head, row, frame, margin, gap } = CHOOSER
  const full = head + row * count + frame
  const width = Math.min(CHOOSER.width, bounds.width - 2 * margin)
  const left = clamp(at.x - width / 2, margin, Math.max(margin, bounds.width - margin - width))
  const below = bounds.height - margin - (at.y + gap)
  const above = at.y - gap - margin
  if (full <= below) return { left, width, top: at.y + gap, maxHeight: full }
  if (full <= above) return { left, width, top: at.y - gap - full, maxHeight: full }
  const room = Math.max(below, above)
  // It scrolls, so two rows are enough.
  if (room >= head + 2 * row + frame) return { left, width, top: below >= above ? at.y + gap : margin, maxHeight: room }
  const maxHeight = Math.min(full, bounds.height - 2 * margin)
  return { left, width, top: clamp(at.y - maxHeight / 2, margin, Math.max(margin, bounds.height - margin - maxHeight)), maxHeight }
}
