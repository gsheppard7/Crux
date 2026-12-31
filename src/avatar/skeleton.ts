import { bodyDims, type BodyDims, type ClimberProfile } from '../climber/profile'
import { clamp } from '../model/coords'
import { flagLimb, flagPoint, hipGap, hipPos, isHand, shoulderCenter, shoulderGap, shoulderPos, side } from '../planner/body'
import { footPatch, handPatch, holdIdOf } from '../planner/patches'
import { LIMBS, type Beta, type BetaStep, type Contacts, type FootContact, type FootLimb, type Limb, type PlannerContext, type Pose } from '../planner/types'

export type Vec3 = { x: number; y: number; z: number }

export interface Skeleton {
  pelvis: Vec3
  chest: Vec3
  neck: Vec3
  head: Vec3
  L_shoulder: Vec3
  R_shoulder: Vec3
  L_elbow: Vec3
  R_elbow: Vec3
  L_hand: Vec3
  R_hand: Vec3
  L_hip: Vec3
  R_hip: Vec3
  L_knee: Vec3
  R_knee: Vec3
  L_foot: Vec3
  R_foot: Vec3
  /** Limbs stretched beyond reach (for UI highlighting). */
  overstretched: Limb[]
}

export type JointName = Exclude<keyof Skeleton, 'overstretched'>

const BONES: [JointName, JointName][] = [
  ['pelvis', 'chest'],
  ['chest', 'neck'],
  ['neck', 'head'],
  ['chest', 'L_shoulder'],
  ['chest', 'R_shoulder'],
  ['L_shoulder', 'L_elbow'],
  ['L_elbow', 'L_hand'],
  ['R_shoulder', 'R_elbow'],
  ['R_elbow', 'R_hand'],
  ['pelvis', 'L_hip'],
  ['pelvis', 'R_hip'],
  ['L_hip', 'L_knee'],
  ['L_knee', 'L_foot'],
  ['R_hip', 'R_knee'],
  ['R_knee', 'R_foot'],
]

export const SKELETON_BONES = BONES
export const SKELETON_JOINTS: JointName[] = [...new Set(BONES.flat())]

/** Shoulder, elbow and hand, or hip, knee and foot. */
export const LIMB_JOINTS: Record<Limb, [root: JointName, mid: JointName, end: JointName]> = {
  LH: ['L_shoulder', 'L_elbow', 'L_hand'],
  RH: ['R_shoulder', 'R_elbow', 'R_hand'],
  LF: ['L_hip', 'L_knee', 'L_foot'],
  RF: ['R_hip', 'R_knee', 'R_foot'],
}

/** Loose ranges of motion for the drawing, in degrees. See docs/MOVEMENT_EVIDENCE.md. */
export const JOINT_LIMITS = {
  /** Most an elbow or knee folds. 0 is a straight limb, and neither bends backward. */
  bend: 150,
  /** Most an upper arm or thigh points away from the wall. This follows from `bend`, so nothing else enforces it. */
  back: 80,
} as const

const add = (a: Vec3, b: Vec3): Vec3 => ({ x: a.x + b.x, y: a.y + b.y, z: a.z + b.z })
const sub = (a: Vec3, b: Vec3): Vec3 => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z })
const scale = (a: Vec3, s: number): Vec3 => ({ x: a.x * s, y: a.y * s, z: a.z * s })
const dot = (a: Vec3, b: Vec3) => a.x * b.x + a.y * b.y + a.z * b.z
const len = (a: Vec3) => Math.hypot(a.x, a.y, a.z)
const norm = (a: Vec3): Vec3 => {
  const L = len(a) || 1
  return scale(a, 1 / L)
}
const cross = (a: Vec3, b: Vec3): Vec3 => ({
  x: a.y * b.z - a.z * b.y,
  y: a.z * b.x - a.x * b.z,
  z: a.x * b.y - a.y * b.x,
})
const mix = (a: Vec3, b: Vec3, t: number): Vec3 => add(a, scale(sub(b, a), t))
const ease = (t: number) => t * t * (3 - 2 * t)
const clamp01 = (t: number) => Math.max(0, Math.min(1, t))

