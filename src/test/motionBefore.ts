import { contactTarget, SKELETON_JOINTS, twoBoneIk, type Skeleton, type Vec3 } from '../avatar/skeleton'
import { flagLimb, flagPoint, hipGap, hipPos, isHand, shoulderCenter, shoulderGap, shoulderPos, side } from '../planner/body'
import { LIMBS, type Beta, type BetaStep, type Contacts, type FootContact, type FootLimb, type Limb, type PlannerContext, type Pose } from '../planner/types'

/*
 * Frozen copy of the motion before the phases of a move were added (commit
 * 47e70cf), so it can be measured again on any machine. Do not improve it.
 */

const add = (a: Vec3, b: Vec3): Vec3 => ({ x: a.x + b.x, y: a.y + b.y, z: a.z + b.z })
const sub = (a: Vec3, b: Vec3): Vec3 => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z })
const scale = (a: Vec3, s: number): Vec3 => ({ x: a.x * s, y: a.y * s, z: a.z * s })
const len = (a: Vec3) => Math.hypot(a.x, a.y, a.z)
const mix = (a: Vec3, b: Vec3, t: number): Vec3 => add(a, scale(sub(b, a), t))
const ease = (t: number) => t * t * (3 - 2 * t)
const clamp01 = (t: number) => Math.max(0, Math.min(1, t))

const TRUNK_JOINTS = ['pelvis', 'chest', 'neck', 'head', 'L_shoulder', 'R_shoulder', 'L_hip', 'R_hip'] as const
type Trunk = Record<(typeof TRUNK_JOINTS)[number], Vec3>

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

function freeFoot(ctx: PlannerContext, trunk: Trunk, limb: FootLimb, flagging: boolean): Vec3 {
  if (flagging) {
    const p = flagPoint({ x: trunk.pelvis.x, y: trunk.pelvis.y, lean: 0, stance: 'square' }, ctx, limb)
    return { x: p.x, y: p.y, z: 0.06 }
  }
  const θ = (ctx.angleDeg * Math.PI) / 180
  const p = add(trunk[ROOT[limb]], scale({ x: 0, y: -Math.cos(θ), z: Math.sin(θ) }, 0.55 * ctx.dims.leg))
  return { ...p, z: Math.max(0.03, p.z) }
}

function limbTarget(ctx: PlannerContext, contacts: Contacts, stance: Pose['stance'], trunk: Trunk, limb: Limb, flag?: Limb | null): Vec3 {
  const planted = contactTarget(ctx, contacts, limb)
  if (planted) return planted
  if (isHand(limb)) return add(trunk[ROOT[limb]], { x: side(limb) * 0.1, y: -0.3, z: 0.15 })
  const flagged = flagLimb(stance) ?? flag ?? null
  return freeFoot(ctx, trunk, limb, flagged ? flagged === limb : !contacts[limb === 'LF' ? 'RF' : 'LF'])
}

function bendDirection(contacts: Contacts, stance: Pose['stance'], limb: Limb): Vec3 {
  const s = side(limb)
  if (isHand(limb)) return { x: s * 0.6, y: -1, z: 0.6 }
  if (stance === (limb === 'LF' ? 'drop-knee-L' : 'drop-knee-R')) return { x: s * 0.15, y: -1, z: 0.15 }
  return contacts[limb] ? { x: s * 0.9, y: 0.1, z: 0.8 } : { x: s * 0.85, y: -0.7, z: 0.25 }
}

