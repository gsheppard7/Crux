import { describe, expect, it } from 'vitest'
import { DEFAULT_CLIMBER, type ClimberProfile } from '../climber/profile'
import { createHold, moveHold, setMeta, setWall, toggleFinish, updateHold } from '../model/route'
import type { Route, Studio, VideoRef } from '../model/schema'
import { parseRouteJson, serializeRoute } from '../model/serialize'
import { emptySession } from '../model/session'
import { sampleRoutes } from '../samples/sampleRoutes'
import { buildContext } from './context'
import { describeMove } from './explain'
import { copyAsNewClimb, duplicateRoute, planStamp } from './stamp'
import type { Statics } from './types'

const route = sampleRoutes[0].load()
const id = route.holds[2].id
const base = planStamp(route, DEFAULT_CLIMBER)
const video: VideoRef = { id: 'v1', name: 'send.mov', type: 'video/quicktime', size: 10, durationS: 3, width: 1080, height: 1920 }
const studio: Studio = { step: 'post', sizeSet: true, figure: null, postId: 'post_1' }

describe('planStamp', () => {
  it.each<[string, (r: Route) => Route]>([
    ['moving a hold', (r) => moveHold(r, id, { u: 0.1, v: 0.5 })],
    ['retyping a hold', (r) => updateHold(r, id, { type: 'crimp' })],
    ['resizing a hold', (r) => updateHold(r, id, { radius: 0.05 })],
    ['turning a hold', (r) => updateHold(r, id, { facingDeg: 200 })],
    ['changing the finish', (r) => toggleFinish(r, id)],
    ['changing the wall angle', (r) => setWall(r, { angleDeg: 30 })],
    ['changing the scale', (r) => setWall(r, { metersPerPixel: 0.01 })],
    ['changing the foot rule', (r) => setMeta(r, { footRule: 'route-only' })],
  ])('changes after %s', (_name, edit) => {
    expect(planStamp(edit(route), DEFAULT_CLIMBER)).not.toBe(base)
  })

  it.each<[string, Partial<ClimberProfile>]>([
    ['finger strength', { fingerStrength: 0.1 }],
    ['wingspan', { wingspanM: 1.6 }],
    ['style', { style: 'static' }],
  ])('changes with the climber’s %s', (_name, patch) => {
    expect(planStamp(route, { ...DEFAULT_CLIMBER, ...patch })).not.toBe(base)
  })

  it('ignores notes and names, and survives saving and loading', () => {
    expect(planStamp(setMeta(route, { name: 'New name', notes: 'Hi' }), { ...DEFAULT_CLIMBER, name: 'Sam' })).toBe(base)
    const loaded = parseRouteJson(serializeRoute(route))
    expect(loaded.ok && planStamp(loaded.route, DEFAULT_CLIMBER)).toBe(base)
  })

  it('ignores the video, studio progress and dismissed spots', () => {
    const later: Route = { ...route, video, studio, dismissed: [{ u: 0.5, v: 0.5, radius: 0.02 }] }
    expect(planStamp(later, DEFAULT_CLIMBER)).toBe(base)
  })
})

describe('climbs from before the movement model', () => {
  const oldClimber = { ...DEFAULT_CLIMBER, weightKg: 72.5, ageYears: 20 }

  it('loads a session with weight, age and a v2 plan, and shows the plan as outdated', () => {
    const plan = { ok: true, betas: [{ id: 'beta-straight', steps: [] }], warnings: [] }
    const session = { ...emptySession(oldClimber), plan, stamp: 'v2:abc123' }
    const loaded = parseRouteJson(serializeRoute({ ...route, session }))
    if (!loaded.ok) throw new Error('the old climb did not load')
    expect(loaded.route.session).toMatchObject({ climber: { weightKg: 72.5, ageYears: 20 }, plan, stamp: 'v2:abc123' })
    expect(loaded.route.session!.stamp).not.toBe(planStamp(loaded.route, loaded.route.session!.climber))
  })

  it('ignores weight and age, which cannot change a plan', () => {
    expect(base).toMatch(/^v3:/)
    expect(planStamp(route, oldClimber)).toBe(base)
  })
})

describe('copyAsNewClimb', () => {
  it.each([
    ['keeps a current plan current', base, true],
    ['keeps an outdated plan outdated', 'v2:old', false],
  ])('%s under a new ID', (_name, stamp, current) => {
    const session = { ...emptySession(DEFAULT_CLIMBER), plan: { ok: true, betas: [], warnings: [] }, stamp }
    const copy = copyAsNewClimb({ ...route, session })
    expect(copy.id).not.toBe(route.id)
    expect(copy.session?.stamp === planStamp(copy, DEFAULT_CLIMBER)).toBe(current)
    expect({ ...copy, id: route.id, session: null }).toEqual(route)
  })

  it('keeps the video and studio progress, but not the post, which was made from the first climb', () => {
    const copy = copyAsNewClimb({ ...route, video, studio })
    expect(copy).toMatchObject({ video, studio: { ...studio, postId: null } })
  })
})

describe('duplicateRoute', () => {
  it('copies the holds, colors and current beta under a new ID and name, without the video or post', () => {
    const session = { ...emptySession(DEFAULT_CLIMBER, '#38bdf8'), plan: { ok: true, betas: [], warnings: [] }, stamp: base }
    const copy = duplicateRoute({ ...route, session, video, studio }, '2026-12-01T00:00:00.000Z')
    expect(copy.id).not.toBe(route.id)
    expect(copy).toMatchObject({ name: `${route.name} copy`, image: route.image, holds: route.holds, createdAt: '2026-12-01T00:00:00.000Z' })
    expect(copy.session).toMatchObject({ avatarColor: '#38bdf8', plan: session.plan, stamp: planStamp(copy, DEFAULT_CLIMBER) })
    expect(copy).not.toHaveProperty('video')
    expect(copy.studio).toEqual({ ...studio, postId: null })
  })

  it('keeps a long name within the limit', () => {
    const copy = duplicateRoute({ ...route, name: 'x'.repeat(120) })
    expect(parseRouteJson(serializeRoute(copy)).ok).toBe(true)
  })
})

describe('move titles', () => {
  it('name the hold when a hand takes the side of a volume', () => {
    const volume = createHold({ id: 'vol', u: 0.5, v: 0.5, radius: 0.08, type: 'volume', facingDeg: 90, label: '9' })
    const ctx = buildContext({ ...route, holds: [...route.holds, volume] }, DEFAULT_CLIMBER)
    const statics: Statics = { uMax: 0.3, hands: [], handShare: 0.3, barnDoor: 0, flag: null, feet: [], opposed: true }
    const common = { statics, uMid: null, stretch: {}, dynamic: false, ctx }
    const contacts = { LH: 'vol', RH: 'vol@side', LF: null, RF: null }
    expect(describeMove({ ...common, kind: 'reach', limb: 'RH', contacts }).title).toBe('Right hand → #9 volume')
    expect(describeMove({ ...common, kind: 'start', limb: null, contacts }).title).toBe('Start matched on #9 volume')
  })
})