/** Two-bone analytic IK. Pole tip sits roughly on the preferred bend plane. */
export function twoBoneIk(
  root: Vec3,
  target: Vec3,
  lenA: number,
  lenB: number,
  pole: Vec3,
): { mid: Vec3; end: Vec3; stretch: number } {
  const to = sub(target, root)
  const dist = len(to)
  const max = lenA + lenB
  const min = Math.abs(lenA - lenB)
  const reach = Math.min(max * 0.999, Math.max(min + 1e-4, dist))
  const dir = norm(to)
  const stretch = dist / max
  const end = dist > 1e-6 ? add(root, scale(dir, Math.min(dist, max))) : add(root, { x: 0, y: -reach, z: 0 })
  const d = Math.min(dist, max)
  const cosA = Math.max(-1, Math.min(1, (lenA * lenA + d * d - lenB * lenB) / (2 * lenA * Math.max(d, 1e-6))))
  const along = lenA * cosA
  const height = Math.sqrt(Math.max(0, lenA * lenA - along * along))
  const axis = dir
  let poleDir = sub(pole, root)
  const proj = scale(axis, poleDir.x * axis.x + poleDir.y * axis.y + poleDir.z * axis.z)
  poleDir = sub(poleDir, proj)
  if (len(poleDir) < 1e-4) {
    const fallback = Math.abs(axis.y) < 0.9 ? { x: 0, y: 1, z: 0 } : { x: 1, y: 0, z: 0 }
    poleDir = cross(axis, fallback)
  }
  poleDir = norm(poleDir)
  const mid = add(root, add(scale(axis, along), scale(poleDir, height)))
  return { mid, end: dist <= max ? target : end, stretch }
}

/** Where a planted limb touches the wall. Null when the limb is free. */
export function contactTarget(ctx: PlannerContext, contacts: Contacts, limb: Limb): Vec3 | null {
  if (isHand(limb)) {
    const id = holdIdOf(contacts[limb])
    const h = id ? ctx.byId.get(id) : undefined
    if (!h) return null
    const spot = handPatch(h, contacts[limb])
    return { x: h.x + (spot?.dx ?? 0), y: h.y + (spot?.dy ?? 0), z: (h.depth + (spot?.dz ?? 0)) * 0.7 + 0.02 }
  }
  const f = contacts[limb]
  if (!f) return null
  if (f.kind === 'smear') return { x: f.x, y: f.y, z: 0.04 }
  const h = ctx.byId.get(f.id)
  if (!h) return null
  const spot = footPatch(h, f.patch)
  return { x: h.x + (spot?.dx ?? 0), y: h.y + (spot?.dy ?? 0), z: (h.depth + (spot?.dz ?? 0)) * 0.6 + 0.03 }
}

/** Every joint that does not depend on where the hands and feet are. */
const TRUNK_JOINTS = ['pelvis', 'chest', 'neck', 'head', 'L_shoulder', 'R_shoulder', 'L_hip', 'R_hip'] as const
type Trunk = Record<(typeof TRUNK_JOINTS)[number], Vec3>

/** Depths are the planner's own gaps, so drawn reach and planned reach agree. */
function trunkFromPose(pose: Pose, ctx: PlannerContext): Trunk {
  const dims = ctx.dims
  const sz = shoulderGap(pose.stance)
  const hz = hipGap(pose.stance)
  const sc = shoulderCenter(pose, ctx)
  return {
    pelvis: { x: pose.x, y: pose.y, z: hz },
    chest: { x: sc.x, y: sc.y - 0.15 * dims.torso, z: sz },
    neck: { x: sc.x, y: sc.y + 0.05 * dims.torso, z: sz + 0.02 },
    head: { x: sc.x + 0.15 * dims.neck * Math.sin(pose.lean), y: sc.y + dims.neck, z: sz + 0.08 },
    L_shoulder: { ...shoulderPos(pose, ctx, -1), z: sz },
    R_shoulder: { ...shoulderPos(pose, ctx, 1), z: sz },
    L_hip: { ...hipPos(pose, ctx, -1), z: hz },
    R_hip: { ...hipPos(pose, ctx, 1), z: hz },
  }
}

const mapTrunk = (f: (key: keyof Trunk) => Vec3) => Object.fromEntries(TRUNK_JOINTS.map((key) => [key, f(key)])) as Trunk

