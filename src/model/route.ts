import {
  ROUTE_FORMAT,
  ROUTE_SCHEMA_VERSION,
  type DismissedSpot,
  type FootRule,
  type Hold,
  type HoldType,
  type Route,
  type RouteImage,
  type Wall,
} from './schema'
import { clamp, defaultMetersPerPixel } from './coords'

export const DEFAULT_HOLD_RADIUS = 0.022
export const MIN_HOLD_RADIUS = 0.004
export const MAX_HOLD_RADIUS = 0.25

export function createId(prefix = 'h'): string {
  const rand =
    typeof crypto !== 'undefined' && 'randomUUID' in crypto
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 10)
      : Math.random().toString(36).slice(2, 12)
  return `${prefix}_${rand}`
}

export function createEmptyRoute(opts: {
  image: RouteImage
  name?: string
  id?: string
  now?: string
}): Route {
  const now = opts.now ?? new Date().toISOString()
  return {
    format: ROUTE_FORMAT,
    schemaVersion: ROUTE_SCHEMA_VERSION,
    id: opts.id ?? createId('r'),
    name: opts.name ?? 'Untitled route',
    grade: '',
    notes: '',
    createdAt: now,
    updatedAt: now,
    image: opts.image,
    wall: {
      angleDeg: 0,
      metersPerPixel: defaultMetersPerPixel(opts.image),
      scaleSource: 'default',
      floorV: null,
    },
    footRule: 'open',
    holds: [],
    startHoldIds: [],
    finishHoldIds: [],
    session: null,
  }
}

/**
 * Another route on the same photo, as a new draft. It keeps every hold and the
 * wall scale, so nothing has to be detected or measured again. No hold is in
 * the route yet, and nothing that belongs to the first route comes along: name,
 * grade, start, finish, beta and video. The climber stays, because it is the
 * same user. For a copy that keeps the holds and beta, see `duplicateRoute`.
 */
export function newRouteFromPhoto(route: Route, now?: string): Route {
  const { session, studio, dismissed } = route
  return {
    ...createEmptyRoute({ image: route.image, now }),
    wall: route.wall,
    // Corrections to a hold's place, size and type still hold. Whether it was in the first route does not.
    holds: route.holds.map((h) => ({ ...h, inRoute: false, ...(h.source !== 'model' && { undecided: true }) })),
    ...(dismissed && { dismissed }),
    studio: {
      step: 'holds',
      sizeSet: studio?.sizeSet || route.wall.scaleSource !== 'default',
      figure: studio?.figure ?? null,
      postId: null,
    },
    session: session && { ...session, plan: null, betaIndex: 0, stamp: '' },
  }
}

export function setSession(route: Route, session: Route['session']): Route {
  return { ...route, session }
}

export function createHold(fields: Partial<Hold> & Pick<Hold, 'u' | 'v'>): Hold {
  return {
    id: fields.id ?? createId('h'),
    label: fields.label ?? '',
    u: clamp(fields.u, 0, 1),
    v: clamp(fields.v, 0, 1),
    radius: clamp(fields.radius ?? DEFAULT_HOLD_RADIUS, MIN_HOLD_RADIUS, MAX_HOLD_RADIUS),
    type: fields.type ?? 'unknown',
    facingDeg: fields.facingDeg ?? null,
    inRoute: fields.inRoute ?? true,
    allowHand: fields.allowHand ?? true,
    allowFoot: fields.allowFoot ?? true,
    difficulty: fields.difficulty ?? null,
    depthCm: fields.depthCm ?? null,
    confidence: fields.confidence ?? 1,
    source: fields.source ?? 'manual',
    note: fields.note ?? '',
    color: fields.color ?? null,
    outline: fields.outline ?? null,
    patches: fields.patches ?? null,
  }
}

export function nextHoldLabel(route: Route): string {
  const max = route.holds.reduce((acc, h) => {
    const n = Number.parseInt(h.label, 10)
    return Number.isFinite(n) && String(n) === h.label.trim() ? Math.max(acc, n) : acc
  }, 0)
  return String(max + 1)
}

export function addHold(route: Route, hold: Hold): Route {
  const labelled = hold.label ? hold : { ...hold, label: nextHoldLabel(route) }
  return { ...route, holds: [...route.holds, labelled] }
}

