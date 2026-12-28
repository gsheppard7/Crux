import { beforeAll, describe, expect, it, vi } from 'vitest'
import { DEFAULT_CLIMBER } from '../climber/profile'
import { flagLimb, flagPoint, hipGap, hipPos, isHand, shoulderCenter, shoulderGap, shoulderPos, side, solvePose, evaluateStatics } from '../planner/body'
import { buildContext } from '../planner/context'
import { planBeta } from '../planner/search'
import { LIMBS, type Beta, type BetaStep, type Contacts, type FootContact, type Limb, type PlannerContext, type Pose, type StanceId } from '../planner/types'
import { sampleRoutes } from '../samples/sampleRoutes'
import { contactTarget, SKELETON_JOINTS, skeletonAt, skeletonFromPose, twoBoneIk, type JointName, type Skeleton, type Vec3 } from './skeleton'

type DrawSettled = typeof skeletonFromPose

/** Lets a test plan with the drawing check from before C-005. Null uses the real one. */
const planner = vi.hoisted(() => ({ draw: null as DrawSettled | null }))
vi.mock('./skeleton', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./skeleton')>()
  const skeletonFromPose: DrawSettled = (...args) => (planner.draw ?? actual.skeletonFromPose)(...args)
  return { ...actual, skeletonFromPose }
})

const FRAMES = 60
const END: Record<Limb, JointName> = { LH: 'L_hand', RH: 'R_hand', LF: 'L_foot', RF: 'R_foot' }
const dist = (a: Vec3, b: Vec3) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z)

type Animate = (beta: Beta, ctx: PlannerContext, s: number) => Skeleton
const current: Animate = (beta, ctx, s) => skeletonAt(beta, ctx, s).skeleton

interface Motion {
  /** Largest distance any joint covers between two frames, meters. */
  jump: number
  jumpAt: string
  overstretchedPct: number
  /** Largest gap between a planted hand or foot and its contact, meters. */
  plantedError: number
  /** Largest distance the settled pelvis is drawn from the planned one, meters. */
  bodyShift: number
}

function measure(beta: Beta, ctx: PlannerContext, animate: Animate): Motion {
  const out: Motion = { jump: 0, jumpAt: '', overstretchedPct: 0, plantedError: 0, bodyShift: 0 }
  let last: Skeleton | null = null
  let stretched = 0
  const lastStep = beta.steps.length - 1
  const total = lastStep * FRAMES
  // `k === total` is the settled final pose, frame 60 of the last step.
  for (let k = 0; k <= total; k++) {
    const i = Math.min(lastStep, 1 + Math.floor(k / FRAMES))
    const f = k - (i - 1) * FRAMES
    const sk = animate(beta, ctx, i + f / FRAMES)
    if (sk.overstretched.length > 0) stretched++
    for (const joint of SKELETON_JOINTS) {
      const d = last ? dist(sk[joint], last[joint]) : 0
      if (d > out.jump) Object.assign(out, { jump: d, jumpAt: `step ${i} frame ${f} ${joint}` })
    }
    const before = beta.steps[i - 1]
    const after = beta.steps[i]
    const settled = f === 0 ? before : f === FRAMES ? after : null
    for (const limb of LIMBS) {
      // At a step boundary every limb is planted; in between, only the ones this step leaves alone.
      if (!settled && JSON.stringify(before.contacts[limb]) !== JSON.stringify(after.contacts[limb])) continue
      const target = contactTarget(ctx, (settled ?? before).contacts, limb)
      if (target) out.plantedError = Math.max(out.plantedError, dist(sk[END[limb]], target))
    }
    if (settled) out.bodyShift = Math.max(out.bodyShift, Math.hypot(sk.pelvis.x - settled.pose.x, sk.pelvis.y - settled.pose.y))
    last = sk
  }
  out.overstretchedPct = (100 * stretched) / (total + 1)
  return out
}

