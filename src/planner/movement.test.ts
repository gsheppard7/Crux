import { afterAll, describe, expect, it } from 'vitest'
import { ClimberProfileSchema, DEFAULT_CLIMBER, dynamicGain, loadClimber, CLIMBER_STORAGE_KEY, type ClimberProfile } from '../climber/profile'
import type { Route } from '../model/schema'
import { sampleRoutes } from '../samples/sampleRoutes'
import { foothold, ladder, movementFixtures, wallRoute, type Spot } from '../test/movementFixtures'
import { C004_V4 } from './baseline.snapshot'
import { contactPoint, evaluateStatics, highStepLimit, isHand, limbReach, limbRoot, prepareRelease, solvePose, supportWithout } from './body'
import { buildContext } from './context'
import { describePrep } from './explain'
import { FATIGUE, footEffectiveness, handCapacity, tire, tiredEffort } from './grip'
import { contactsKey, planBeta, Planner } from './search'
import { LIMBS, type Beta, type Contacts, type HandFatigue, type Limb, type PlannerContext, type PlanResult } from './types'

const OPTS = { beamWidth: 8, perHandPair: 2, maxDepth: 4, maxBetas: 1, timeBudgetMs: 5000 }
const STRONG: ClimberProfile = { ...DEFAULT_CLIMBER, fingerStrength: 0.9 }
const START: Contacts = { LH: 's1', RH: 's2', LF: { kind: 'hold', id: 'f1' }, RF: { kind: 'hold', id: 'f2' } }

/** Both hands on the start jugs, both feet on. One reach away are the holds under test. */
const stance = (spots: Spot[], angle = 0, start: { left?: Partial<Spot>; right?: Partial<Spot> } = {}): Route =>
  wallRoute(
    [
      { id: 's1', x: 1.3, y: 1.6, ...start.left },
      { id: 's2', x: 1.7, y: 1.6, ...start.right },
      foothold('f1', 1.35, 0.6),
      foothold('f2', 1.65, 0.6),
      ...spots,
    ],
    { angle, start: ['s1', 's2'], finish: ['s2'] },
  )

/** What one move costs from the start, or Infinity if it cannot be done. Lower ranks first. */
function moveCost(route: Route, limb: Limb, target: string, opts: { profile?: ClimberProfile; movement?: boolean; fatigue?: HandFatigue } = {}): number {
  const ctx = buildContext(route, opts.profile ?? STRONG)
  const planner = new Planner(ctx, OPTS)
  planner.movement = opts.movement ?? true
  const { pose, stretch, violations } = solvePose(START, ctx)
  expect(violations).toEqual([])
  const statics = evaluateStatics(START, pose, ctx)
  const node = { key: contactsKey(START), contacts: START, pose, stretch, statics, g: 0, h: 0, depth: 0, parent: null, move: null, fatigue: opts.fatigue }
  const moved = planner.tryMove(node, limb, isHand(limb) ? target : { kind: 'hold', id: target }, new Map())
  return typeof moved === 'string' ? Infinity : moved.g
}

/** The cheaper of holds `a` and `b`, which are 3 cm apart, and the same with their places swapped. */
function chosen(limb: Limb, a: Partial<Spot>, b: Partial<Spot>, at: { x: number; y: number }, opts: Parameters<typeof moveCost>[3] & { angle?: number } = {}) {
  return [0.015, -0.015].map((dx) => {
    const route = stance([foothold('a', at.x - dx, at.y, a), foothold('b', at.x + dx, at.y, b)], opts.angle)
    const [ca, cb] = [moveCost(route, limb, 'a', opts), moveCost(route, limb, 'b', opts)]
    expect(Math.min(ca, cb)).toBeLessThan(Infinity)
    return ca < cb ? 'a' : 'b'
  })
}

const HAND_SPOT = { x: 1.6, y: 2.1 }
const hand = (more: Partial<Spot>): Partial<Spot> => ({ allowHand: true, r: 0.075, ...more })

