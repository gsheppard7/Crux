import { DEFAULT_CLIMBER, type ClimberProfile } from '../climber/profile'
import { addHold, createEmptyRoute, createHold, setWall, toggleFinish, toggleStart } from '../model/route'
import type { Hold, Route } from '../model/schema'
import { sampleRoutes } from '../samples/sampleRoutes'

/** Drawn terrain for comparing planner changes. None of it is measured from a real wall. */

const MPP = 0.003
const WIDTH_M = 3

/** A hold in wall-local meters. `r` is its radius in meters. */
export type Spot = Partial<Omit<Hold, 'id' | 'u' | 'v' | 'radius'>> & { id: string; x: number; y: number; r?: number }

/** A route on a wall 3 m wide, tall enough for its highest hold. */
export function wallRoute(spots: Spot[], opts: { angle: number; start: string[]; finish: string[] }): Route {
  const heightM = Math.max(4.5, ...spots.map((s) => s.y + 0.5))
  const image = { name: 't', width: WIDTH_M / MPP, height: Math.round(heightM / MPP), dataUrl: null }
  let route = createEmptyRoute({ image, id: 'movement', now: 'x' })
  route = setWall(route, { metersPerPixel: MPP, scaleSource: 'wall-width', angleDeg: opts.angle, floorV: 1 })
  for (const { x, y, r = 0.075, ...hold } of spots) {
    route = addHold(route, createHold({ type: 'jug', facingDeg: 0, ...hold, u: x / WIDTH_M, v: 1 - y / (image.height * MPP), radius: r / WIDTH_M }))
  }
  for (const id of opts.start) route = toggleStart(route, id)
  for (const id of opts.finish) route = toggleFinish(route, id)
  return route
}

export const foothold = (id: string, x: number, y: number, more: Partial<Spot> = {}): Spot => ({ id, x, y, r: 0.045, type: 'edge', allowHand: false, ...more })

/**
 * Rungs 45 cm apart, left and right in turn, with a foothold beside each.
 * `rests` are rung numbers that are big jugs instead.
 */
export function ladder(rungs: number, angle: number, hold: Partial<Spot>, rests: number[] = []): Route {
  const spots: Spot[] = [
    { id: 's1', x: 1.3, y: 1.6, ...hold },
    { id: 's2', x: 1.7, y: 1.6, ...hold },
    foothold('f0', 1.4, 0.4),
    foothold('f1', 1.65, 0.65),
  ]
  for (let i = 1; i <= rungs; i++) {
    const left = i % 2 === 1
    const y = 1.6 + 0.45 * i
    spots.push({ id: `r${i}`, x: left ? 1.35 : 1.68, y, ...(rests.includes(i) ? { type: 'jug', difficulty: 1 } : hold) })
    spots.push(foothold(`g${i}`, left ? 1.38 : 1.66, y - 0.95))
  }
  spots.push({ id: 'fin', x: 1.5, y: 1.6 + 0.45 * (rungs + 1), r: 0.12, difficulty: 1 })
  return wallRoute(spots, { angle, start: ['s1', 's2'], finish: ['fin'] })
}

const highStep = () =>
  wallRoute(
    [
      { id: 's1', x: 1.35, y: 1.7 },
      { id: 's2', x: 1.65, y: 1.7 },
      { id: 'up', x: 1.5, y: 2.6, type: 'edge' },
      { id: 'fin', x: 1.5, y: 3.3, r: 0.12 },
      foothold('f1', 1.4, 0.5),
      foothold('f2', 1.62, 0.55),
      foothold('high', 1.72, 1.25),
      foothold('next', 1.35, 1.6),
    ],
    { angle: 0, start: ['s1', 's2'], finish: ['fin'] },
  )

const traverse = () =>
  wallRoute(
    [
      { id: 's1', x: 0.5, y: 1.7 },
      { id: 's2', x: 0.8, y: 1.7 },
      { id: 'a', x: 1.2, y: 1.75, type: 'edge' },
      { id: 'b', x: 1.55, y: 1.7, type: 'edge' },
      { id: 'c', x: 1.95, y: 1.8, type: 'edge' },
      { id: 'fin', x: 2.35, y: 1.85, r: 0.12 },
      ...[0.5, 0.85, 1.2, 1.55, 1.9, 2.25, 2.55].map((x, i) => foothold(`f${i}`, x, 0.7 + 0.04 * (i % 2))),
    ],
    { angle: 5, start: ['s1', 's2'], finish: ['fin'] },
  )

const longReach = () =>
  wallRoute(
    [
      { id: 's1', x: 1.35, y: 1.6 },
      { id: 's2', x: 1.65, y: 1.6 },
      { id: 'far', x: 1.55, y: 2.65 },
      { id: 'fin', x: 1.5, y: 3.45, r: 0.12 },
      foothold('f1', 1.35, 0.6),
      foothold('f2', 1.65, 0.75),
      foothold('f3', 1.4, 1.25),
      foothold('f4', 1.65, 1.6),
    ],
    { angle: 5, start: ['s1', 's2'], finish: ['fin'] },
  )

const volume = () =>
  wallRoute(
    [
      { id: 's1', x: 1.3, y: 1.5 },
      { id: 's2', x: 1.7, y: 1.5 },
      { id: 'vol', x: 1.5, y: 2.15, type: 'volume', facingDeg: 0, r: 0.2, depthCm: 25 },
      { id: 'side', x: 1.8, y: 2.35, type: 'edge' },
      { id: 'fin', x: 1.55, y: 2.95, r: 0.12 },
      foothold('f1', 1.35, 0.5),
      foothold('f2', 1.65, 0.6),
      foothold('f3', 1.4, 1.1),
      foothold('f4', 1.7, 1.45),
    ],
    { angle: 5, start: ['s1', 's2'], finish: ['fin'] },
  )

export interface MovementFixture {
  name: string
  route: () => Route
  profile: ClimberProfile
}

const body = (change: Partial<ClimberProfile>): ClimberProfile => ({ ...DEFAULT_CLIMBER, ...change })
const terrain: [string, () => Route][] = [
  ['slab', () => ladder(5, -12, { type: 'edge' })],
  ['steep', () => ladder(4, 30, {})],
  ['traverse', traverse],
  ['high step', highStep],
  ['long reach', longReach],
  ['volume', volume],
  ['long, no rest', () => ladder(9, 20, { type: 'edge' })],
  ['long, rests', () => ladder(9, 20, { type: 'edge' }, [5, 6])],
  ...sampleRoutes.map((s): [string, () => Route] => [`${s.grade} sample`, s.load]),
]
const bodies: [string, ClimberProfile][] = [
  ['short', body({ heightM: 1.55, wingspanM: 1.55 })],
  ['tall, long arms', body({ heightM: 1.93, wingspanM: 2.02 })],
  ['stiff', body({ flexibility: 0.1 })],
  ['weak fingers', body({ fingerStrength: 0.2 })],
  ['static', body({ style: 'static' })],
]

export const movementFixtures: MovementFixture[] = [
  ...terrain.map(([name, route]) => ({ name, route, profile: DEFAULT_CLIMBER })),
  ...bodies.flatMap(([who, profile]) => [
    { name: `long reach, ${who}`, route: longReach, profile },
    { name: `V1 sample, ${who}`, route: sampleRoutes[0].load, profile },
  ]),
]