export function getHold(route: Route, id: string | null | undefined): Hold | undefined {
  return id ? route.holds.find((h) => h.id === id) : undefined
}

function normalizeFacing(deg: number | null): number | null {
  if (deg === null || !Number.isFinite(deg)) return null
  return ((Math.round(deg) % 360) + 360) % 360
}

/**
 * Fields a user corrects on a detected hold: position, size, shape, type,
 * usage, and route membership. Changing one makes the hold the user's own, so
 * re-detection keeps it.
 */
const CORRECTION_FIELDS = [
  'u',
  'v',
  'radius',
  'outline',
  'facingDeg',
  'depthCm',
  'patches',
  'type',
  'allowHand',
  'allowFoot',
  'inRoute',
] as const satisfies readonly (keyof Hold)[]

function isCorrected(before: Hold, after: Hold): boolean {
  return CORRECTION_FIELDS.some((k) => JSON.stringify(before[k]) !== JSON.stringify(after[k]))
}

/** The hold as the user's own, so neither detection nor a color choice changes it. */
function asCorrected({ undecided: _undecided, ...hold }: Hold): Hold {
  return hold.source === 'model' ? { ...hold, source: 'manual', detected: true } : hold
}

export function updateHold(route: Route, id: string, patch: Partial<Omit<Hold, 'id'>>): Route {
  let changed = false
  const holds = route.holds.map((h) => {
    if (h.id !== id) return h
    changed = true
    const next: Hold = { ...h, ...patch }
    next.u = clamp(next.u, 0, 1)
    next.v = clamp(next.v, 0, 1)
    next.radius = clamp(next.radius, MIN_HOLD_RADIUS, MAX_HOLD_RADIUS)
    next.confidence = clamp(next.confidence, 0, 1)
    next.facingDeg = normalizeFacing(next.facingDeg)
    if (next.outline) {
      const pts = next.outline
        .filter((p) => Number.isFinite(p.u) && Number.isFinite(p.v))
        .map((p) => ({ u: clamp(p.u, 0, 1), v: clamp(p.v, 0, 1) }))
      next.outline = pts.length >= 3 ? pts : null
    }
    if (next.difficulty !== null) next.difficulty = clamp(Math.round(next.difficulty), 1, 5)
    if (next.depthCm !== null) next.depthCm = clamp(next.depthCm, 0, 200)
    return isCorrected(h, next) ? asCorrected(next) : next
  })
  if (!changed) return route
  let next = { ...route, holds }
  const updated = getHold(next, id)
  // Leaving the route also drops start/finish membership.
  if (updated && !updated.inRoute) next = { ...next, ...endpointsWithout(next, id) }
  return next
}

/** Start and finish after the user took a hold out of the route, noting which of them that changed. */
function endpointsWithout(route: Route, id: string): Pick<Route, 'startHoldIds' | 'finishHoldIds' | 'startEdited' | 'finishEdited'> {
  return {
    startHoldIds: route.startHoldIds.filter((x) => x !== id),
    finishHoldIds: route.finishHoldIds.filter((x) => x !== id),
    ...(route.startHoldIds.includes(id) && { startEdited: true }),
    ...(route.finishHoldIds.includes(id) && { finishEdited: true }),
  }
}

/** Change a hold's type. A foot chip is for feet only, and a hold that turns out not to be one can be held again. */
export function setHoldType(route: Route, id: string, type: HoldType): Route {
  const hold = getHold(route, id)
  if (!hold || hold.type === type) return route
  const usage = type === 'foot-chip' ? { allowHand: false, allowFoot: true } : hold.type === 'foot-chip' ? { allowHand: true } : {}
  return updateHold(route, id, { type, ...usage })
}

/** The user checked a detected hold and says it is a `type`, so it is no longer a guess and detection keeps it. */
export function confirmHold(route: Route, id: string, type: HoldType): Route {
  if (!getHold(route, id)) return route
  const typed = setHoldType(route, id, type)
  return { ...typed, holds: typed.holds.map((h) => (h.id === id ? asCorrected({ ...h, confidence: 1 }) : h)) }
}

const MAX_OUTLINE_POINTS = 48
const CIRCLE_POINTS = 16

type OutlinePoint = NonNullable<Hold['outline']>[number]