/** Frozen copy of the motion before C-005 (commit 29ddb82), kept so the baseline can be measured again on any machine. */
const beforeC005: Animate = (beta, ctx, s) => {
  const ease = (t: number) => t * t * (3 - 2 * t)
  const i = Math.min(beta.steps.length - 1, Math.floor(s))
  const t = s - i
  const a = beta.steps[Math.max(0, i - 1)]
  const b = beta.steps[i]
  const bodyT = ease(Math.min(1, t / 0.6))
  const limbT = ease(Math.max(0, (t - 0.25) / 0.75))
  const lerp = (x: number, y: number) => x + (y - x) * bodyT
  const pose: Pose = {
    x: lerp(a.pose.x, b.pose.x),
    y: lerp(a.pose.y, b.pose.y),
    lean: lerp(a.pose.lean, b.pose.lean),
    stance: bodyT < 0.5 ? a.pose.stance : b.pose.stance,
  }
  const contacts: Contacts =
    !b.limb || limbT >= 0.85 ? b.contacts : limbT <= 0 ? a.contacts : { ...b.contacts, [b.limb]: a.contacts[b.limb] }

  const { dims } = ctx
  const close = shoulderGap(pose.stance) / 0.15
  const hipClose = hipGap(pose.stance) / 0.18
  const c = shoulderCenter(pose, ctx)
  const root: Record<Limb, Vec3> = {
    LH: { ...shoulderPos(pose, ctx, -1), z: 0.3 * close },
    RH: { ...shoulderPos(pose, ctx, 1), z: 0.3 * close },
    LF: { ...hipPos(pose, ctx, -1), z: 0.2 * hipClose },
    RF: { ...hipPos(pose, ctx, 1), z: 0.2 * hipClose },
  }
  const overstretched: Limb[] = []
  const from = (p: Vec3, x: number, y: number, z: number): Vec3 => ({ x: p.x + x, y: p.y + y, z: p.z + z })
  const solve = (limb: Limb) => {
    const r = root[limb]
    const k = side(limb)
    let target = contactTarget(ctx, contacts, limb)
    if (!target && isHand(limb)) target = from(r, k * 0.1, -0.3, 0.15)
    if (!target && !isHand(limb)) {
      const flagged = flagLimb(pose.stance) ?? b.statics.flag
      const angle = (ctx.angleDeg * Math.PI) / 180
      const hang = 0.55 * dims.leg
      target =
        flagged === limb || (!flagged && !contacts[limb === 'LF' ? 'RF' : 'LF'])
          ? { ...flagPoint(pose, ctx, limb), z: 0.06 }
          : { x: r.x, y: r.y - hang * Math.cos(angle), z: 0.22 + hang * Math.sin(angle) }
    }
    const dropKnee = pose.stance === (limb === 'LF' ? 'drop-knee-L' : 'drop-knee-R')
    const pole = isHand(limb)
      ? from(r, k * 0.6, -1, 0.6)
      : dropKnee
        ? from(r, k * 0.15, -1, 0.15)
        : contacts[limb]
          ? from(r, k * 0.9, 0.1, 0.8)
          : from(r, k * 0.85, -0.7, 0.25)
    const ik = twoBoneIk(r, target!, isHand(limb) ? dims.upperArm : dims.thigh, isHand(limb) ? dims.forearm : dims.shank, pole)
    if (ik.stretch > 1.005) overstretched.push(limb)
    if (limb === b.limb && t > 0) ik.end = from(ik.end, 0, 0, 0.12 * Math.sin(Math.PI * limbT))
    return ik
  }
  const [la, ra, ll, rl] = LIMBS.map((limb) => solve(limb))
  return {
    pelvis: { x: pose.x, y: pose.y, z: 0.22 * hipClose },
    chest: { x: c.x, y: c.y - 0.15 * dims.torso, z: 0.28 * close },
    neck: { x: c.x, y: c.y + 0.05 * dims.torso, z: 0.32 * close },
    head: { x: c.x + 0.15 * dims.neck * Math.sin(pose.lean), y: c.y + dims.neck, z: 0.38 * close },
    L_shoulder: root.LH,
    R_shoulder: root.RH,
    L_hip: root.LF,
    R_hip: root.RF,
    L_elbow: la.mid,
    R_elbow: ra.mid,
    L_knee: ll.mid,
    R_knee: rl.mid,
    L_hand: la.end,
    R_hand: ra.end,
    L_foot: ll.end,
    R_foot: rl.end,
    overstretched,
  }
}