const ROOT: Record<Limb, 'L_shoulder' | 'R_shoulder' | 'L_hip' | 'R_hip'> = { LH: 'L_shoulder', RH: 'R_shoulder', LF: 'L_hip', RF: 'R_hip' }
const bones = ({ dims }: PlannerContext, limb: Limb): [number, number] => (isHand(limb) ? [dims.upperArm, dims.forearm] : [dims.thigh, dims.shank])
const limbMax = (ctx: PlannerContext, limb: Limb) => bones(ctx, limb)[0] + bones(ctx, limb)[1]

/** Distance from shoulder to hand, or hip to foot, when the limb is folded as far as it goes. */
function limbMin(ctx: PlannerContext, limb: Limb): number {
  const [a, b] = bones(ctx, limb)
  return Math.sqrt(a * a + b * b + 2 * a * b * Math.cos((JOINT_LIMITS.bend * Math.PI) / 180))
}

/** A flagging foot reaches out to the side; a dangling one hangs straight down. */
function freeFoot(ctx: PlannerContext, trunk: Trunk, limb: FootLimb, flagging: boolean): Vec3 {
  if (flagging) {
    const p = flagPoint({ x: trunk.pelvis.x, y: trunk.pelvis.y, lean: 0, stance: 'square' }, ctx, limb)
    return { x: p.x, y: p.y, z: 0.06 }
  }
  const θ = (ctx.angleDeg * Math.PI) / 180
  // World-down projected into wall-local: (0, −cosθ, sinθ).
  const down = { x: 0, y: -Math.cos(θ), z: Math.sin(θ) }
  const p = add(trunk[ROOT[limb]], scale(down, 0.55 * ctx.dims.leg))
  return { ...p, z: Math.max(0.03, p.z) }
}

/** Target of a settled limb: its contact, or a resting place relative to the body. */
function limbTarget(ctx: PlannerContext, contacts: Contacts, stance: Pose['stance'], trunk: Trunk, limb: Limb, flag?: Limb | null): Vec3 {
  const planted = contactTarget(ctx, contacts, limb)
  if (planted) return planted
  if (isHand(limb)) return add(trunk[ROOT[limb]], { x: side(limb) * 0.1, y: -0.3, z: 0.15 })
  const flagged = flagLimb(stance) ?? flag ?? null
  return freeFoot(ctx, trunk, limb, flagged ? flagged === limb : !contacts[limb === 'LF' ? 'RF' : 'LF'])
}

/** Direction the elbow or knee points, relative to the shoulder or hip. */
function bendDirection(contacts: Contacts, stance: Pose['stance'], limb: Limb): Vec3 {
  const s = side(limb)
  if (isHand(limb)) return { x: s * 0.6, y: -1, z: 0.6 }
  if (stance === (limb === 'LF' ? 'drop-knee-L' : 'drop-knee-R')) return { x: s * 0.15, y: -1, z: 0.15 }
  // Out to the side more than away from the wall, which a hip does not allow and a 2D view does not show.
  return contacts[limb] ? { x: s * 0.9, y: 0.1, z: 0.4 } : { x: s * 0.85, y: -0.7, z: 0.25 }
}

/** Distance to the contact, as a share of the limb's length, above which the limb is flagged. */
const OVERSTRETCHED = 1.005

/** `lift` moves the shoulder or hip that far away from the wall. */
function assemble(ctx: PlannerContext, trunk: Trunk, limbs: (limb: Limb) => { target: Vec3; bend: Vec3; lift?: number }): Skeleton {
  const overstretched: Limb[] = []
  const roots = { ...trunk }
  const solve = (limb: Limb) => {
    const { target, bend, lift = 0 } = limbs(limb)
    const root = add(trunk[ROOT[limb]], { x: 0, y: 0, z: lift })
    roots[ROOT[limb]] = root
    const ik = twoBoneIk(root, target, ...bones(ctx, limb), add(root, bend))
    if (ik.stretch > OVERSTRETCHED) overstretched.push(limb)
    return ik
  }
  const [La, Ra, Ll, Rl] = LIMBS.map(solve)
  return {
    ...roots,
    L_elbow: La.mid,
    R_elbow: Ra.mid,
    L_hand: La.end,
    R_hand: Ra.end,
    L_knee: Ll.mid,
    R_knee: Rl.mid,
    L_foot: Ll.end,
    R_foot: Rl.end,
    overstretched,
  }
}