/** The hold's outline, or points around its circle. */
function rim(image: RouteImage, hold: Hold): OutlinePoint[] {
  if (hold.outline) return hold.outline
  return Array.from({ length: CIRCLE_POINTS }, (_, i) => {
    const a = (2 * Math.PI * i) / CIRCLE_POINTS
    return { u: hold.u + hold.radius * Math.cos(a), v: hold.v + (hold.radius * Math.sin(a) * image.width) / image.height }
  })
}

/** The smallest convex outline around the points. */
function hull(points: OutlinePoint[]): OutlinePoint[] {
  const sorted = [...points].sort((a, b) => a.u - b.u || a.v - b.v)
  const half = (list: OutlinePoint[]) => {
    const out: OutlinePoint[] = []
    for (const p of list) {
      while (out.length >= 2) {
        const [a, b] = out.slice(-2)
        if ((b.u - a.u) * (p.v - a.v) - (b.v - a.v) * (p.u - a.u) > 0) break
        out.pop()
      }
      out.push(p)
    }
    return out.slice(0, -1)
  }
  const all = [...half(sorted), ...half(sorted.reverse())]
  const every = Math.ceil(all.length / MAX_OUTLINE_POINTS)
  return all.filter((_, i) => i % every === 0)
}

/** The place and shape that cover both holds. */
function shapeAround(image: RouteImage, a: Hold, b: Hold): Pick<Hold, 'u' | 'v' | 'radius' | 'outline'> {
  const [large, small] = b.radius > a.radius ? [b, a] : [a, b]
  // Radius is a fraction of the image width, so measure v in widths too.
  const aspect = image.height / image.width
  const between = Math.hypot(small.u - large.u, (small.v - large.v) * aspect)
  if (between + small.radius <= large.radius) return { u: large.u, v: large.v, radius: large.radius, outline: large.outline }
  const radius = (between + large.radius + small.radius) / 2
  const along = (radius - large.radius) / between
  return {
    u: large.u + (small.u - large.u) * along,
    v: large.v + (small.v - large.v) * along,
    radius,
    outline: large.outline || small.outline ? hull([...rim(image, large), ...rim(image, small)]) : null,
  }
}

/**
 * Join two annotations of one physical hold. The result keeps the ID and label
 * of `id`, covers both, and is in the route, the start or the finish if either
 * was. What it is comes from the one the user made, or else the larger one.
 * Detection does not bring back the two parts.
 */
export function mergeHolds(route: Route, id: string, otherId: string): Route {
  const kept = getHold(route, id)
  const other = getHold(route, otherId)
  if (!kept || !other || id === otherId) return route
  const byUser = (h: Hold) => h.source !== 'model'
  const larger = other.radius > kept.radius ? other : kept
  const main = byUser(kept) === byUser(other) ? larger : byUser(kept) ? kept : other
  const found = [kept, other].filter((h) => h.source === 'model' || h.detected)
  const merged = asCorrected({
    ...main,
    id,
    label: kept.label || other.label,
    note: kept.note || other.note,
    inRoute: kept.inRoute || other.inRoute,
    allowHand: kept.allowHand || other.allowHand,
    allowFoot: kept.allowFoot || other.allowFoot,
    patches: null,
    ...(found.length > 0 && { detected: true }),
  })
  const joined: Route = {
    ...route,
    holds: route.holds.filter((h) => h.id !== otherId).map((h) => (h.id === id ? merged : h)),
    startHoldIds: [...new Set(route.startHoldIds.map((x) => (x === otherId ? id : x)))],
    finishHoldIds: [...new Set(route.finishHoldIds.map((x) => (x === otherId ? id : x)))],
    ...(found.length > 0 && { dismissed: [...(route.dismissed ?? []), ...found.map(({ u, v, radius }) => ({ u, v, radius }))] }),
  }
  // Keeps the shape within the limits of the route format.
  return updateHold(joined, id, shapeAround(route.image, kept, other))
}

export function moveHold(route: Route, id: string, to: { u: number; v: number }): Route {
  const hold = getHold(route, id)
  if (!hold) return route
  const du = to.u - hold.u
  const dv = to.v - hold.v
  return updateHold(route, id, {
    u: to.u,
    v: to.v,
    outline: hold.outline?.map((p) => ({ u: p.u + du, v: p.v + dv })) ?? null,
  })
}

