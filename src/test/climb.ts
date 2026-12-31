import { DEFAULT_CLIMBER, type ClimberProfile } from '../climber/profile'
import { createEmptyRoute, createHold, setSession, setWall } from '../model/route'
import type { Route } from '../model/schema'
import { planStamp } from '../planner/stamp'
import type { Beta, PlanResult } from '../planner/types'

const METERS_PER_PIXEL = 0.003

/** One reach from a start jug to a finish jug, so planning is quick. The wall is the same for any photo that shows 3 m of it. */
export function shortClimb(width = 1000, height = 1500, id = 'short'): Route {
  const image = { name: 'wall.png', width, height, dataUrl: 'data:image/png;base64,eA==' }
  const at = (hold: string, x: number, y: number, foot = false) =>
    createHold({
      id: hold,
      label: hold,
      u: x / (width * METERS_PER_PIXEL),
      v: 1 - y / (height * METERS_PER_PIXEL),
      radius: (foot ? 0.06 : 0.12) / (width * METERS_PER_PIXEL),
      type: foot ? 'edge' : 'jug',
      facingDeg: 0,
      allowHand: !foot,
    })
  return {
    ...setWall(createEmptyRoute({ image, name: 'Short climb', id }), { metersPerPixel: METERS_PER_PIXEL, scaleSource: 'wall-width' }),
    holds: [at('s', 1.5, 1.7), at('fin', 1.5, 2.3), at('f1', 1.4, 0.5, true), at('f2', 1.6, 0.5, true), at('f3', 1.5, 0.95, true)],
    startHoldIds: ['s'],
    finishHoldIds: ['fin'],
  }
}

/** The route with this plan as its current one. */
export function withPlan(route: Route, plan: PlanResult, betaIndex = 0, climber: ClimberProfile = DEFAULT_CLIMBER): Route {
  return setSession(route, { climber, avatarColor: '#38bdf8', plan, betaIndex, stamp: planStamp(route, climber) })
}

export const planOf = (...betas: Beta[]): PlanResult => ({ ok: true, betas, warnings: [], stats: { expanded: 0, ms: 0 } })
