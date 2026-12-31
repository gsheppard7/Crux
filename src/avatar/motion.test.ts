import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { DEFAULT_CLIMBER } from '../climber/profile'
import { evaluateStatics, solvePose, supportWithout } from '../planner/body'
import { buildContext } from '../planner/context'
import { planBeta } from '../planner/search'
import { LIMBS, type Beta, type BetaStep, type Contacts, type Limb, type PlannerContext, type Pose } from '../planner/types'
import { motionBefore } from '../test/motionBefore'
import { foothold, movementFixtures, wallRoute } from '../test/movementFixtures'
import { contactTarget, JOINT_LIMITS, LIMB_JOINTS, SKELETON_JOINTS, skeletonAt, skeletonFromPose, type Skeleton, type Vec3 } from './skeleton'
import { MOVE_SECONDS, moveDurations, moveSeconds, START_SECONDS } from './timing'

/** One frame is 1/60 of a move, however long the move takes. */
const FRAMES = 60
const PLANTED_M = 0.005

type Animate = (beta: Beta, ctx: PlannerContext, s: number) => Skeleton
const now: Animate = (beta, ctx, s) => skeletonAt(beta, ctx, s).skeleton

const sub = (a: Vec3, b: Vec3): Vec3 => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z })
const dot = (a: Vec3, b: Vec3) => a.x * b.x + a.y * b.y + a.z * b.z
const len = (a: Vec3) => Math.hypot(a.x, a.y, a.z)
const dist = (a: Vec3, b: Vec3) => len(sub(a, b))
const degrees = (radians: number) => (radians * 180) / Math.PI
const between = (a: Vec3, b: Vec3) => degrees(Math.acos(Math.max(-1, Math.min(1, dot(a, b) / (len(a) * len(b) || 1)))))

const sameContact = (a: BetaStep, b: BetaStep, limb: Limb) => JSON.stringify(a.contacts[limb]) === JSON.stringify(b.contacts[limb])
const endOf = (sk: Skeleton, limb: Limb) => sk[LIMB_JOINTS[limb][2]]

/** From the line between hand and shoulder, or foot and hip, to the elbow or knee. */
function bendOffset(sk: Skeleton, limb: Limb): Vec3 {
  const [root, mid, end] = LIMB_JOINTS[limb].map((joint) => sk[joint])
  const line = sub(end, root)
  const to = sub(mid, root)
  const k = dot(to, line) / (dot(line, line) || 1)
  return { x: to.x - k * line.x, y: to.y - k * line.y, z: to.z - k * line.z }
}

/** The planner's pose that a drawn trunk has. The hips turn only after the release. */
function poseOf(sk: Skeleton, stance: Pose['stance'], ctx: PlannerContext): Pose {
  const rise = sk.chest.y + 0.15 * ctx.dims.torso - sk.pelvis.y
  return { x: sk.pelvis.x, y: sk.pelvis.y, lean: Math.atan2(sk.chest.x - sk.pelvis.x, rise), stance }
}

/** The last frame in which the moving limb is still on its old contact. Null if it had none. */
function releaseFrame(beta: Beta, ctx: PlannerContext, i: number, limb: Limb, animate: Animate): number | null {
  const contact = contactTarget(ctx, beta.steps[i - 1].contacts, limb)
  if (!contact || sameContact(beta.steps[i - 1], beta.steps[i], limb)) return null
  for (let f = 1; f <= FRAMES; f++) if (dist(endOf(animate(beta, ctx, i + f / FRAMES), limb), contact) > PLANTED_M) return f - 1
  return null
}

interface Motion {
  /** Largest gap between a planted hand or foot and its contact, meters. */
  drift: number
  driftAt: string
  /** Largest distance any joint covers in one frame, meters. */
  jump: number
  jumpAt: string
  /** Largest turn of an elbow or knee around its limb in one frame, degrees. */
  turn: number
  turnAt: string
  /** Most folded elbow or knee, and most an upper arm or thigh points away from the wall, degrees. */
  bend: number
  back: number
  /** Lowest support in the drawn pose at the moment a limb lets go. */
  support: number
  frames: number
  /** Frames with any overstretched limb, wherever they are. */
  stretched: number
  stretchedAt: string[]
  /** Steps that start or end in a planned pose the figure cannot reach. */
  unreachable: Set<number>
}