describe('what changes the choice', () => {
  it('moves the hand that leaves the better hold on, whichever side that is', () => {
    const poor = { type: 'crimp' as const, difficulty: 4 }
    const up: Spot = { id: 'up', x: 1.5, y: 2.1 }
    for (const [first, second, start] of [
      ['RH', 'LH', { right: poor }],
      ['LH', 'RH', { left: poor }],
    ] as const) {
      const route = stance([up], 0, start)
      const best = moveCost(route, first, 'up')
      expect(best).toBeLessThan(Infinity)
      expect(best).toBeLessThan(moveCost(route, second, 'up'))
    }
  })

  it('charges for poor support before the release on its own, not only for the grip after it', () => {
    const up: Spot = { id: 'up', x: 1.5, y: 2.1 }
    // Little finger strength makes letting go with one hand hard.
    const route = stance([up], 20)
    const extra = (fingerStrength: number) => {
      const profile = { ...DEFAULT_CLIMBER, fingerStrength }
      return moveCost(route, 'RH', 'up', { profile }) - moveCost(route, 'RH', 'up', { profile, movement: false })
    }
    expect(extra(0.1)).toBeGreaterThan(extra(1))
  })

  it('takes the hold that faces the pull', () => {
    expect(chosen('RH', hand({ type: 'edge', facingDeg: 0 }), hand({ type: 'edge', facingDeg: 180 }), HAND_SPOT)).toEqual(['a', 'a'])
  })

  it('takes the hold the whole hand fits on, which the old ranking ignored', () => {
    const wide = hand({ type: 'edge' })
    const narrow = hand({ type: 'edge', r: 0.015 })
    expect(chosen('RH', wide, narrow, HAND_SPOT)).toEqual(['a', 'a'])
    const [w, n] = [wide, narrow].map((spec) => stance([foothold('a', HAND_SPOT.x, HAND_SPOT.y, spec)]))
    expect(moveCost(w, 'RH', 'a', { movement: false })).toBeCloseTo(moveCost(n, 'RH', 'a', { movement: false }), 9)
  })

  it('puts a foot on the hold that suits feet', () => {
    // A rounded hold stands worse than an edge. A hand would have the same view for other reasons.
    expect(chosen('RF', { type: 'edge' }, { type: 'sloper' }, { x: 1.7, y: 0.9 })).toEqual(['a', 'a'])
  })

  it('turns from rounded holds as the wall gets steeper', () => {
    const gap = (angle: number) => {
      const cost = (spec: Partial<Spot>) => moveCost(stance([foothold('a', HAND_SPOT.x, HAND_SPOT.y, hand(spec))], angle), 'RH', 'a')
      return cost({ type: 'sloper', difficulty: 1 }) - cost({ type: 'crimp', difficulty: 4 })
    }
    expect(gap(35)).toBeGreaterThan(gap(-12) + 0.1)
    expect(gap(35)).toBeGreaterThan(0)
  })

  it('wants the good hold more when the hands are tired', () => {
    const gap = (tired: number) => {
      const fatigue = { LH: tired, RH: tired }
      const cost = (spec: Partial<Spot>) => moveCost(stance([foothold('a', HAND_SPOT.x, HAND_SPOT.y, hand(spec))], 20), 'RH', 'a', { fatigue })
      return cost({ type: 'crimp', difficulty: 4 }) - cost({ type: 'jug' })
    }
    expect(gap(0)).toBeGreaterThan(0)
    expect(gap(1)).toBeGreaterThan(gap(0))
  })
})

describe('weight shift before a release', () => {
  const route = stance([])
  const ctx = buildContext(route, DEFAULT_CLIMBER)

  it.each<[Limb, 'left' | 'right']>([
    ['RF', 'left'],
    ['LF', 'right'],
  ])('moves the hips over the other foot before the %s lifts', (limb, way) => {
    const from = { x: limb === 'RF' ? 1.68 : 1.32, y: 1.2, lean: 0, stance: 'square' as const }
    const ready = prepareRelease(from, START, ctx, limb)
    expect(ready.feasible).toBe(true)
    expect(ready.support).toBeGreaterThan(supportWithout(START, from, ctx, limb))
    expect(Math.sign(ready.pose.x - from.x)).toBe(way === 'left' ? -1 : 1)
    expect(describePrep(from, ready, START, limb)).toContain(`move your hips ${way}`)
  })
})

