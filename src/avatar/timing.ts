import { clamp } from '../model/coords'
import { isHand } from '../planner/body'
import { LIMBS, type Beta, type BetaStep, type MoveKind, type PlannerContext } from '../planner/types'
import { contactTarget } from './skeleton'

/*
 * How long a climber takes over each move. Tuned by eye, not measured from
 * real climbers. See docs/MOVEMENT_EVIDENCE.md.
 */

/** Shortest and longest move, in seconds. */
export const MOVE_SECONDS = { min: 0.8, max: 3.5 } as const
/** The starting position does not move. */
export const START_SECONDS = 1

/** Looking, and settling afterward. A hard move takes longer to set up. */
const SETUP_S = 0.5
const EFFORT_S = 0.5
/** Kinds that need care in placing. */
const CAREFUL_S = 0.2
const CAREFUL: MoveKind[] = ['match', 'cross', 'mantle', 'high-step', 'smear']
/** Meters per second. */
const SPEED = { hand: 0.8, dynamicHand: 2.2, foot: 0.7, hips: 0.7, shift: 0.5 }
/** A foot that comes off or goes back on, without a second contact to measure to. */
const FREE_TRAVEL_M = 0.4

/** Seconds from one settled position to the next, from its distance, kind and effort. */
export function moveSeconds(before: BetaStep, step: BetaStep, ctx: PlannerContext): number {
  let hands = 0
  let feet = 0
  for (const limb of LIMBS) {
    const from = contactTarget(ctx, before.contacts, limb)
    const to = contactTarget(ctx, step.contacts, limb)
    if (!from && !to) continue
    const travel = from && to ? Math.hypot(to.x - from.x, to.y - from.y) : FREE_TRAVEL_M
    if (isHand(limb)) hands = Math.max(hands, travel / (step.dynamic ? SPEED.dynamicHand : SPEED.hand))
    // Feet go one after the other.
    else feet += travel / SPEED.foot
  }
  const hips = Math.hypot(step.pose.x - before.pose.x, step.pose.y - before.pose.y) / SPEED.hips
  const effort = clamp(step.effort ?? Math.max(step.statics.uMax, step.uMid ?? 0), 0, 1)
  const seconds =
    SETUP_S +
    EFFORT_S * effort +
    (CAREFUL.includes(step.kind) ? CAREFUL_S : 0) +
    (step.prep?.shiftM ?? 0) / SPEED.shift +
    Math.max(hands + feet, step.dynamic ? 0 : hips)
  // Hundredths, so that a saved post has the same number.
  return Number.isFinite(seconds) ? Math.round(100 * clamp(seconds, MOVE_SECONDS.min, MOVE_SECONDS.max)) / 100 : START_SECONDS
}

/** Seconds of every step, for the studio and for posts. */
export function moveDurations(beta: Beta, ctx: PlannerContext): number[] {
  return beta.steps.map((step, i) => (i === 0 ? START_SECONDS : moveSeconds(beta.steps[i - 1], step, ctx)))
}
