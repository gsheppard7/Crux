import { beforeAll, describe, expect, it } from 'vitest'
import { contactTarget, skeletonAt, skeletonToNormalized } from '../avatar/skeleton'
import { moveDurations } from '../avatar/timing'
import type { FigureJoint } from '../components/AvatarFigure'
import { DEFAULT_CLIMBER } from '../climber/profile'
import { createHold } from '../model/route'
import type { Route } from '../model/schema'
import { evaluateStatics, solvePose } from '../planner/body'
import { buildContext } from '../planner/context'
import { planBeta } from '../planner/search'
import { LIMBS, type Beta, type BetaStep, type Contacts, type Limb, type PlannerContext } from '../planner/types'
import { sampleRoutes } from '../samples/sampleRoutes'
import { planOf, shortClimb, withPlan } from '../test/climb'
import { movementFixtures } from '../test/movementFixtures'
import { postSchema, shareSchema, snapshot, type Profile } from './posts'
import { captureReplay, REPLAY_JOINTS, REPLAY_LIMITS, replayAt, replayBytes, replaySchema, type Replay } from './replay'

const ada: Profile = { id: 'user_ada', name: 'Ada', bio: '' }
const END: Record<Limb, FigureJoint> = { LH: 'L_hand', RH: 'R_hand', LF: 'L_foot', RF: 'R_foot' }
/** How far a drawn hand or foot may be from its contact. */
const CONTACT_TOLERANCE_M = 0.006

let route: Route
let ctx: PlannerContext
let beta: Beta
let replay: Replay

beforeAll(() => {
  route = shortClimb()
  ctx = buildContext(route, DEFAULT_CLIMBER)
  const plan = planBeta(route, DEFAULT_CLIMBER)
  if (!plan.ok) throw new Error(plan.reason)
  beta = plan.betas[0]
  replay = captureReplay(beta, ctx, '#38bdf8')!
})

/** Meters along the wall between a drawn hand or foot at `time` and where it touches. */
function contactError(of: Replay, time: number, contacts: Contacts, limb: Limb, on: PlannerContext): number | null {
  const target = contactTarget(on, contacts, limb)
  if (!target) return null
  const drawn = on.frame.toWall(replayAt(of, time).joints[END[limb]])
  return Math.hypot(drawn.x - target.x, drawn.y - target.y)
}

/** The recording shows the studio's figure at sampled times, to 0.4% of the photo's longer side, and at the studio's pace. */
function expectFaithful(b: Beta, on: PlannerContext) {
  const recorded = captureReplay(b, on, '#38bdf8')!
  expect(recorded, b.label).not.toBeNull()
  expect(recorded.steps.map((s) => s.duration)).toEqual(moveDurations(b, on))
  const { widthM } = on.frame
  const photoHeightM = on.frame.image.height * on.frame.metersPerPixel
  let worst = 0
  let worstPlanted = 0
  for (let i = 1; i < b.steps.length; i++) {
    for (let k = 1; k <= 150; k++) {
      // The end still belongs to this step in a replay, but to the next one in the studio.
      const time = i + k / 150
      const { skeleton } = skeletonAt(b, on, k === 150 ? time - 1e-9 : time)
      const real = skeletonToNormalized(skeleton, on)
      const { joints } = replayAt(recorded, time)
      for (const joint of REPLAY_JOINTS) {
        worst = Math.max(worst, Math.hypot((joints[joint].u - real[joint].u) * widthM, (joints[joint].v - real[joint].v) * photoHeightM))
      }
      // A catch planned past the reach does not get to its contact in the studio either.
      if (skeleton.overstretched.length > 0) continue
      for (const limb of LIMBS) {
        if (k < 150 && JSON.stringify(b.steps[i].contacts[limb]) !== JSON.stringify(b.steps[i - 1].contacts[limb])) continue
        worstPlanted = Math.max(worstPlanted, contactError(recorded, time, b.steps[i].contacts, limb, on) ?? 0)
      }
    }
  }
  expect(worst / Math.max(widthM, photoHeightM), b.label).toBeLessThan(0.004)
  expect(worstPlanted, b.label).toBeLessThan(CONTACT_TOLERANCE_M)
}

const TERRAIN = ['slab', 'steep', 'traverse', 'high step', 'long reach', 'volume']
it.each(movementFixtures.filter((f) => TERRAIN.includes(f.name)))('records the $name fixture as the studio shows it', ({ route: load, profile }) => {
  const plan = planBeta(load(), profile, { maxBetas: 1, timeBudgetMs: 30_000 })
  // Whether a fixture is solved is up to the planner, and `npm run measure:motion` prints it.
  if (plan.ok) expectFaithful(plan.betas[0], buildContext(load(), profile))
}, 90_000)