function measure(beta: Beta, ctx: PlannerContext, animate: Animate): Motion {
  const out: Motion = {
    drift: 0, driftAt: '-', jump: 0, jumpAt: '-', turn: 0, turnAt: '-', bend: 0, back: -90, support: 1,
    frames: 0, stretched: 0, stretchedAt: [], unreachable: new Set(),
  }
  const settled = beta.steps.map((_, j) => animate(beta, ctx, j + 1).overstretched)
  /** Limbs that the plan itself puts past their reach at the end of a step. They cannot be on the contact. */
  const short = beta.steps.map((step, j) => {
    const planned = skeletonFromPose(step.contacts, step.pose, ctx, { flag: step.statics.flag }).overstretched
    return planned.filter((limb) => settled[j].includes(limb))
  })
  let last: Skeleton | null = null
  for (let i = 1; i < beta.steps.length; i++) {
    const [before, after] = [beta.steps[i - 1], beta.steps[i]]
    if (settled[i - 1].length > 0 || settled[i].length > 0) out.unreachable.add(i)
    for (let f = i === 1 ? 0 : 1; f <= FRAMES; f++) {
      // The end of the last step has no step after it, and the others are checked for continuity below.
      const sk = animate(beta, ctx, f === FRAMES && i < beta.steps.length - 1 ? i + 1 - 1e-9 : i + f / FRAMES)
      const at = `step ${i} frame ${f}`
      out.frames++
      if (sk.overstretched.length > 0) {
        out.stretched++
        out.stretchedAt.push(`${at} ${sk.overstretched.join('+')}`)
      }
      for (const joint of SKELETON_JOINTS) {
        const d = last ? dist(sk[joint], last[joint]) : 0
        if (d > out.jump) Object.assign(out, { jump: d, jumpAt: `${at} ${joint}` })
      }
      for (const limb of LIMBS) {
        const [root, mid, end] = LIMB_JOINTS[limb].map((joint) => sk[joint])
        out.bend = Math.max(out.bend, 180 - between(sub(root, mid), sub(end, mid)))
        out.back = Math.max(out.back, degrees(Math.asin(Math.max(-1, Math.min(1, (mid.z - root.z) / dist(mid, root))))))
        if (last) {
          const [was, is] = [bendOffset(last, limb), bendOffset(sk, limb)]
          // A nearly straight limb has no visible side.
          const turn = len(was) > 0.03 && len(is) > 0.03 ? between(was, is) : 0
          if (turn > out.turn) Object.assign(out, { turn, turnAt: `${at} ${limb}` })
        }
        // Every other limb has to stay on, also during and after a deadpoint.
        if (short[i - 1].includes(limb) || short[i].includes(limb)) continue
        const contact = f === 0 || sameContact(before, after, limb) ? contactTarget(ctx, before.contacts, limb) : f === FRAMES ? contactTarget(ctx, after.contacts, limb) : null
        const gap = contact ? dist(endOf(sk, limb), contact) : 0
        if (gap > out.drift) Object.assign(out, { drift: gap, driftAt: `${at} ${limb}` })
      }
      last = sk
    }
    const release = after.limb ? releaseFrame(beta, ctx, i, after.limb, animate) : null
    if (after.limb && release !== null) {
      const pose = poseOf(animate(beta, ctx, i + release / FRAMES), before.pose.stance, ctx)
      out.support = Math.min(out.support, supportWithout(before.contacts, pose, ctx, after.limb))
    }
  }
  return out
}

/** Milliseconds to prepare a beta once, and to draw one frame after that. */
function drawTime(beta: Beta, ctx: PlannerContext, animate: Animate): { prepare: number; frame: number } {
  const pass = () => {
    const t0 = performance.now()
    for (let k = FRAMES; k <= beta.steps.length * FRAMES; k++) animate(beta, ctx, k / FRAMES)
    return performance.now() - t0
  }
  const first = pass()
  const second = pass()
  return { prepare: Math.max(0, first - second), frame: second / ((beta.steps.length - 1) * FRAMES + 1) }
}