describe('fatigue', () => {
  const run = (phases: number[]) => phases.reduce(tire, 0)

  it('builds with hard moves and drops on a good rest, within 0 and 1', () => {
    expect(run(Array(8).fill(0.8))).toBeGreaterThan(run(Array(3).fill(0.8)))
    expect(run([0.8, 0.8, 0.8, 0.1, 0.1, 0.8])).toBeLessThan(run([0.8, 0.8, 0.8, 0.8, 0.8, 0.8]))
    expect(run(Array(100).fill(1.2))).toBe(1)
    expect(run([0, 0])).toBe(0)
    expect(tire(0.5, FATIGUE.sustainable)).toBe(0.5)
    expect(tiredEffort(0.8, 1)).toBeGreaterThan(tiredEffort(0.8, 0))
  })

  const plan = (route: Route) => {
    const res = planBeta(route, DEFAULT_CLIMBER, { maxBetas: 1, timeBudgetMs: 15000 })
    if (!res.ok) throw new Error(`${res.reason} ${res.diagnostics.join('; ')}`)
    return res.betas[0]
  }
  const peak = (beta: Beta) => Math.max(...beta.steps.flatMap((s) => [s.fatigue!.LH, s.fatigue!.RH]))

  it('makes a long route harder, and a rest on good holds helps', () => {
    const edges = { type: 'edge' as const }
    const [short, long, rested] = [plan(ladder(2, 20, edges)), plan(ladder(9, 20, edges)), plan(ladder(9, 20, edges, [5, 6]))]
    expect(peak(long)).toBeGreaterThan(peak(short))
    // What tiredness alone adds to the effort of every step.
    const added = (beta: Beta) => beta.steps.reduce((sum, s) => sum + s.effort! - Math.max(s.statics.uMax, s.uMid ?? 0), 0)
    expect(added(long)).toBeGreaterThan(added(short))
    const end = (beta: Beta) => beta.steps.at(-1)!.fatigue!
    expect(end(rested).LH + end(rested).RH).toBeLessThan(end(long).LH + end(long).RH)
  }, 60000)
})

describe('climber profile inputs', () => {
  const ctxOf = (change: Partial<ClimberProfile>, angle = 25) => buildContext(stance([], angle), { ...DEFAULT_CLIMBER, ...change })
  const foot = (change: Partial<ClimberProfile>) => {
    const ctx = ctxOf(change)
    return footEffectiveness({ kind: 'hold', id: 'f1' }, ctx.byId, ctx.profile, ctx.angleDeg)
  }
  const grip = (change: Partial<ClimberProfile>, armStretch: number) => {
    const ctx = ctxOf(change)
    return handCapacity(ctx.byId.get('s1')!, ctx.profile, ctx.angleDeg, null, armStretch)
  }

  it.each<[keyof ClimberProfile, Partial<ClimberProfile>, Partial<ClimberProfile>, (change: Partial<ClimberProfile>) => number]>([
    ['heightM', { heightM: 1.6 }, { heightM: 1.9 }, (c) => ctxOf(c).footReach],
    ['wingspanM', { wingspanM: 1.7 }, { wingspanM: 1.9 }, (c) => ctxOf(c).handReach],
    ['maxGrade', { maxGrade: 1 }, { maxGrade: 7 }, foot],
    ['core', { core: 0.1 }, { core: 0.9 }, foot],
    ['fingerStrength', { fingerStrength: 0.2 }, { fingerStrength: 0.8 }, (c) => grip(c, 1)],
    ['pullStrength', { pullStrength: 0.2 }, { pullStrength: 0.8 }, (c) => grip(c, 0.4)],
    ['power', { power: 0.2 }, { power: 0.8 }, (c) => dynamicGain({ ...DEFAULT_CLIMBER, ...c })],
    ['flexibility', { flexibility: 0.2 }, { flexibility: 0.8 }, (c) => highStepLimit(ctxOf(c))],
    ['style', { style: 'static' }, { style: 'balanced' }, (c) => dynamicGain({ ...DEFAULT_CLIMBER, ...c })],
  ])('more %s gives more', (_input, less, more, measure) => {
    expect(measure(more)).toBeGreaterThan(measure(less))
  })

  it('plans the same with the weight and age of an older profile', () => {
    const old = { ...DEFAULT_CLIMBER, weightKg: 120, ageYears: 70 }
    localStorage.setItem(CLIMBER_STORAGE_KEY, JSON.stringify(old))
    expect(loadClimber()).toEqual(old)
    expect(ClimberProfileSchema.safeParse(DEFAULT_CLIMBER).success).toBe(true)
    const route = ladder(2, 0, {})
    const strip = (r: PlanResult) => (r.ok ? r.betas : r.reason)
    expect(strip(planBeta(route, old, { maxBetas: 1 }))).toEqual(strip(planBeta(route, DEFAULT_CLIMBER, { maxBetas: 1 })))
  })
})

/** Limbs past their reach in this pose, on these contacts. */
function overreach(ctx: PlannerContext, { contacts, pose }: Pick<Beta['steps'][number], 'contacts' | 'pose'>): number {
  return LIMBS.filter((limb) => {
    const p = contactPoint(contacts, limb, ctx)
    if (!p) return false
    const root = limbRoot(pose, ctx, limb)
    return Math.hypot(p.x - root.x, p.y - root.y) > limbReach(ctx, limb, pose) * 1.005 + 1e-9
  }).length
}