describe.each(sampleRoutes)('recording the $grade sample', (sample) => {
  const on = buildContext(sample.load(), DEFAULT_CLIMBER)
  let betas: Beta[] = []
  beforeAll(() => {
    const plan = planBeta(sample.load(), DEFAULT_CLIMBER, { timeBudgetMs: 60_000 })
    betas = plan.ok ? plan.betas : []
  }, 90_000)

  it('stays close to the real movement at every moment', () => {
    expect(betas.length).toBeGreaterThan(0)
    for (const b of betas) expectFaithful(b, on)
  })

  it('fits the limits, also when the beta is as long as the planner allows', () => {
    const b = betas[0]
    // Up and down again until there are 49 steps, the planner's greatest depth and the start.
    const lap = [...b.steps, ...b.steps.slice(1, -1).reverse()]
    const steps = Array.from({ length: 49 }, (_, i) => ({ ...lap[i % lap.length], index: i }))
    const long = captureReplay({ ...b, steps }, on, '#38bdf8')!
    expect(long.steps).toHaveLength(49)
    const sizes = [...betas.map((x) => [x.label, captureReplay(x, on, '#38bdf8')!] as const), ['49 steps', long] as const]
    console.log(
      [
        `${sample.grade}: replay size`,
        '| Beta | Steps | Frames | Bytes |',
        '|---|---|---|---|',
        ...sizes.map(([label, r]) => `| ${label} | ${r.steps.length} | ${r.steps.reduce((n, s) => n + s.t.length, 0)} | ${replayBytes(r)} |`),
      ].join('\n'),
    )
    for (const [label, r] of sizes) expect(replayBytes(r), label).toBeLessThanOrEqual(REPLAY_LIMITS.bytes)
  })
})

describe('playing', () => {
  it('still reads and plays a replay from before moves had their own time', () => {
    const old = { ...replay, steps: replay.steps.map(({ duration: _duration, ...s }) => s) }
    const parsed = replaySchema.parse(JSON.parse(JSON.stringify(old)))
    expect(parsed).toEqual(old)
    expect(replayAt(parsed, 1.5).joints).toEqual(replayAt(replay, 1.5).joints)
  })

  it('shows a step settled at the end of its time, with its own note, limb and hold', () => {
    beta.steps.forEach((step, i) => {
      const moment = replayAt(replay, i + 1)
      expect(moment.index).toBe(i)
      expect(moment.step.note).toBe(step.title)
      expect(moment.step.limb).toBe(step.limb)
      for (const limb of LIMBS) {
        const off = contactError(replay, i + 1, step.contacts, limb, ctx)
        if (off !== null) expect(off, `step ${i} ${limb}`).toBeLessThan(CONTACT_TOLERANCE_M)
      }
    })
  })

  it('moves on without a jump from one step to the next, and stays inside its ends', () => {
    for (let i = 1; i < beta.steps.length; i++) {
      const before = replayAt(replay, i)
      const after = replayAt(replay, i + 1e-9)
      expect(after.index).toBe(i)
      for (const joint of REPLAY_JOINTS) {
        const off = Math.hypot(after.joints[joint].u - before.joints[joint].u, after.joints[joint].v - before.joints[joint].v)
        expect(off, `step ${i} ${joint}`).toBeLessThan(0.001)
      }
    }
    expect(replayAt(replay, -5)).toEqual(replayAt(replay, 0))
    expect(replayAt(replay, 999)).toEqual(replayAt(replay, beta.steps.length))
  })
})

describe('a hand on a named spot of a hold', () => {
  it('is stored with the ID of the hold, and drawn on the spot', () => {
    const volume = createHold({ id: 'vol', label: 'V', u: 0.5, v: 1 - 2.1 / 4.5, radius: 0.04, type: 'volume', facingDeg: 90 })
    const wall: Route = { ...route, holds: [...route.holds, volume] }
    const on = buildContext(wall, DEFAULT_CLIMBER)
    const step = (index: number, limb: Limb | null, LH: string): BetaStep => {
      const contacts: Contacts = { LH, RH: 's', LF: { kind: 'hold', id: 'f1' }, RF: { kind: 'hold', id: 'f2' } }
      const { pose, stretch } = solvePose(contacts, on, 'square')
      const statics = evaluateStatics(contacts, pose, on)
      return { index, kind: 'reach', limb, contacts, pose, statics, uMid: null, stretch, dynamic: false, title: `Move ${index}`, detail: [], caveats: [] }
    }
    const steps = [step(0, null, 's'), step(1, 'LH', 'vol@side')]
    const made: Beta = { id: 't', label: 't', steps, cost: 0, cruxStep: 0, maxEffort: 0, summary: '', verdict: '', caveats: [] }
    const post = snapshot(withPlan(wall, planOf(made)), ada)
    expect(post.moves[1].target).toBe('vol')
    expect(replayAt(post.replay!, 2).hold).toBe('vol')
    expect(contactError(post.replay!, 2, steps[1].contacts, 'LH', on)).toBeLessThan(CONTACT_TOLERANCE_M)
    const center = on.byId.get('vol')!
    expect(on.frame.toWall(replayAt(post.replay!, 2).joints.L_hand).x - center.x).toBeGreaterThan(0.05)
  })
})