/** Copy a hold, including its outline, shifted so the paste is not on top of the original. */
export function duplicateHold(
  route: Route,
  id: string,
  offset: { du: number; dv: number } = { du: 0.03, dv: 0.03 },
): { route: Route; id: string | null } {
  const hold = getHold(route, id)
  if (!hold) return { route, id: null }
  const copy = createHold({
    ...hold,
    id: createId('h'),
    label: '',
    u: hold.u + offset.du,
    v: hold.v + offset.dv,
    outline: hold.outline?.map((p) => ({ u: p.u + offset.du, v: p.v + offset.dv })) ?? null,
    source: 'manual',
    confidence: 1,
  })
  return { route: addHold(route, copy), id: copy.id }
}

/** Delete a hold. If detection found it, its place is noted, so that running detection again does not bring it back. */
export function removeHold(route: Route, id: string): Route {
  const hold = getHold(route, id)
  if (!hold) return route
  const { u, v, radius } = hold
  return {
    ...route,
    holds: route.holds.filter((h) => h.id !== id),
    ...endpointsWithout(route, id),
    ...((hold.source === 'model' || hold.detected) && { dismissed: [...(route.dismissed ?? []), { u, v, radius }] }),
  }
}

/** Remove every hold for a fresh start, so detection may suggest any hold, start and finish again. */
export function clearHolds(route: Route): Route {
  const { startEdited: _start, finishEdited: _finish, dismissed: _dismissed, ...rest } = route
  return { ...rest, holds: [], startHoldIds: [], finishHoldIds: [] }
}

function toggleIn(list: string[], id: string): string[] {
  return list.includes(id) ? list.filter((x) => x !== id) : [...list, id]
}

/** Holds after the user toggled one as start or finish, which also confirms a detected hold. */
function holdsAfterToggle(route: Route, hold: Hold, nowChosen: boolean): Hold[] {
  const inRoute = hold.inRoute || nowChosen
  if (inRoute === hold.inRoute && hold.source !== 'model' && !hold.undecided) return route.holds
  return route.holds.map((h) => (h.id === hold.id ? asCorrected({ ...h, inRoute }) : h))
}

/** Toggling a hold into start/finish also puts it in the route. */
export function toggleStart(route: Route, id: string): Route {
  const hold = getHold(route, id)
  if (!hold) return route
  const startHoldIds = toggleIn(route.startHoldIds, id)
  return { ...route, holds: holdsAfterToggle(route, hold, startHoldIds.includes(id)), startHoldIds, startEdited: true }
}

export function toggleFinish(route: Route, id: string): Route {
  const hold = getHold(route, id)
  if (!hold) return route
  const finishHoldIds = toggleIn(route.finishHoldIds, id)
  return { ...route, holds: holdsAfterToggle(route, hold, finishHoldIds.includes(id)), finishHoldIds, finishEdited: true }
}

export function toggleInRoute(route: Route, id: string): Route {
  const hold = getHold(route, id)
  return hold ? updateHold(route, id, { inRoute: !hold.inRoute }) : route
}

/**
 * Make `ids` the route, for a color choice. Unlike `toggleInRoute` this is not
 * a correction, so untouched detected holds stay replaceable and another color
 * can be chosen later. Holds the user placed or corrected stay as they are.
 */
export function chooseRouteHolds(route: Route, ids: Iterable<string>): Route {
  const chosen = new Set(ids)
  const isOpen = (h: Hold) => h.source === 'model' || h.undecided === true
  if (!route.holds.some((h) => isOpen(h) && h.inRoute !== chosen.has(h.id))) return route
  const holds = route.holds.map((h) => (isOpen(h) ? { ...h, inRoute: chosen.has(h.id) } : h))
  const members = new Set(holds.filter((h) => h.inRoute).map((h) => h.id))
  return {
    ...route,
    holds,
    // A start or finish must be in the route.
    startHoldIds: route.startHoldIds.filter((id) => members.has(id)),
    finishHoldIds: route.finishHoldIds.filter((id) => members.has(id)),
  }
}

export interface DetectedHolds {
  holds: Hold[]
  startHoldIds: string[]
  finishHoldIds: string[]
  /** Null keeps the current floor line. */
  floorV: number | null
}

/**
 * Whether two annotations are likely the same physical hold: centers close
 * relative to the larger circle, and sizes comparable, so a small hold bolted
 * onto a volume still counts as its own hold.
 */