/** The settled pose as drawn before C-005: a one-step beta at rest. */
const settledBeforeC005: DrawSettled = (contacts, pose, ctx, opts) => {
  const step = { contacts, pose, limb: null, statics: { flag: opts?.flag ?? null } }
  return beforeC005({ steps: [step] } as unknown as Beta, ctx, 0)
}

const median = (values: number[]) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)]

/** Time to draw every frame of every beta. The first pass on a new context also prepares the move timing. */
function drawTime(betas: Beta[], ctx: PlannerContext, animate: Animate): number {
  const t0 = performance.now()
  for (const b of betas) for (let k = FRAMES; k <= b.steps.length * FRAMES; k++) animate(b, ctx, k / FRAMES)
  return performance.now() - t0
}

const row = (when: string, m: Motion) =>
  `| ${when} | ${(m.jump * 100).toFixed(1)} cm (${m.jumpAt}) | ${m.overstretchedPct.toFixed(1)}% | ${(m.plantedError * 1000).toFixed(1)} mm | ${(m.bodyShift * 100).toFixed(1)} cm |`

describe.each(sampleRoutes)('motion on the $grade sample', (sample) => {
  const ctx = buildContext(sample.load(), DEFAULT_CLIMBER)
  let betas: Beta[] = []

  beforeAll(() => {
    const res = planBeta(sample.load(), DEFAULT_CLIMBER, { timeBudgetMs: 60000 })
    betas = res.ok ? res.betas : []
    const lines = betas.flatMap((b) => [
      row(`${sample.grade} ${b.label}, before`, measure(b, ctx, beforeC005)),
      row(`${sample.grade} ${b.label}, after`, measure(b, ctx, current)),
    ])
    console.log(
      [
        `${sample.grade}: ${betas.length} betas`,
        '| Beta | Max joint movement per frame | Overstretched frames | Planted error | Settled body shift |',
        '|---|---|---|---|---|',
        ...lines,
      ].join('\n'),
    )
  }, 90000)

  /**
   * C-005 reaches the planner only through its check of the drawn pose, so the
   * "before" run swaps that check for the frozen one. The search code is the
   * current one in both runs. Times are printed, not asserted.
   */
  it('plans the same moves with either renderer, and reports planning and animation time apart', () => {
    type When = 'before' | 'after'
    const planned: Record<When, number[]> = { before: [], after: [] }
    const plan = (when: When) => {
      planner.draw = when === 'before' ? settledBeforeC005 : null
      try {
        const res = planBeta(sample.load(), DEFAULT_CLIMBER, { timeBudgetMs: 60000 })
        planned[when].push(res.stats.ms)
        return res.ok ? res.betas.map((b) => ({ cost: b.cost, steps: b.steps.map(({ contacts, pose }) => ({ contacts, pose })) })) : null
      } finally {
        planner.draw = null
      }
    }
    for (let round = 0; round < 3; round++) {
      // Swap the order each round, so neither side always runs on a warmer engine.
      const order: When[] = round % 2 === 0 ? ['before', 'after'] : ['after', 'before']
      const [first, second] = order.map((when) => plan(when))
      expect(first).not.toBeNull()
      expect(second).toEqual(first)
    }

    const frames = betas.reduce((n, b) => n + (b.steps.length - 1) * FRAMES + 1, 0)
    const fresh = buildContext(sample.load(), DEFAULT_CLIMBER)
    const firstPass = drawTime(betas, fresh, current)
    const nextPass = drawTime(betas, fresh, current)
    const oldPass = drawTime(betas, fresh, beforeC005)
    console.log(
      [
        `${sample.grade}: time on this machine`,
        '| Cost | Before C-005 | After C-005 |',
        '|---|---|---|',
        `| Planning, median of 3 | ${median(planned.before)} ms | ${median(planned.after)} ms |`,
        `| Preparing all ${betas.length} animations, once | none | ${Math.max(0, firstPass - nextPass).toFixed(0)} ms |`,
        `| Drawing one frame, mean of ${frames} | ${(oldPass / frames).toFixed(3)} ms | ${(nextPass / frames).toFixed(3)} ms |`,
      ].join('\n'),
    )
  }, 120000)

  it('has a beta to animate', () => {
    expect(betas.length).toBeGreaterThan(0)
  })

  it('jumped before C-005', () => {
    for (const b of betas) expect(measure(b, ctx, beforeC005).jump, b.label).toBeGreaterThan(0.1)
  })

  it('moves no joint more than 10 cm per frame', () => {
    for (const b of betas) {
      const m = measure(b, ctx, current)
      expect(m.jump, `${b.label}: ${m.jumpAt}`).toBeLessThanOrEqual(0.1)
    }
  })

  it('overstretches a limb in fewer than 2% of frames', () => {
    for (const b of betas) expect(measure(b, ctx, current).overstretchedPct, b.label).toBeLessThan(2)
  })

  it('keeps planted limbs on their contacts', () => {
    for (const b of betas) expect(measure(b, ctx, current).plantedError, b.label).toBeLessThan(0.005)
  })

  it('ends on the last contacts, not the ones before them', () => {
    for (const b of betas) {
      const end = current(b, ctx, b.steps.length)
      const { contacts } = b.steps[b.steps.length - 1]
      for (const limb of LIMBS) {
        const target = contactTarget(ctx, contacts, limb)
        if (target) expect(dist(end[END[limb]], target), `${b.label} ${limb}`).toBeLessThan(0.005)
      }
    }
  })

  it('is continuous where one step ends and the next begins', () => {
    for (const b of betas) {
      for (let i = 2; i < b.steps.length; i++) {
        const end = current(b, ctx, i - 1e-6)
        const start = current(b, ctx, i)
        for (const joint of SKELETON_JOINTS) expect(dist(end[joint], start[joint]), `${b.label} step ${i} ${joint}`).toBeLessThan(0.001)
      }
    }
  })
})

