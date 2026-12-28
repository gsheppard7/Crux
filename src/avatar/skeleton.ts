import { bodyDims, type BodyDims, type ClimberProfile } from '../climber/profile'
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

const add = (a: Vec3, b: Vec3): Vec3 => ({ x: a.x + b.x, y: a.y + b.y, z: a.z + b.z })
const sub = (a: Vec3, b: Vec3): Vec3 => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z })
const scale = (a: Vec3, s: number): Vec3 => ({ x: a.x * s, y: a.y * s, z: a.z * s })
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

const ROOT: Record<Limb, keyof Trunk> = { LH: 'L_shoulder', RH: 'R_shoulder', LF: 'L_hip', RF: 'R_hip' }
const limbMax = (ctx: PlannerContext, limb: Limb) => (isHand(limb) ? ctx.dims.upperArm + ctx.dims.forearm : ctx.dims.thigh + ctx.dims.shank)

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
  return contacts[limb] ? { x: s * 0.9, y: 0.1, z: 0.8 } : { x: s * 0.85, y: -0.7, z: 0.25 }
}

function assemble(ctx: PlannerContext, trunk: Trunk, limbs: (limb: Limb) => { target: Vec3; bend: Vec3 }): Skeleton {
  const { upperArm, forearm, thigh, shank } = ctx.dims
  const overstretched: Limb[] = []
  const solve = (limb: Limb) => {
    const root = trunk[ROOT[limb]]
    const { target, bend } = limbs(limb)
    const ik = twoBoneIk(root, target, isHand(limb) ? upperArm : thigh, isHand(limb) ? forearm : shank, add(root, bend))
    if (ik.stretch > 1.005) overstretched.push(limb)
    return ik
  }
  const [La, Ra, Ll, Rl] = LIMBS.map(solve)
  return {
    ...trunk,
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

export function skeletonFromPose(contacts: Contacts, pose: Pose, ctx: PlannerContext, opts?: { flag?: Limb | null }): Skeleton {
  const trunk = trunkFromPose(pose, ctx)
  return assemble(ctx, trunk, (limb) => ({
    target: limbTarget(ctx, contacts, pose.stance, trunk, limb, opts?.flag),
    bend: bendDirection(contacts, pose.stance, limb),
  }))
}

type Window = [start: number, end: number]
const phase = (u: number, [start, end]: Window) => ease(clamp01((u - start) / (end - start)))

function sameFoot(a: FootContact, b: FootContact): boolean {
  if (!a || !b) return a === b
  if (a.kind === 'smear') return b.kind === 'smear' && a.x === b.x && a.y === b.y
  return b.kind === 'hold' && a.id === b.id && a.patch === b.patch
}

/** When each changed limb travels. Two feet go one after the other, and a freed foot leads the hand. */
function schedule(a: Contacts, b: Contacts): { body: Window; limbs: Partial<Record<Limb, Window>> } {
  const hands = (['LH', 'RH'] as const).filter((l) => a[l] !== b[l])
  const feet = (['LF', 'RF'] as const).filter((l) => !sameFoot(a[l], b[l]))
  // If the left foot takes the right foot's hold, the right foot has to leave it first.
  if (feet.length === 2 && b.LF?.kind === 'hold' && a.RF?.kind === 'hold' && b.LF.id === a.RF.id) feet.reverse()
  const limbs: Partial<Record<Limb, Window>> = {}
  if (hands.length === 0 && feet.length === 2) {
    limbs[feet[0]] = [0, 0.5]
    limbs[feet[1]] = [0.5, 1]
    return { body: [0.15, 0.85], limbs }
  }
  if (feet.length === 0 || hands.length === 0) {
    for (const l of [...hands, ...feet]) limbs[l] = [0.1, 1]
    return { body: [0, 0.7], limbs }
  }
  for (const l of hands) limbs[l] = [0.25, 1]
  if (feet.length === 2) {
    limbs[feet[0]] = [0, 0.4]
    limbs[feet[1]] = [0.4, 0.8]
    return { body: [0, 0.8], limbs }
  }
  limbs[feet[0]] = [0, 0.5]
  return { body: [0, 0.6], limbs }
}

interface Tether {
  limb: Limb
  point: Vec3
  /** Extra length: 0 while planted, long once the limb is clear of the contact. */
  slack: number
}

/**
 * Slide the trunk along the wall by the least that keeps planted limbs in
 * reach. Settled plans are already in reach, except where a deadpoint may be
 * caught at a stretch. If no position reaches every contact, the limb stays
 * flagged as overstretched.
 */
function fitTrunk(trunk: Trunk, tethers: Tether[], ctx: PlannerContext): Trunk {
  let dx = 0
  let dy = 0
  for (let pass = 0; pass < 60; pass++) {
    let moved = false
    for (const { limb, point, slack } of tethers) {
      const root = trunk[ROOT[limb]]
      const r = Math.sqrt(Math.max(0, (limbMax(ctx, limb) + slack) ** 2 - (root.z - point.z) ** 2))
      const ex = root.x + dx - point.x
      const ey = root.y + dy - point.y
      const d = Math.hypot(ex, ey)
      if (d <= r + 1e-9) continue
      dx -= ex * (1 - r / d)
      dy -= ey * (1 - r / d)
      moved = true
    }
    if (!moved) break
  }
  return dx === 0 && dy === 0 ? trunk : mapTrunk((key) => add(trunk[key], { x: dx, y: dy, z: 0 }))
}

const LIFT_M = 0.12
/** A travelling hand or foot passing this close to its own shoulder or hip swings out around it. */
const CLEARANCE_M = 0.35
const RELEASE_SLACK_M = 3

/** Lift off the wall mid-move, then keep the target inside the limb's length. */
function liftTarget(target: Vec3, root: Vec3, p: number, max: number): Vec3 {
  const near = ease(clamp01(1 - Math.hypot(target.x - root.x, target.y - root.y) / CLEARANCE_M))
  const lifted = { ...target, z: target.z + Math.sin(Math.PI * p) * (LIFT_M + CLEARANCE_M * near) }
  const to = sub(lifted, root)
  return len(to) <= max ? lifted : add(root, scale(to, max / len(to)))
}

type Settled = Pick<BetaStep, 'contacts' | 'pose' | 'statics'>

/** The body `u` of the way (0–1) along the path between two settled positions. */
function skeletonBetween(a: Settled, b: Settled, ctx: PlannerContext, u: number): Skeleton {
  const { body, limbs } = schedule(a.contacts, b.contacts)
  const q = phase(u, body)
  // Joints move in straight lines between the two poses, so a limb that reaches its contact in both reaches it throughout.
  const from = trunkFromPose(a.pose, ctx)
  const to = trunkFromPose(b.pose, ctx)
  const progress = (limb: Limb) => {
    const window = limbs[limb]
    return window ? phase(u, window) : q
  }
  const tethers: Tether[] = []
  for (const limb of LIMBS) {
    const p = progress(limb)
    const moving = !!limbs[limb]
    const next = contactTarget(ctx, b.contacts, limb)
    if (next) tethers.push({ limb, point: next, slack: moving ? RELEASE_SLACK_M * (1 - p) : 0 })
    const last = moving ? contactTarget(ctx, a.contacts, limb) : null
    if (last) tethers.push({ limb, point: last, slack: RELEASE_SLACK_M * p })
  }
  const trunk = fitTrunk(
    mapTrunk((key) => mix(from[key], to[key], q)),
    tethers,
    ctx,
  )
  return assemble(ctx, trunk, (limb) => {
    const p = progress(limb)
    const target = mix(
      limbTarget(ctx, a.contacts, a.pose.stance, trunk, limb, a.statics.flag),
      limbTarget(ctx, b.contacts, b.pose.stance, trunk, limb, b.statics.flag),
      p,
    )
    return {
      target: limbs[limb] && p > 0 && p < 1 ? liftTarget(target, trunk[ROOT[limb]], p, limbMax(ctx, limb)) : target,
      bend: mix(bendDirection(a.contacts, a.pose.stance, limb), bendDirection(b.contacts, b.pose.stance, limb), p),
    }
  })
}

const TIMING_SAMPLES = 240
/** A sample in which some joint travels farther than this is halved, up to MAX_SPLITS times. */
const SAMPLE_TRAVEL_M = 0.005
const MAX_SPLITS = 20
/** Joint speed, in meters per move, above which the path is given extra time. */
const EASY_SPEED = 2

/** Path positions, and the share of the move's time at which each is reached. */
interface Timing {
  path: number[]
  time: number[]
}
const timings = new WeakMap<PlannerContext, WeakMap<BetaStep, Timing>>()

/**
 * Spread the move's time over its path, with more of it for fast stretches.
 * Even samples are not enough: when a shoulder passes a hold along the elbow's
 * bend direction, the elbow swings around within a tiny part of the path.
 */
function moveTiming(a: BetaStep, b: BetaStep, ctx: PlannerContext): Timing {
  let perStep = timings.get(ctx)
  if (!perStep) timings.set(ctx, (perStep = new WeakMap()))
  const cached = perStep.get(b)
  if (cached) return cached
  const path = [0]
  const time = [0]
  const visit = (u0: number, from: Skeleton, u1: number, to: Skeleton, splits: number) => {
    const travel = Math.max(...SKELETON_JOINTS.map((j) => len(sub(to[j], from[j]))))
    if (travel > SAMPLE_TRAVEL_M && splits < MAX_SPLITS) {
      const mid = (u0 + u1) / 2
      const between = skeletonBetween(a, b, ctx, mid)
      visit(u0, from, mid, between, splits + 1)
      visit(mid, between, u1, to, splits + 1)
      return
    }
    path.push(u1)
    time.push(time[time.length - 1] + Math.max(u1 - u0, travel / EASY_SPEED))
  }
  let last = skeletonBetween(a, b, ctx, 0)
  for (let i = 1; i <= TIMING_SAMPLES; i++) {
    const next = skeletonBetween(a, b, ctx, i / TIMING_SAMPLES)
    visit((i - 1) / TIMING_SAMPLES, last, i / TIMING_SAMPLES, next, 0)
    last = next
  }
  const total = time[time.length - 1]
  const timing = { path, time: time.map((v) => v / total) }
  perStep.set(b, timing)
  return timing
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
  const prev = steps[Math.max(0, i - 1)]
  const u = i === 0 ? 1 : pathAt(moveTiming(prev, step, ctx), t)
  return { skeleton: skeletonBetween(prev, step, ctx, u), step, t }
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