/** A settled plan as it is, without the small corrections that the animation makes for joint limits and reach. */
export function skeletonFromPose(contacts: Contacts, pose: Pose, ctx: PlannerContext, opts?: { flag?: Limb | null }): Skeleton {
  const trunk = trunkFromPose(pose, ctx)
  return assemble(ctx, trunk, (limb) => ({
    target: limbTarget(ctx, contacts, pose.stance, trunk, limb, opts?.flag),
    bend: bendDirection(contacts, pose.stance, limb),
  }))
}

// ---------------------------------------------------------------------------
// The phases of a move
// ---------------------------------------------------------------------------

type Window = [start: number, end: number]
const phase = (u: number, [start, end]: Window) => ease(clamp01((u - start) / (end - start)))

function sameFoot(a: FootContact, b: FootContact): boolean {
  if (!a || !b) return a === b
  if (a.kind === 'smear') return b.kind === 'smear' && a.x === b.x && a.y === b.y
  return b.kind === 'hold' && a.id === b.id && a.patch === b.patch
}

interface Schedule {
  /** Hips move over what stays on, with every limb still planted. */
  shift: Window
  /** Hips move on to the next position. This ends after the last limb lands, which is the settling. */
  drive: Window
  /** From release to contact, for each limb that changes. */
  limbs: Partial<Record<Limb, Window>>
  /** The limb that lets go first. */
  first: Limb | null
}

/** Two feet go one after the other, and a freed foot leads the hand. */
function schedule(a: Contacts, b: Contacts, dynamic: boolean): Schedule {
  const hands = (['LH', 'RH'] as const).filter((l) => a[l] !== b[l])
  const feet = (['LF', 'RF'] as const).filter((l) => !sameFoot(a[l], b[l]))
  // If the left foot takes the right foot's hold, the right foot has to leave it first.
  if (feet.length === 2 && b.LF?.kind === 'hold' && a.RF?.kind === 'hold' && b.LF.id === a.RF.id) feet.reverse()
  const limbs: Schedule['limbs'] = {}
  const first = feet[0] ?? hands[0] ?? null
  if (!first) return { shift: [0, 1], drive: [0, 1], limbs, first }
  if (hands.length === 0 && feet.length === 2) {
    limbs[feet[0]] = [0.2, 0.52]
    limbs[feet[1]] = [0.56, 0.88]
    return { shift: [0, 0.2], drive: [0.18, 1], limbs, first }
  }
  if (feet.length === 0 || hands.length === 0) {
    // A deadpoint starts from the hips, and the hand follows late and fast.
    for (const l of [...hands, ...feet]) limbs[l] = dynamic ? [0.42, 0.8] : [0.3, 0.82]
    return { shift: [0, 0.28], drive: dynamic ? [0.3, 1] : [0.25, 1], limbs, first }
  }
  // The foot was in the way of the reach, so the hand has to let go before the foot can land.
  if (feet.length === 2) {
    limbs[feet[0]] = [0.12, 0.4]
    limbs[feet[1]] = [0.42, 0.72]
    for (const l of hands) limbs[l] = [0.3, 0.9]
    return { shift: [0, 0.12], drive: [0.1, 1], limbs, first }
  }
  limbs[feet[0]] = [0.18, 0.54]
  for (const l of hands) limbs[l] = [0.38, 0.88]
  return { shift: [0, 0.18], drive: [0.15, 1], limbs, first }
}

const FALLBACK_SHIFT_M = 0.1

/** For plans without a pose for the release: the hips go sideways toward the standing foot, or the middle of what stays on. */
function shiftOver(pose: Pose, contacts: Contacts, ctx: PlannerContext, limb: Limb): Pose {
  const standing = isHand(limb) ? null : contactTarget(ctx, contacts, limb === 'LF' ? 'RF' : 'LF')
  const support = standing ? [standing] : LIMBS.flatMap((l) => (l === limb ? [] : (contactTarget(ctx, contacts, l) ?? [])))
  if (support.length === 0) return pose
  const x = support.reduce((sum, p) => sum + p.x, 0) / support.length
  return { ...pose, x: pose.x + clamp(x - pose.x, -FALLBACK_SHIFT_M, FALLBACK_SHIFT_M) }
}