describe('foot and stance changes', () => {
  const sample = sampleRoutes[0]
  const ctx = buildContext(sample.load(), DEFAULT_CLIMBER)
  const id = (key: string) => `${sample.id}:${key}`
  const on = (key: string): FootContact => ({ kind: 'hold', id: id(key) })

  const step = (index: number, limb: Limb | null, LF: FootContact, RF: FootContact, stance: StanceId = 'square', LH = 's1'): BetaStep => {
    const contacts: Contacts = { LH: id(LH), RH: id('s2'), LF, RF }
    const { pose, stretch, violations } = solvePose(contacts, ctx, stance)
    expect(violations).toEqual([])
    const statics = evaluateStatics(contacts, pose, ctx)
    return { index, kind: 'foot', limb, contacts, pose, statics, uMid: null, stretch, dynamic: false, title: '', detail: [], caveats: [] }
  }
  const betaOf = (steps: BetaStep[]): Beta => ({ id: 't', label: 't', steps, cost: 0, cruxStep: 0, maxEffort: 0, summary: '', verdict: '', caveats: [] })

  it.each<[string, Limb, string]>([
    ['on its own', 'LF', 's1'],
    ['during a hand move', 'LH', 's2'],
  ])('moves one foot at a time in a swap %s, and vacates the shared hold first', (_name, limb, LH) => {
    const beta = betaOf([step(0, null, on('f1'), on('f3')), step(1, limb, on('f3'), on('f2'), 'square', LH)])
    const oldLeft = contactTarget(ctx, beta.steps[0].contacts, 'LF')!
    const newRight = contactTarget(ctx, beta.steps[1].contacts, 'RF')!
    for (let f = 0; f < FRAMES; f++) {
      const sk = current(beta, ctx, 1 + f / FRAMES)
      const leftGone = dist(sk.L_foot, oldLeft) > 0.01
      const rightArrived = dist(sk.R_foot, newRight) < 0.01
      if (leftGone) expect(rightArrived, `frame ${f}`).toBe(true)
    }
    expect(measure(beta, ctx, current).jump).toBeLessThanOrEqual(0.1)
  })

  it('blends into and out of flagging, dangling and a turned hip', () => {
    const beta = betaOf([
      step(0, null, on('f1'), on('f2')),
      step(1, 'LF', null, on('f2'), 'flag-outside-L'),
      step(2, 'LF', on('f1'), on('f2'), 'hip-in-R'),
      step(3, 'LF', null, on('f2')),
      step(4, 'LF', on('f1'), on('f2')),
    ])
    const m = measure(beta, ctx, current)
    expect(m.jump, m.jumpAt).toBeLessThanOrEqual(0.1)
    expect(m.plantedError).toBeLessThan(0.005)
  })

  it('draws a flag chosen by the load estimate when the stance is not a flag', () => {
    const free = step(1, 'LF', null, on('f2'))
    const flagging: BetaStep = { ...free, statics: { ...free.statics, flag: 'LF' } }
    const beta = betaOf([step(0, null, on('f1'), on('f2')), flagging, step(2, 'LF', on('f1'), on('f2'))])
    const flagged = skeletonFromPose(free.contacts, free.pose, ctx, { flag: 'LF' }).L_foot
    const dangling = skeletonFromPose(free.contacts, free.pose, ctx).L_foot
    expect(dist(flagged, dangling)).toBeGreaterThan(0.05)
    // Settled at the end of the step, and again at the start of the next one.
    for (const s of [2 - 1e-6, 2]) expect(dist(current(beta, ctx, s).L_foot, flagged)).toBeLessThan(0.02)
    const m = measure(beta, ctx, current)
    expect(m.jump, m.jumpAt).toBeLessThanOrEqual(0.1)
  })

  it('spreads out the elbow swing when a shoulder passes a planted hold along the bend direction', () => {
    const contacts: Contacts = { LH: id('s1'), RH: null, LF: null, RF: null }
    const hand = contactTarget(ctx, contacts, 'LH')!
    // The left elbow points along (-0.6, -1, 0.6). Cross that line through the hand, missing it by half a millimeter.
    const k = (shoulderGap('square') - hand.z) / 0.6
    const shoulder = { x: hand.x - 0.6 * k, y: hand.y - k + 0.0005 }
    const at = (index: number, dx: number): BetaStep => {
      const pose: Pose = { x: shoulder.x + dx + ctx.dims.shoulderWidth / 2, y: shoulder.y - ctx.dims.torso, lean: 0, stance: 'square' }
      const statics = evaluateStatics(contacts, pose, ctx)
      return { index, kind: 'foot', limb: null, contacts, pose, statics, uMid: null, stretch: {}, dynamic: false, title: '', detail: [], caveats: [] }
    }
    const m = measure(betaOf([at(0, -0.25), at(1, 0.25)]), ctx, current)
    expect(m.jump, m.jumpAt).toBeLessThanOrEqual(0.1)
    expect(m.plantedError).toBeLessThan(0.005)
  })

  it.each<StanceId>(['square', 'hip-in-L', 'drop-knee-R'])('draws the planner’s wall gaps when %s', (stance) => {
    const contacts: Contacts = { LH: id('s1'), RH: id('s2'), LF: on('f1'), RF: on('f2') }
    const sk = skeletonFromPose(contacts, { x: 1.8, y: 1.1, lean: 0, stance }, ctx)
    expect([sk.L_shoulder.z, sk.R_shoulder.z]).toEqual([shoulderGap(stance), shoulderGap(stance)])
    expect([sk.L_hip.z, sk.R_hip.z]).toEqual([hipGap(stance), hipGap(stance)])
  })
})