interface Row {
  ok: boolean
  cost: number
  /** Without tiredness, which the old planner did not know. */
  effort: number
  moves: string[]
  /** Lowest support over the beta, in the pose each limb is released from. */
  support: number
  violations: number
  expanded: number
  ms: number
}

/**
 * The old planner let go from the settled pose. The new one shifts first. A
 * catch at a stretch is a dynamic move, so its reach is not a violation.
 */
function measureRun(route: Route, profile: ClimberProfile, movement: boolean): Row {
  const ctx = buildContext(route, profile)
  const res = planBeta(route, profile, { maxBetas: 1, timeBudgetMs: 30000, movement })
  const steps = (res.ok ? res.betas[0] : res.partial)?.steps ?? []
  let support = 1
  let violations = 0
  steps.forEach((step, i) => {
    if (!step.dynamic) violations += overreach(ctx, step)
    if (i === 0 || !step.limb) return
    const before = steps[i - 1]
    if (movement && step.prep) violations += overreach(ctx, { contacts: before.contacts, pose: step.prep.pose })
    support = Math.min(support, supportWithout(before.contacts, movement && step.prep ? step.prep.pose : before.pose, ctx, step.limb))
  })
  const holdOf = (limb: Limb, step: (typeof steps)[number]) => {
    const c = step.contacts[limb]
    const id = typeof c === 'string' ? c : c?.kind === 'hold' ? c.id : c ? 'wall' : 'off'
    return `${limb} ${id.split(':').pop()}`
  }
  return {
    ok: res.ok,
    cost: res.ok ? res.betas[0].cost : NaN,
    effort: Math.max(0, ...steps.map((s) => Math.max(s.statics.uMax, s.uMid ?? 0))),
    moves: steps.flatMap((s) => (s.limb ? [holdOf(s.limb, s)] : [])),
    support,
    violations,
    expanded: res.stats.expanded,
    ms: res.stats.ms,
  }
}

describe('before and after the movement model', () => {
  const rows: { name: string; before: Row; after: Row }[] = []

  it.each(movementFixtures)('$name: loses no climb and stays in reach', ({ name, route, profile }) => {
    const before = measureRun(route(), profile, false)
    const after = measureRun(route(), profile, true)
    rows.push({ name, before, after })
    if (before.ok) expect(after.ok).toBe(true)
    expect(after.violations).toBe(0)
  }, 90000)

  it('gives the same plan twice', () => {
    const run = () => {
      const res = planBeta(sampleRoutes[1].load(), DEFAULT_CLIMBER, { timeBudgetMs: 60000 })
      return res.ok ? res.betas : res.reason
    }
    expect(run()).toEqual(run())
  }, 90000)

  afterAll(() => {
    if (rows.length === 0) return
    const line = (name: string, when: string, r: Row) =>
      `| ${name} | ${when} | ${r.ok ? 'yes' : 'no'} | ${r.ok ? r.cost.toFixed(1) : '-'} | ${r.effort.toFixed(2)} | ${r.support.toFixed(2)} | ${r.violations} | ${r.expanded} | ${r.ms} |`
    const total = (key: 'before' | 'after') => {
      const all = rows.map((r) => r[key])
      const sum = (f: (r: Row) => number) => all.reduce((n, r) => n + f(r), 0)
      return `${key}: solved ${sum((r) => Number(r.ok))} of ${all.length}, reach violations ${sum((r) => r.violations)}, expanded ${sum((r) => r.expanded)}, ${sum((r) => r.ms)} ms`
    }
    const v4 = rows.find((r) => r.name === 'V4 sample')?.before
    console.log(
      [
        'Planner before and after the movement model. "Before" is the current code with `movement: false`. Costs use different scales, so do not compare them.',
        '| Fixture | Planner | Solved | Cost | Effort, fresh | Lowest support at release | Reach violations | Expanded | ms |',
        '|---|---|---|---|---|---|---|---|---|',
        ...rows.flatMap((r) => [line(r.name, 'before', r.before), line(r.name, 'after', r.after)]),
        total('before'),
        total('after'),
        ...(v4 ? [`V4 before, rerun: cost ${v4.cost.toFixed(1)}, effort ${v4.effort.toFixed(2)}, ${v4.moves.length} moves. Recorded in C-004: ${C004_V4.cost}, ${C004_V4.effort}, ${C004_V4.moves}.`] : []),
        'Sequences:',
        ...rows.flatMap((r) => {
          const [a, b] = [r.before.moves.join(', '), r.after.moves.join(', ')]
          return a === b ? [`${r.name}: same. ${a}`] : [`${r.name}, before: ${a}`, `${r.name}, after: ${b}`]
        }),
      ].join('\n'),
    )
  })
})