/** Largest distance a reach swings off the straight line, along the wall so that the 2D view shows it. */
function bowOf(ctx: PlannerContext, limb: Limb, start: Vec3, end: Vec3, root: Vec3): Vec3 {
  const dx = end.x - start.x
  const dy = end.y - start.y
  const d = Math.hypot(dx, dy)
  if (d < 1e-6) return { x: 0, y: 0, z: 0 }
  const size = clamp01(d / 0.1) * clamp(0.18 * d, 0.045, 0.14)
  const across = { x: (-dy / d) * size, y: (dx / d) * size, z: 0 }
  // Hands swing out past the body. Feet lift off, and step around the standing leg.
  const s = side(limb)
  const outward = across.x * s * (isHand(limb) ? 1 : 0.6) + across.y * (isHand(limb) ? 0.4 : 1) >= 0
  const bow = outward ? across : scale(across, -1)
  const middle = mix(start, end, 0.5)
  const away = (v: Vec3) => Math.hypot(middle.x + v.x - root.x, middle.y + v.y - root.y)
  // At the edge of the reach, outward would be too far, so the limb bends on its way instead.
  return away(bow) > 0.95 * limbMax(ctx, limb) && away(scale(bow, -1)) < away(bow) ? scale(bow, -1) : bow
}

type Settled = Pick<BetaStep, 'contacts' | 'pose' | 'statics'> & Partial<Pick<BetaStep, 'limb' | 'dynamic' | 'prep'>>

/** What stays the same during a move. */
interface Move extends Schedule {
  a: Settled
  b: Settled
  /** Settled before, ready to let go, and settled after. */
  from: Trunk
  ready: Trunk
  to: Trunk
  last: Record<Limb, Vec3 | null>
  next: Record<Limb, Vec3 | null>
  /** Limbs whose contact the plan itself puts out of reach, before or after. Only a deadpoint does that. */
  short: Limb[]
  bow: Partial<Record<Limb, Vec3>>
}

const perLimb = <T>(f: (limb: Limb) => T) => Object.fromEntries(LIMBS.map((limb) => [limb, f(limb)])) as Record<Limb, T>

function prepareMove(a: Settled, b: Settled, ctx: PlannerContext): Move {
  const plan = schedule(a.contacts, b.contacts, b.dynamic ?? false)
  const { first } = plan
  // The planner's pose is for letting go of the step's own limb. In some swaps the other foot leaves first.
  const readyPose = !first ? a.pose : b.prep && b.limb === first ? b.prep.pose : shiftOver(a.pose, a.contacts, ctx, first)
  const from = trunkFromPose(a.pose, ctx)
  const ready = trunkFromPose(readyPose, ctx)
  const to = trunkFromPose(b.pose, ctx)
  const bow: Move['bow'] = {}
  for (const limb of LIMBS) {
    if (!plan.limbs[limb]) continue
    const start = limbTarget(ctx, a.contacts, a.pose.stance, ready, limb, a.statics.flag)
    const end = limbTarget(ctx, b.contacts, b.pose.stance, to, limb, b.statics.flag)
    bow[limb] = bowOf(ctx, limb, start, end, mix(ready[ROOT[limb]], to[ROOT[limb]], 0.5))
  }
  const last = perLimb((limb) => contactTarget(ctx, a.contacts, limb))
  const next = perLimb((limb) => contactTarget(ctx, b.contacts, limb))
  const beyond = (trunk: Trunk, limb: Limb, point: Vec3 | null) => point !== null && len(sub(point, trunk[ROOT[limb]])) > OVERSTRETCHED * limbMax(ctx, limb)
  const short = LIMBS.filter((limb) => beyond(from, limb, last[limb]) || beyond(to, limb, next[limb]))
  return { ...plan, a, b, from, ready, to, last, next, short, bow }
}