function sameSpot(image: RouteImage, a: DismissedSpot, b: DismissedSpot): boolean {
  const large = Math.max(a.radius, b.radius)
  const small = Math.min(a.radius, b.radius)
  // Radius is a fraction of the image width, so measure v in widths too.
  const distance = Math.hypot(a.u - b.u, ((a.v - b.v) * image.height) / image.width)
  return distance <= 0.8 * large && small * 3 >= large
}

/**
 * Add detected holds, optionally replacing earlier detected ones. Holds the
 * user placed or corrected always stay, and detections on top of them, or where
 * the user deleted a detected hold, are skipped. A hold carried over from
 * another route of the photo joins this one if the detection says so.
 *
 * Start and finish keep their current holds when the detector suggests none,
 * except those that were just replaced. If the user already chose holds, a
 * suggestion is only used where it re-finds a current choice. If the user
 * edited the list, the choice is kept where its holds are found again, and an
 * emptied list stays empty.
 */
export function mergeDetected(route: Route, found: DetectedHolds, replacePrevious: boolean): Route {
  const endpoints = [...route.startHoldIds, ...route.finishHoldIds]
  const kept = (replacePrevious ? route.holds.filter((h) => h.source !== 'model') : route.holds).map((h) => {
    if (!h.undecided || endpoints.includes(h.id)) return h
    const inRoute = (h.inRoute && !replacePrevious) || found.holds.some((f) => f.inRoute && sameSpot(route.image, f, h))
    return inRoute === h.inRoute ? h : { ...h, inRoute }
  })
  const own = kept.filter((h) => h.source !== 'model')
  const taken = [...own, ...(route.dismissed ?? [])]
  const added = found.holds.filter((h) => !taken.some((spot) => sameSpot(route.image, h, spot)))
  const holds = [...kept, ...added]
  const ids = new Set(holds.map((h) => h.id))
  const pick = (suggestedIds: string[], currentIds: string[], edited = false): string[] => {
    if (edited) {
      const replaced = route.holds.filter((h) => currentIds.includes(h.id) && !ids.has(h.id))
      const refound = replaced.flatMap((old) => added.find((h) => h.inRoute && sameSpot(route.image, h, old))?.id ?? [])
      const choice = [...new Set([...currentIds.filter((id) => ids.has(id)), ...refound])]
      // If every chosen hold is gone, for example on a route of another color, suggestions are better than nothing.
      if (choice.length > 0 || currentIds.length === 0) return choice
    }
    const suggested = suggestedIds.filter((id) => ids.has(id))
    if (suggested.length === 0) return currentIds.filter((id) => ids.has(id))
    const chosen = currentIds.filter((id) => own.some((h) => h.id === id))
    if (chosen.length === 0) return suggested
    const current = route.holds.filter((h) => currentIds.includes(h.id))
    const refound = added.filter((h) => suggested.includes(h.id) && current.some((c) => sameSpot(route.image, h, c)))
    return [...chosen, ...refound.map((h) => h.id)]
  }
  const next: Route = {
    ...route,
    holds,
    startHoldIds: pick(found.startHoldIds, route.startHoldIds, route.startEdited),
    finishHoldIds: pick(found.finishHoldIds, route.finishHoldIds, route.finishEdited),
  }
  return found.floorV === null ? next : setWall(next, { floorV: found.floorV })
}

export function setWall(route: Route, patch: Partial<Wall>): Route {
  const wall = { ...route.wall, ...patch }
  wall.angleDeg = clamp(wall.angleDeg, -45, 90)
  if (!(wall.metersPerPixel > 0) || !Number.isFinite(wall.metersPerPixel)) {
    wall.metersPerPixel = route.wall.metersPerPixel
  }
  return { ...route, wall }
}

export function setMeta(
  route: Route,
  patch: Partial<Pick<Route, 'name' | 'grade' | 'notes'>> & { footRule?: FootRule },
): Route {
  return { ...route, ...patch }
}

/**
 * Swap the photo. Hold coordinates are normalized, so they survive any
 * resolution change; they only stay *aligned* if the aspect ratio matches.
 */