interface Row {
  name: string
  solved: boolean
  planMs: number
  before?: Motion
  after?: Motion
  time?: Record<'before' | 'after', ReturnType<typeof drawTime>>
}
const rows: Row[] = []
/** How often the checks that depend on the plan had something to look at. */
const seen = { shifts: 0, reaches: 0 }

describe.each(movementFixtures)('motion: $name', ({ name, route, profile }) => {
  const ctx = buildContext(route(), profile)
  let beta: Beta | null = null
  let motion: Motion | null = null

  beforeAll(() => {
    const res = planBeta(route(), profile, { maxBetas: 1, timeBudgetMs: 30000 })
    beta = res.ok ? res.betas[0] : null
    const row: Row = { name, solved: res.ok, planMs: res.stats.ms }
    if (beta) {
      // On its own context, so that the preparation is not already done.
      const fresh = buildContext(route(), profile)
      row.time = { before: drawTime(beta, fresh, motionBefore), after: drawTime(beta, fresh, now) }
      row.before = measure(beta, ctx, motionBefore)
      row.after = motion = measure(beta, ctx, now)
    }
    rows.push(row)
  }, 90000)

  it('stays on planted contacts, in reach and within the joint limits', () => {
    if (!beta || !motion) return
    const m = motion
    // Only a deadpoint may be planned beyond the reach. The figure then shows the stretch.
    for (const i of m.unreachable) expect(beta.steps[i].dynamic || beta.steps[i - 1].dynamic, `step ${i} is static but cannot be drawn`).toBe(true)
    expect(m.drift, m.driftAt).toBeLessThan(PLANTED_M)
    expect(m.stretched / m.frames, m.stretchedAt.join(', ')).toBeLessThan(0.02)
    expect(m.bend).toBeLessThanOrEqual(JOINT_LIMITS.bend + 0.5)
    expect(m.back).toBeLessThanOrEqual(JOINT_LIMITS.back)
  })

  it('moves no joint more than 10 cm in a frame, and flips no elbow or knee', () => {
    if (!motion) return
    expect(motion.jump, motion.jumpAt).toBeLessThanOrEqual(0.1)
    expect(motion.turn, motion.turnAt).toBeLessThan(90)
  })

  it('is continuous from one step to the next', () => {
    if (!beta) return
    for (let i = 2; i < beta.steps.length; i++) {
      const [end, start] = [now(beta, ctx, i - 1e-6), now(beta, ctx, i)]
      for (const joint of SKELETON_JOINTS) expect(dist(end[joint], start[joint]), `step ${i} ${joint}`).toBeLessThan(0.001)
    }
  })

  it('moves the hips toward the planned support before the limb lets go', () => {
    if (!beta) return
    for (let i = 1; i < beta.steps.length; i++) {
      const [before, step] = [beta.steps[i - 1], beta.steps[i]]
      const changed = LIMBS.filter((limb) => !sameContact(before, step, limb))
      // By the frame that shows the release, the hips are already on their way to the next pose. A small shift can be lost in that.
      if (!step.limb || !step.prep || step.prep.shiftM < 0.05 || changed.length !== 1) continue
      const release = releaseFrame(beta, ctx, i, step.limb, now)
      if (release === null) continue
      const [start, ready] = [now(beta, ctx, i).pelvis, now(beta, ctx, i + release / FRAMES).pelvis]
      const way = { x: step.prep.pose.x - before.pose.x, y: step.prep.pose.y - before.pose.y }
      const moved = ((ready.x - start.x) * way.x + (ready.y - start.y) * way.y) / Math.hypot(way.x, way.y)
      expect(moved, `step ${i}`).toBeGreaterThan(0.25 * step.prep.shiftM)
      seen.shifts++
    }
  })

  it('reaches along a curve that the 2D view shows', () => {
    if (!beta || !motion) return
    for (let i = 1; i < beta.steps.length; i++) {
      if (motion.unreachable.has(i)) continue
      for (const limb of LIMBS) {
        const from = contactTarget(ctx, beta.steps[i - 1].contacts, limb)
        const to = contactTarget(ctx, beta.steps[i].contacts, limb)
        if (!from || !to) continue
        const length = Math.hypot(to.x - from.x, to.y - from.y)
        if (length < 0.25) continue
        let off = 0
        for (let f = 0; f <= FRAMES; f++) {
          const p = endOf(now(beta, ctx, i + Math.min(f / FRAMES, 1 - 1e-9)), limb)
          off = Math.max(off, Math.abs((p.x - from.x) * (to.y - from.y) - (p.y - from.y) * (to.x - from.x)) / length)
        }
        expect(off, `step ${i} ${limb}`).toBeGreaterThan(0.02)
        seen.reaches++
      }
    }
  })

  it('takes a human time over every move, and the same time again', () => {
    if (!beta) return
    const seconds = moveDurations(beta, ctx)
    expect(seconds).toHaveLength(beta.steps.length)
    for (const s of seconds) {
      expect(s).toBeGreaterThanOrEqual(MOVE_SECONDS.min)
      expect(s).toBeLessThanOrEqual(MOVE_SECONDS.max)
    }
    expect(moveDurations(beta, buildContext(route(), profile))).toEqual(seconds)
    expect(now(beta, buildContext(route(), profile), 1.4)).toEqual(now(beta, ctx, 1.4))
  })
})