interface Tether {
  limb: Limb
  point: Vec3
  /** Extra length: 0 while planted, long once the limb is clear of the contact. */
  slack: number
}

/** How far from the shoulder or hip a contact may be along the wall. */
const tetherRadius = (ctx: PlannerContext, { limb, point, slack }: Tether, root: Vec3) =>
  Math.sqrt(Math.max(0, (limbMax(ctx, limb) + slack) ** 2 - (root.z - point.z) ** 2))

/** Whether no limb would be flagged as overstretched. Rounding must not put a limb at the limit over it. */
function inReach(trunk: Trunk, tethers: Tether[], ctx: PlannerContext): boolean {
  return tethers.every(({ limb, point, slack }) => len(sub(point, trunk[ROOT[limb]])) - slack <= (OVERSTRETCHED - 1e-9) * limbMax(ctx, limb))
}

/**
 * Slide the trunk along the wall by the least that keeps planted limbs in
 * reach. Settled plans are already in reach, except where a deadpoint may be
 * caught at a stretch. If no position reaches every contact, the limbs that are
 * `short` in the plan give way, so that the others stay on, and are flagged as
 * overstretched.
 */
function fitTrunk(trunk: Trunk, tethers: Tether[], ctx: PlannerContext, short: Limb[]): Trunk {
  let dx = 0
  let dy = 0
  /** False if some limb is still out of reach at the end. */
  const slide = (active: Tether[]): boolean => {
    for (let pass = 0; pass < 120; pass++) {
      let moved = false
      for (const tether of active) {
        const { limb, point } = tether
        const root = trunk[ROOT[limb]]
        const r = tetherRadius(ctx, tether, root)
        const ex = root.x + dx - point.x
        const ey = root.y + dy - point.y
        const d = Math.hypot(ex, ey)
        if (d <= r + 1e-7) continue
        dx -= ex * (1 - r / d)
        dy -= ey * (1 - r / d)
        moved = true
      }
      if (!moved) return true
    }
    return false
  }
  if (!slide(tethers) && short.length > 0) slide(tethers.filter(({ limb }) => !short.includes(limb)))
  return dx === 0 && dy === 0 ? trunk : mapTrunk((key) => add(trunk[key], { x: dx, y: dy, z: 0 }))
}

/**
 * How far a shoulder or hip has to come away from the wall so that a limb
 * planted right beside it does not fold too far. The planner's pose stays the
 * same in the wall plane. It starts a little early for contacts that stand out
 * farther than the body, so that the move out is gradual.
 */
function foldLift(ctx: PlannerContext, limb: Limb, root: Vec3, contact: Vec3 | null): number {
  if (!contact) return 0
  const min = limbMin(ctx, limb)
  const r = Math.hypot(contact.x - root.x, contact.y - root.y)
  if (r >= 1.5 * min) return 0
  const z = r < min ? contact.z + Math.sqrt(min * min - r * r) : root.z + (contact.z - root.z) * ease((1.5 * min - r) / (0.5 * min))
  return Math.max(0, z - root.z)
}

const LIFT_M = 0.06
const RELEASE_SLACK_M = 3

/** A limb in the air: off the straight line, off the wall, and neither folded too far nor longer than it is. */
function airborne(ctx: PlannerContext, limb: Limb, target: Vec3, root: Vec3, bow: Vec3, p: number): Vec3 {
  const swing = Math.sin(Math.PI * p)
  const at = add(target, scale(bow, swing))
  // Not past the shoulder or hip, which would turn the upper arm or thigh backward.
  at.z += Math.min(LIFT_M, Math.max(0, root.z - at.z)) * swing
  const min = limbMin(ctx, limb)
  const r = Math.hypot(at.x - root.x, at.y - root.y)
  const clear = Math.sqrt(Math.max(0, min * min - (at.z - root.z) ** 2))
  if (r < clear) {
    // Around the shoulder or hip, not through it.
    const out = r > 1e-6 ? { x: (at.x - root.x) / r, y: (at.y - root.y) / r } : { x: side(limb), y: 0 }
    at.x = root.x + out.x * clear
    at.y = root.y + out.y * clear
  }
  const to = sub(at, root)
  const max = limbMax(ctx, limb)
  return len(to) <= max ? at : add(root, scale(to, max / len(to)))
}

