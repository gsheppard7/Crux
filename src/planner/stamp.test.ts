import { describe, expect, it } from 'vitest'
import { DEFAULT_CLIMBER, type ClimberProfile } from '../climber/profile'
import { createHold, moveHold, setMeta, setWall, toggleFinish, updateHold } from '../model/route'
import type { Route } from '../model/schema'
import { parseRouteJson, serializeRoute } from '../model/serialize'
import { emptySession } from '../model/session'
import { sampleRoutes } from '../samples/sampleRoutes'
import { buildContext } from './context'
import { describeMove } from './explain'
import { copyAsNewClimb, planStamp } from './stamp'
import type { Statics } from './types'

const route = sampleRoutes[0].load()
const id = route.holds[2].id
const base = planStamp(route, DEFAULT_CLIMBER)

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