it('solves both samples, and finds shifts and long reaches to check', () => {
  for (const name of ['V1 sample', 'V4 sample']) expect(rows.find((r) => r.name === name)?.solved, name).toBe(true)
  expect(seen.shifts).toBeGreaterThan(0)
  expect(seen.reaches).toBeGreaterThan(0)
})

afterAll(() => {
  const line = (row: Row, when: 'before' | 'after') => {
    const m = row[when]
    const time = row.time?.[when]
    if (!m || !time) return `| ${row.name} | ${when} | no | - | - | - | - | - | - | - | - | - | - |`
    const cells = [
      row.name,
      when,
      'yes',
      `${(m.drift * 1000).toFixed(1)} mm`,
      m.support.toFixed(2),
      `${m.stretched} of ${m.frames}`,
      m.unreachable.size,
      `${(m.jump * 100).toFixed(1)} cm (${m.jumpAt})`,
      `${m.turn.toFixed(0)}°`,
      `${m.bend.toFixed(0)}°, ${m.back.toFixed(0)}°`,
      `${row.planMs} ms`,
      `${time.prepare.toFixed(0)} ms`,
      `${time.frame.toFixed(3)} ms`,
    ]
    return `| ${cells.join(' | ')} |`
  }
  console.log(
    [
      'Motion before and after the phases of a move. Both draw the same plan, so solved and planning time are the same.',
      '| Fixture | Motion | Solved | Contact drift | Lowest support at release | Overstretched frames | Steps planned past reach | Largest joint jump | Largest elbow or knee turn per frame | Most bend, most back | Planning | Preparing once | Per frame |',
      '|---|---|---|---|---|---|---|---|---|---|---|---|---|',
      ...rows.flatMap((row) => [line(row, 'before'), line(row, 'after')]),
      `Solved ${rows.filter((r) => r.solved).length} of ${rows.length}.`,
    ].join('\n'),
  )
})