export function replaceImage(route: Route, image: RouteImage, keepHolds: boolean): Route {
  const next: Route = { ...route, image }
  if (route.wall.scaleSource === 'default') {
    next.wall = { ...route.wall, metersPerPixel: defaultMetersPerPixel(image) }
  } else {
    // Preserve the calibrated real-world wall width across a resolution change.
    const widthM = route.image.width * route.wall.metersPerPixel
    next.wall = { ...route.wall, metersPerPixel: widthM / image.width }
  }
  return keepHolds ? next : { ...clearHolds(next), wall: { ...next.wall, floorV: null } }
}

export function aspectRatioMismatch(a: { width: number; height: number }, b: { width: number; height: number }): number {
  return Math.abs(a.width / a.height - b.width / b.height) / (a.width / a.height)
}

export type HoldRole = 'start' | 'finish' | 'start-finish' | 'route' | 'off-route'

export function holdRole(route: Route, hold: Hold): HoldRole {
  const s = route.startHoldIds.includes(hold.id)
  const f = route.finishHoldIds.includes(hold.id)
  if (s && f) return 'start-finish'
  if (s) return 'start'
  if (f) return 'finish'
  return hold.inRoute ? 'route' : 'off-route'
}

/** Holds ordered bottom-to-top (rough climbing order), then left-to-right. */
export function holdsByHeight(route: Route): Hold[] {
  return [...route.holds].sort((a, b) => b.v - a.v || a.u - b.u)
}

// ---------------------------------------------------------------------------
// Semantic validation (beyond the structural Zod schema)
// ---------------------------------------------------------------------------

export interface RouteIssue {
  level: 'error' | 'warning' | 'info'
  message: string
  holdId?: string
}

export function validateRoute(route: Route): RouteIssue[] {
  const issues: RouteIssue[] = []
  const ids = new Set<string>()
  for (const h of route.holds) {
    if (ids.has(h.id)) issues.push({ level: 'error', message: `Duplicate hold id "${h.id}".`, holdId: h.id })
    ids.add(h.id)
  }
  for (const [list, name] of [
    [route.startHoldIds, 'Start'],
    [route.finishHoldIds, 'Finish'],
  ] as const) {
    for (const id of list) {
      if (!ids.has(id)) issues.push({ level: 'error', message: `${name} references missing hold "${id}".` })
    }
    if (new Set(list).size !== list.length) {
      issues.push({ level: 'error', message: `${name} hold list contains duplicates.` })
    }
  }
  for (const h of route.holds) {
    const name = `Hold ${h.label || h.id}`
    if (!h.allowHand && !h.allowFoot) {
      issues.push({ level: 'warning', message: `${name} allows neither hands nor feet.`, holdId: h.id })
    }
    if ((route.startHoldIds.includes(h.id) || route.finishHoldIds.includes(h.id)) && !h.inRoute) {
      issues.push({ level: 'error', message: `${name} is start/finish but not in the route.`, holdId: h.id })
    }
    if (route.finishHoldIds.includes(h.id) && !h.allowHand) {
      issues.push({ level: 'warning', message: `${name} is a finish hold but hands are not allowed.`, holdId: h.id })
    }
    if (route.startHoldIds.includes(h.id) && route.finishHoldIds.includes(h.id)) {
      issues.push({ level: 'warning', message: `${name} is both start and finish.`, holdId: h.id })
    }
  }
  const routeHolds = route.holds.filter((h) => h.inRoute)
  if (route.holds.length === 0) {
    issues.push({ level: 'info', message: 'No holds yet. Tap the photo to add one.' })
  } else {
    if (route.startHoldIds.length === 0) issues.push({ level: 'warning', message: 'No start hold selected.' })
    if (route.finishHoldIds.length === 0) issues.push({ level: 'warning', message: 'No finish hold selected.' })
    const startHands = route.startHoldIds.filter((id) => getHold(route, id)?.allowHand).length
    if (startHands > 2) {
      issues.push({ level: 'warning', message: `${startHands} hand-start holds marked; most problems start on 1–2.` })
    }
    if (route.finishHoldIds.length > 2) {
      issues.push({ level: 'warning', message: 'More than 2 finish holds marked.' })
    }
    if (route.footRule === 'route-only' && !routeHolds.some((h) => h.allowFoot)) {
      issues.push({ level: 'warning', message: 'Feet are restricted to route holds, but no route hold allows feet.' })
    }
  }
  if (route.wall.scaleSource === 'default') {
    issues.push({ level: 'info', message: 'Scale is uncalibrated (assumes the photo spans ~4.5 m of wall).' })
  }
  return issues
}