function assemble(ctx: PlannerContext, trunk: Trunk, limbs: (limb: Limb) => { target: Vec3; bend: Vec3 }): Skeleton {
  const { upperArm, forearm, thigh, shank } = ctx.dims
  const overstretched: Limb[] = []
  const [La, Ra, Ll, Rl] = LIMBS.map((limb) => {
    const root = trunk[ROOT[limb]]
    const { target, bend } = limbs(limb)
    const ik = twoBoneIk(root, target, isHand(limb) ? upperArm : thigh, isHand(limb) ? forearm : shank, add(root, bend))
    if (ik.stretch > 1.005) overstretched.push(limb)
    return ik
  })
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

type Window = [start: number, end: number]
const phase = (u: number, [start, end]: Window) => ease(clamp01((u - start) / (end - start)))

function sameFoot(a: FootContact, b: FootContact): boolean {
  if (!a || !b) return a === b
  if (a.kind === 'smear') return b.kind === 'smear' && a.x === b.x && a.y === b.y
  return b.kind === 'hold' && a.id === b.id && a.patch === b.patch
}

function schedule(a: Contacts, b: Contacts): { body: Window; limbs: Partial<Record<Limb, Window>> } {
  const hands = (['LH', 'RH'] as const).filter((l) => a[l] !== b[l])
  const feet = (['LF', 'RF'] as const).filter((l) => !sameFoot(a[l], b[l]))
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

function fitTrunk(trunk: Trunk, tethers: { limb: Limb; point: Vec3; slack: number }[], ctx: PlannerContext): Trunk {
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

function liftTarget(target: Vec3, root: Vec3, p: number, max: number): Vec3 {
  const near = ease(clamp01(1 - Math.hypot(target.x - root.x, target.y - root.y) / 0.35))
  const lifted = { ...target, z: target.z + Math.sin(Math.PI * p) * (0.12 + 0.35 * near) }
  const to = sub(lifted, root)
  return len(to) <= max ? lifted : add(root, scale(to, max / len(to)))
}

function skeletonBetween(a: BetaStep, b: BetaStep, ctx: PlannerContext, u: number): Skeleton {
  const { body, limbs } = schedule(a.contacts, b.contacts)
  const q = phase(u, body)
  const from = trunkFromPose(a.pose, ctx)
  const to = trunkFromPose(b.pose, ctx)
  const progress = (limb: Limb) => {
    const window = limbs[limb]
    return window ? phase(u, window) : q
  }
  const tethers: Parameters<typeof fitTrunk>[1] = []
  for (const limb of LIMBS) {
    const p = progress(limb)
    const moving = !!limbs[limb]
    const next = contactTarget(ctx, b.contacts, limb)
    if (next) tethers.push({ limb, point: next, slack: moving ? 3 * (1 - p) : 0 })
    const last = moving ? contactTarget(ctx, a.contacts, limb) : null
    if (last) tethers.push({ limb, point: last, slack: 3 * p })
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

interface Timing {
  path: number[]
  time: number[]
}
const timings = new WeakMap<PlannerContext, WeakMap<BetaStep, Timing>>()

function moveTiming(a: BetaStep, b: BetaStep, ctx: PlannerContext): Timing {
  let perStep = timings.get(ctx)
  if (!perStep) timings.set(ctx, (perStep = new WeakMap()))
  const cached = perStep.get(b)
  if (cached) return cached
  const path = [0]
  const time = [0]
  const visit = (u0: number, from: Skeleton, u1: number, to: Skeleton, splits: number) => {
    const travel = Math.max(...SKELETON_JOINTS.map((j) => len(sub(to[j], from[j]))))
    if (travel > 0.005 && splits < 20) {
      const mid = (u0 + u1) / 2
      const between = skeletonBetween(a, b, ctx, mid)
      visit(u0, from, mid, between, splits + 1)
      visit(mid, between, u1, to, splits + 1)
      return
    }
    path.push(u1)
    time.push(time[time.length - 1] + Math.max(u1 - u0, travel / 2))
  }
  let last = skeletonBetween(a, b, ctx, 0)
  for (let i = 1; i <= 240; i++) {
    const next = skeletonBetween(a, b, ctx, i / 240)
    visit((i - 1) / 240, last, i / 240, next, 0)
    last = next
  }
  const total = time[time.length - 1]
  const timing = { path, time: time.map((v) => v / total) }
  perStep.set(b, timing)
  return timing
}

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

/** The old `skeletonAt(beta, ctx, s).skeleton`. */
export function motionBefore(beta: Beta, ctx: PlannerContext, s: number): Skeleton {
  const { steps } = beta
  const max = Math.max(0, steps.length - 1)
  const clamped = Math.min(max + 1, Math.max(0, s))
  const i = Math.min(max, Math.floor(clamped))
  const step = steps[i]
  const prev = steps[Math.max(0, i - 1)]
  return skeletonBetween(prev, step, ctx, i === 0 ? 1 : pathAt(moveTiming(prev, step, ctx), clamped - i))
}