/** The body `u` of the way (0–1) along the path between two settled positions. */
function skeletonDuring(move: Move, ctx: PlannerContext, u: number): Skeleton {
  const { a, b, limbs, last, next } = move
  const s = phase(u, move.shift)
  const q = phase(u, move.drive)
  const progress = (limb: Limb) => {
    const window = limbs[limb]
    return window ? phase(u, window) : q
  }
  const tethers: Tether[] = []
  for (const limb of LIMBS) {
    const p = progress(limb)
    const moving = !!limbs[limb]
    const arriving = next[limb]
    if (arriving) tethers.push({ limb, point: arriving, slack: moving ? RELEASE_SLACK_M * (1 - p) : 0 })
    const leaving = moving ? last[limb] : null
    if (leaving) tethers.push({ limb, point: leaving, slack: RELEASE_SLACK_M * p })
  }
  // The trunk stays between its three poses, so a contact that all three reach is reached throughout.
  const path = mapTrunk((key) => mix(mix(move.from[key], move.ready[key], s), move.to[key], q))
  /** The trunk `k` of the way from where the move started to where it would be now. */
  const trunkAt = (k: number) => fitTrunk(k === 1 ? path : mapTrunk((key) => mix(move.from[key], path[key], k)), tethers, ctx, move.short)
  let trunk = trunkAt(1)
  // The body sets off before the last limb lets go. At full stretch, turning toward the next position can put the
  // old contact out of reach, so the body waits as far along as it still reaches. Half way through the reach, the
  // old contact no longer holds it back.
  const holding = Math.min(...LIMBS.filter((limb) => limbs[limb]).map(progress)) < 0.5
  if (holding && !inReach(trunk, tethers, ctx) && inReach(trunkAt(0), tethers, ctx)) {
    let reaches = 0
    let short = 1
    for (let i = 0; i < 16; i++) {
      const k = (reaches + short) / 2
      if (inReach(trunkAt(k), tethers, ctx)) reaches = k
      else short = k
    }
    trunk = trunkAt(reaches)
  }
  return assemble(ctx, trunk, (limb) => {
    const p = progress(limb)
    const root = trunk[ROOT[limb]]
    const lift = foldLift(ctx, limb, root, last[limb]) * (1 - p) + foldLift(ctx, limb, root, next[limb]) * p
    const target = mix(
      limbTarget(ctx, a.contacts, a.pose.stance, trunk, limb, a.statics.flag),
      limbTarget(ctx, b.contacts, b.pose.stance, trunk, limb, b.statics.flag),
      p,
    )
    const bow = move.bow[limb]
    return {
      target: bow && p > 0 && p < 1 ? airborne(ctx, limb, target, { ...root, z: root.z + lift }, bow, p) : target,
      bend: mix(bendDirection(a.contacts, a.pose.stance, limb), bendDirection(b.contacts, b.pose.stance, limb), p),
      lift,
    }
  })
}

const TIMING_SAMPLES = 240
/** A sample in which some joint travels farther than this is halved, up to MAX_SPLITS times. */
const SAMPLE_TRAVEL_M = 0.005
const MAX_SPLITS = 20
/** Joint speed, in meters per move, above which the path is given extra time. */
const EASY_SPEED = 2
/** An elbow or knee that swings around its limb by a radian counts as this much travel, so its side never flips at once. */
const SWING_M = 0.1
/** A limb straighter than this, by the offset of its elbow or knee, has no side to swing to. */
const STRAIGHT_M = 0.01

/** From the line between the ends of a limb to its elbow or knee. */
function bendOffset(sk: Skeleton, limb: Limb): Vec3 {
  const [root, mid, end] = LIMB_JOINTS[limb]
  const axis = norm(sub(sk[end], sk[root]))
  const to = sub(sk[mid], sk[root])
  return sub(to, scale(axis, dot(to, axis)))
}

function travelBetween(from: Skeleton, to: Skeleton): number {
  let travel = 0
  for (const joint of SKELETON_JOINTS) travel = Math.max(travel, len(sub(to[joint], from[joint])))
  for (const limb of LIMBS) {
    const a = bendOffset(from, limb)
    const b = bendOffset(to, limb)
    if (len(a) < STRAIGHT_M || len(b) < STRAIGHT_M) continue
    travel = Math.max(travel, SWING_M * Math.atan2(len(cross(a, b)), dot(a, b)))
  }
  return travel
}