describe('what a post records', () => {
  it('has the selected beta, and nothing about the body of the climber', () => {
    const other: Beta = { ...beta, id: 'other', steps: beta.steps.map((s) => ({ ...s, title: `Other ${s.title}` })) }
    const plan = planOf(beta, other)
    const post = snapshot(withPlan(route, plan, 1), ada)
    expect(post.replay!.steps.map((s) => s.note)).toEqual(other.steps.map((s) => s.title))
    // The studio shows the last beta when the index is too high, so a post has that one too.
    expect(snapshot(withPlan(route, plan, 9), ada).replay).toEqual(post.replay)

    const text = JSON.stringify(post)
    const { name: _name, version: _version, ...body } = DEFAULT_CLIMBER
    const privateKeys = [...Object.keys(body), 'climber', 'profile', 'dims', 'pose', 'statics', 'load', 'capacity', 'metersPerPixel']
    for (const key of privateKeys) expect(text).not.toContain(`"${key}"`)
    expect(Object.keys(post.replay!).sort()).toEqual(['avatarColor', 'image', 'steps', 'version'])
  })

  it('has no replay when the plan is outdated, failed or damaged', () => {
    const planned = withPlan(route, planOf(beta))
    expect(snapshot(planned, ada).replay).toBeDefined()
    expect(snapshot({ ...planned, wall: { ...planned.wall, angleDeg: 20 } }, ada)).toMatchObject({ moves: [] })
    expect(snapshot({ ...planned, wall: { ...planned.wall, angleDeg: 20 } }, ada).replay).toBeUndefined()
    const failed = withPlan(route, { ok: false, reason: 'No way up', diagnostics: [], warnings: [], partial: beta, stats: { expanded: 0, ms: 0 } })
    expect(snapshot(failed, ada).replay).toBeUndefined()
    const damaged = { ...beta, steps: beta.steps.map((s) => ({ ...s, pose: undefined })) } as unknown as Beta
    const post = snapshot(withPlan(route, planOf(damaged)), ada)
    expect(post.replay).toBeUndefined()
    expect(post.moves).toHaveLength(beta.steps.length)
  })

  it('includes a foothold outside the route that the beta uses', () => {
    const open: Route = { ...route, footRule: 'open', holds: route.holds.map((h) => (h.id.startsWith('f') && h.id !== 'fin' ? { ...h, inRoute: false } : h)) }
    const post = snapshot(withPlan(open, planOf(beta)), ada)
    const shown = new Set(post.holds.map((h) => h.id))
    for (const step of post.replay!.steps) for (const limb of LIMBS) if (step.limbs[limb].hold) expect(shown).toContain(step.limbs[limb].hold)
  })
})

describe('checking a replay', () => {
  const edit = (change: (r: Replay) => void) => {
    const copy = structuredClone(replay)
    change(copy)
    return copy as unknown
  }
  const last = (r: Replay) => r.steps[r.steps.length - 1]

  it.each<[string, () => unknown]>([
    ['is text', () => 'replay'],
    ['has a newer version', () => ({ ...replay, version: 2 })],
    ['has no steps', () => ({ ...replay, steps: [] })],
    ['has too many steps', () => ({ ...replay, steps: Array(REPLAY_LIMITS.steps + 1).fill(replay.steps[0]) })],
    ['has too many frames', () => edit((r) => (r.steps = tooManyFrames()))],
    ['has too many bytes', () => edit((r) => (r.steps = tooManyBytes()))],
    ['has no joints', () => edit((r) => Reflect.deleteProperty(last(r), 'uv'))],
    ['has a joint missing', () => edit((r) => last(r).uv.pop())],
    ['has a joint that is not a number', () => edit((r) => (last(r).uv[3] = Number.NaN))],
    ['has a joint far away', () => edit((r) => (last(r).uv[3] = 1e9))],
    ['has frames out of order', () => edit((r) => last(r).t.reverse())],
    ['names a limb that does not move', () => edit((r) => (last(r).limb = null))],
    ['has a color that is not one', () => ({ ...replay, avatarColor: 'url(x)' })],
  ])('drops one that %s, and keeps the post', (_name, bad) => {
    expect(replaySchema.safeParse(bad()).success).toBe(false)
    const post = snapshot(withPlan(route, planOf(beta)), ada)
    const { replay: _replay, ...rest } = post
    expect(postSchema.parse({ ...post, replay: bad() })).toEqual(rest)
  })

  const frames = (n: number) => ({
    ...replay.steps[0],
    t: Array.from({ length: n }, (_, i) => (i === n - 1 ? 1024 : i)),
    uv: Array(n * REPLAY_JOINTS.length * 2).fill(1) as number[],
  })
  const tooManyFrames = () => Array.from({ length: 11 }, () => frames(REPLAY_LIMITS.framesPerStep))
  const tooManyBytes = () => Array.from({ length: 10 }, () => ({ ...frames(REPLAY_LIMITS.framesPerStep), uv: Array(REPLAY_LIMITS.framesPerStep * REPLAY_JOINTS.length * 2).fill(-10000) as number[] }))

  it('goes with a post file and comes back the same', () => {
    const post = snapshot(withPlan(route, planOf(beta)), ada)
    const file = JSON.stringify(shareSchema.parse({ format: 'crux-post-1', post }))
    expect(shareSchema.parse(JSON.parse(file)).post.replay).toEqual(post.replay)
  })
})