describe('without a pose from the planner', () => {
  const route = wallRoute(
    [
      { id: 's1', x: 1.3, y: 1.6 },
      { id: 's2', x: 1.7, y: 1.6 },
      { id: 'up', x: 1.6, y: 2.1 },
      { id: 'far', x: 1.65, y: 2.8 },
      foothold('f1', 1.3, 0.6),
      foothold('f2', 1.7, 0.6),
      foothold('f3', 1.75, 0.95),
    ],
    { angle: 0, start: ['s1', 's2'], finish: ['up'] },
  )
  const ctx = buildContext(route, DEFAULT_CLIMBER)
  const START: Contacts = { LH: 's1', RH: 's2', LF: { kind: 'hold', id: 'f1' }, RF: { kind: 'hold', id: 'f2' } }
  const step = (index: number, limb: Limb | null, contacts: Contacts, more: Partial<BetaStep> = {}): BetaStep => {
    const { pose, stretch, violations } = solvePose(contacts, ctx)
    expect(violations).toEqual([])
    const statics = evaluateStatics(contacts, pose, ctx)
    return { index, kind: 'reach', limb, contacts, pose, statics, uMid: null, stretch, dynamic: false, title: '', detail: [], caveats: [], ...more }
  }
  const betaOf = (...steps: BetaStep[]): Beta => ({ id: 't', label: 't', steps, cost: 0, cruxStep: 0, maxEffort: 0, summary: '', verdict: '', caveats: [] })

  it('still shifts over the standing foot before the other one lifts', () => {
    const beta = betaOf(step(0, null, START), step(1, 'RF', { ...START, RF: { kind: 'hold', id: 'f3' } }))
    const release = releaseFrame(beta, ctx, 1, 'RF', now)!
    expect(release).toBeGreaterThan(5)
    expect(now(beta, ctx, 1 + release / FRAMES).pelvis.x).toBeLessThan(now(beta, ctx, 1).pelvis.x - 0.03)
    const m = measure(beta, ctx, now)
    expect(m.drift, m.driftAt).toBeLessThan(PLANTED_M)
    expect(m.jump, m.jumpAt).toBeLessThanOrEqual(0.1)
  })

  it('lands the hand before the body settles', () => {
    const beta = betaOf(step(0, null, START), step(1, 'RH', { ...START, RH: 'up' }))
    const contact = contactTarget(ctx, beta.steps[1].contacts, 'RH')!
    const end = now(beta, ctx, 2)
    let landed = FRAMES
    while (landed > 0 && dist(now(beta, ctx, 1 + (landed - 1) / FRAMES).R_hand, contact) < PLANTED_M) landed--
    expect(landed).toBeLessThan(FRAMES - 3)
    expect(dist(now(beta, ctx, 1 + landed / FRAMES).pelvis, end.pelvis)).toBeGreaterThan(0.001)
  })

  it('keeps the feet and the other hand on when a deadpoint is planned past the reach', () => {
    const contacts: Contacts = { ...START, RH: 'far' }
    const { pose, stretch, violations } = solvePose(contacts, ctx)
    expect(violations).toEqual([expect.stringMatching(/^RH short/)])
    const start = step(0, null, START)
    const caught: BetaStep = { ...start, index: 1, kind: 'dyno', limb: 'RH', contacts, pose, stretch, statics: evaluateStatics(contacts, pose, ctx), dynamic: true }
    const beta = betaOf(start, caught, step(2, 'RH', { ...START, RH: 'up' }))
    // The hand that falls short is still marked, and nothing else is.
    expect(now(beta, ctx, 2).overstretched).toEqual(['RH'])
    const m = measure(beta, ctx, now)
    expect([...m.unreachable]).toEqual([1, 2])
    expect(m.drift, m.driftAt).toBeLessThan(PLANTED_M)
    expect(m.jump, m.jumpAt).toBeLessThanOrEqual(0.1)
  })

  it('gives more time to longer and harder moves, and less to a dynamic reach', () => {
    const start = step(0, null, START)
    const reach = step(1, 'RH', { ...START, RH: 'up' }, { effort: 0.3 })
    const seconds = (change: Partial<BetaStep>) => moveSeconds(start, { ...reach, ...change }, ctx)
    const near = step(1, 'RH', { ...START, RH: 's1' }, { effort: 0.3, pose: reach.pose })
    expect(seconds({})).toBeGreaterThan(moveSeconds(start, near, ctx))
    expect(seconds({ effort: 0.9 })).toBeGreaterThan(seconds({}))
    expect(seconds({ kind: 'cross' })).toBeGreaterThan(seconds({}))
    expect(seconds({ dynamic: true })).toBeLessThan(seconds({}))
    expect(seconds({ effort: Number.POSITIVE_INFINITY })).toBeLessThanOrEqual(MOVE_SECONDS.max)
    expect(moveDurations(betaOf(start, reach), ctx)).toEqual([START_SECONDS, seconds({})])
  })
})