/** Path positions, and the share of the move's time at which each is reached. */
interface Timing {
  path: number[]
  time: number[]
}

/**
 * Spread the move's time over its path, with more of it for fast stretches.
 * Even samples are not enough: when a shoulder passes a hold along the elbow's
 * bend direction, the elbow swings around within a tiny part of the path.
 */
function moveTiming(move: Move, ctx: PlannerContext): Timing {
  const path = [0]
  const time = [0]
  const visit = (u0: number, from: Skeleton, u1: number, to: Skeleton, splits: number) => {
    const travel = travelBetween(from, to)
    if (travel > SAMPLE_TRAVEL_M && splits < MAX_SPLITS) {
      const mid = (u0 + u1) / 2
      const between = skeletonDuring(move, ctx, mid)
      visit(u0, from, mid, between, splits + 1)
      visit(mid, between, u1, to, splits + 1)
      return
    }
    path.push(u1)
    time.push(time[time.length - 1] + Math.max(u1 - u0, travel / EASY_SPEED))
  }
  let last = skeletonDuring(move, ctx, 0)
  for (let i = 1; i <= TIMING_SAMPLES; i++) {
    const next = skeletonDuring(move, ctx, i / TIMING_SAMPLES)
    visit((i - 1) / TIMING_SAMPLES, last, i / TIMING_SAMPLES, next, 0)
    last = next
  }
  const total = time[time.length - 1]
  return { path, time: time.map((v) => v / total) }
}

/** Path position at playback fraction `t`. */
function pathAt({ path, time }: Timing, t: number): number {
  let lo = 0
  let hi = time.length - 1
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1
    if (time[mid] < t) lo = mid
    else hi = mid
  }
  return path[lo] + (path[hi] - path[lo]) * clamp01((t - time[lo]) / (time[hi] - time[lo]))
}

interface Prepared {
  move: Move
  /** Made when the move is first animated. The starting position never is. */
  timing?: Timing
}
const moves = new WeakMap<PlannerContext, WeakMap<BetaStep, Prepared>>()

function preparedMove(a: BetaStep, b: BetaStep, ctx: PlannerContext): Prepared {
  let perStep = moves.get(ctx)
  if (!perStep) moves.set(ctx, (perStep = new WeakMap()))
  let found = perStep.get(b)
  if (!found || found.move.a !== a) perStep.set(b, (found = { move: prepareMove(a, b, ctx) }))
  return found
}

/**
 * Skeleton at continuous playback time `s` where floor(s) is the step index
 * and frac(s) is progress through that step's motion (0 = previous pose).
 * `s = steps.length` is the last step, settled.
 */
export function skeletonAt(beta: Beta, ctx: PlannerContext, s: number): { skeleton: Skeleton; step: BetaStep; t: number } {
  const steps = beta.steps
  const max = Math.max(0, steps.length - 1)
  const clamped = Math.min(max + 1, Math.max(0, s))
  const i = Math.min(max, Math.floor(clamped))
  const t = clamped - i
  const step = steps[i]
  const prepared = preparedMove(steps[Math.max(0, i - 1)], step, ctx)
  const u = i === 0 ? 1 : pathAt((prepared.timing ??= moveTiming(prepared.move, ctx)), t)
  return { skeleton: skeletonDuring(prepared.move, ctx, u), step, t }
}

/** Project wall-local (x,y) through the route frame to normalized image coords. */
export function skeletonToNormalized(sk: Skeleton, ctx: PlannerContext): Record<JointName, { u: number; v: number }> {
  const out = {} as Record<JointName, { u: number; v: number }>
  for (const key of Object.keys(sk) as (keyof Skeleton)[]) {
    if (key === 'overstretched') continue
    const p = sk[key]
    out[key] = ctx.frame.toNormalized({ x: p.x, y: p.y })
  }
  return out
}

export function dimsFor(profile: ClimberProfile): BodyDims {
  return bodyDims(profile)
}
