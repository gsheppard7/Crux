import { z } from 'zod'
import { limbStates } from '../avatar/limbStates'
import { skeletonAt, skeletonToNormalized } from '../avatar/skeleton'
import { moveDurations } from '../avatar/timing'
import type { FigureJoint, FigureJoints } from '../components/AvatarFigure'
import { clamp } from '../model/coords'
import { holdIdOf } from '../planner/patches'
import { LIMBS, type Beta, type BetaStep, type FootContact, type Limb, type PlannerContext } from '../planner/types'

/*
 * The climber's movement, stored inside a post. It is a recording: where each
 * joint is on the photo, and what each step says and holds. Playing it needs
 * neither the climb, the climber's profile nor the planner, so later changes to
 * them cannot change a post.
 */

/** Joints in the order in which a frame stores them, as u, v pairs. Changing it needs a new replay version. */
export const REPLAY_JOINTS = [
  'pelvis',
  'neck',
  'head',
  'L_shoulder',
  'R_shoulder',
  'L_elbow',
  'R_elbow',
  'L_hand',
  'R_hand',
  'L_hip',
  'R_hip',
  'L_knee',
  'R_knee',
  'L_foot',
  'R_foot',
] as const satisfies readonly FigureJoint[]
const FRAME_VALUES = REPLAY_JOINTS.length * 2

/** Stored joint units per photo width or height. */
export const JOINT_UNITS = 10_000
/** Stored time units per step. */
export const TIME_UNITS = 1024

export const REPLAY_LIMITS = { steps: 120, framesPerStep: 300, frames: 3000, bytes: 400_000 } as const

/** Checked by hand, because a replay has thousands of numbers and every read of the board checks them. */
const integers = (min: number, max: number, maxLength: number) =>
  z.custom<number[]>(
    (value) => {
      if (!Array.isArray(value) || value.length === 0 || value.length > maxLength) return false
      for (let i = 0; i < value.length; i++) if (!Number.isInteger(value[i]) || value[i] < min || value[i] > max) return false
      return true
    },
    // The checks of the whole step expect real arrays, so they must not run after this one fails.
    { abort: true },
  )

const limbSchema = z.object({
  state: z.enum(['moving', 'planted', 'free']),
  /** The hold it is on, or goes to. Null on the bare wall or in the air. */
  hold: z.string().max(200).nullable(),
})

const stepSchema = z
  .object({
    /** The limb that moves in this step. */
    limb: z.enum(['LH', 'RH', 'LF', 'RF']).nullable(),
    limbs: z.object({ LH: limbSchema, RH: limbSchema, LF: limbSchema, RF: limbSchema }),
    note: z.string().max(500),
    /** Seconds this step takes to play. One if missing. */
    duration: z.number().min(0.1).max(30).optional(),
    /** When each frame is, from 0 to TIME_UNITS. A step without movement has one frame. */
    t: integers(0, TIME_UNITS, REPLAY_LIMITS.framesPerStep),
    /** The joints of every frame, one frame after the other. They can be somewhat outside the photo. */
    uv: integers(-2 * JOINT_UNITS, 3 * JOINT_UNITS, REPLAY_LIMITS.framesPerStep * FRAME_VALUES),
    /** For each frame, the overstretched limbs as bits in the order of LIMBS. Missing if there are none. */
    stretch: integers(0, 2 ** LIMBS.length - 1, REPLAY_LIMITS.framesPerStep).optional(),
  })
  .refine(({ t, uv, stretch }) => uv.length === t.length * FRAME_VALUES && (!stretch || stretch.length === t.length))
  .refine(({ t }) => t[0] === 0 && t.every((v, i) => i === 0 || v > t[i - 1]) && (t.length === 1 || t[t.length - 1] === TIME_UNITS))
  .refine(({ limb, limbs }) => LIMBS.every((l) => (limbs[l].state === 'moving') === (l === limb)))

export const replaySchema = z
  .object({
    version: z.literal(1),
    avatarColor: z.string().regex(/^#[0-9a-f]{6}$/i),
    /** Size in pixels of the photo that the joints refer to. */
    image: z.object({ width: z.number().int().positive().max(100_000), height: z.number().int().positive().max(100_000) }),
    steps: z.array(stepSchema).min(1).max(REPLAY_LIMITS.steps),
  })
  .refine((replay) => replay.steps.reduce((sum, step) => sum + step.t.length, 0) <= REPLAY_LIMITS.frames)
  .refine((replay) => replayBytes(replay) <= REPLAY_LIMITS.bytes)

export type Replay = z.infer<typeof replaySchema>
export type ReplayStep = Replay['steps'][number]

export const replayBytes = (replay: unknown) => new TextEncoder().encode(JSON.stringify(replay)).length

/** The hold of a contact, without the spot on it that a hand can name. */
export function contactHold(contact: string | FootContact | undefined): string | null {
  if (typeof contact === 'string') return holdIdOf(contact)
  return contact?.kind === 'hold' ? contact.id : null
}

// ---------------------------------------------------------------------------
// Recording
// ---------------------------------------------------------------------------

/** How far a joint may be from its true place between two frames, as a share of the photo's longer side. */
const TOLERANCE = 0.0015
/** Longest and shortest time between frames. */
const COARSEST = TIME_UNITS / 8
const FINEST = 4

interface Frame {
  t: number
  uv: number[]
  stretch: number
}

/** Frames of one step: more where the movement bends, fewer where it is nearly straight. */
function recordStep(beta: Beta, ctx: PlannerContext, index: number, tolerance: number): Frame[] {
  const { width, height } = ctx.frame.image
  const longer = Math.max(width, height)
  const frameAt = (t: number): Frame => {
    const { skeleton } = skeletonAt(beta, ctx, index + t / TIME_UNITS)
    const joints = skeletonToNormalized(skeleton, ctx)
    return {
      t,
      // Adding 0 turns -0 into 0, which is what JSON makes of it.
      uv: REPLAY_JOINTS.flatMap((joint) => [Math.round(joints[joint].u * JOINT_UNITS) + 0, Math.round(joints[joint].v * JOINT_UNITS) + 0]),
      stretch: LIMBS.reduce((bits, limb, i) => (skeleton.overstretched.includes(limb) ? bits | (1 << i) : bits), 0),
    }
  }
  const straight = (from: Frame, to: Frame, between: Frame) => {
    if (between.stretch !== from.stretch) return false
    const k = (between.t - from.t) / (to.t - from.t)
    const off = (i: number) => (between.uv[i] - from.uv[i] - (to.uv[i] - from.uv[i]) * k) / JOINT_UNITS
    for (let i = 0; i < FRAME_VALUES; i += 2) {
      if (Math.hypot(off(i) * width, off(i + 1) * height) > tolerance * longer) return false
    }
    return true
  }

  const first = frameAt(0)
  // The first step is the starting position, which does not move.
  if (index === 0) return [first]
  const frames = [first]
  const visit = (from: Frame, to: Frame) => {
    const span = to.t - from.t
    if (span > FINEST) {
      const between = [1, 2, 3].map((k) => frameAt(from.t + (k * span) / 4))
      if (!between.every((frame) => straight(from, to, frame))) {
        visit(from, between[1])
        visit(between[1], to)
        return
      }
    }
    frames.push(to)
  }
  let last = first
  for (let t = COARSEST; t <= TIME_UNITS; t += COARSEST) {
    const next = frameAt(t)
    visit(last, next)
    last = next
  }
  return frames
}

function recordLimbs(step: BetaStep): ReplayStep['limbs'] {
  const states = limbStates(step)
  const limb = (l: Limb) => ({ state: states[l], hold: contactHold(step.contacts[l]) })
  return { LH: limb('LH'), RH: limb('RH'), LF: limb('LF'), RF: limb('RF') }
}

/**
 * Record a beta for a post. Null if it cannot be drawn or does not fit the
 * limits, even with coarser movement. Each step takes as long as in the studio.
 */
export function captureReplay(beta: Beta, ctx: PlannerContext, avatarColor: string): Replay | null {
  const { width, height } = ctx.frame.image
  try {
    if (beta.steps.length > REPLAY_LIMITS.steps) return null
    const durations = moveDurations(beta, ctx)
    for (const tolerance of [TOLERANCE, 2 * TOLERANCE, 4 * TOLERANCE]) {
      const steps = beta.steps.map((step, index) => {
        const frames = recordStep(beta, ctx, index, tolerance)
        return {
          limb: step.limb,
          limbs: recordLimbs(step),
          note: step.title,
          duration: durations[index],
          t: frames.map((f) => f.t),
          uv: frames.flatMap((f) => f.uv),
          ...(frames.some((f) => f.stretch) && { stretch: frames.map((f) => f.stretch) }),
        }
      })
      const parsed = replaySchema.safeParse({ version: 1, avatarColor, image: { width, height }, steps })
      if (parsed.success) return parsed.data
    }
  } catch {
    // A stored plan is not validated in full, so a damaged one can fail here. The post is fine without a replay.
  }
  return null
}

// ---------------------------------------------------------------------------
// Playing
// ---------------------------------------------------------------------------

export interface ReplayMoment {
  /** The step being climbed. */
  index: number
  step: ReplayStep
  joints: FigureJoints
  overstretched: Limb[]
  /** The hold that the moving limb goes to. */
  hold: string | null
}

/**
 * Everything to show at a playback time. Step `i` moves from time `i` to
 * `i + 1`, and `i + 1` still belongs to it, so whole times show the climber
 * settled at the end of a step, together with that step's own note and hold.
 */
export function replayAt(replay: Replay, time: number): ReplayMoment {
  const index = clamp(Math.ceil(time) - 1, 0, replay.steps.length - 1)
  const step = replay.steps[index]
  const t = clamp(time - index, 0, 1) * TIME_UNITS
  const found = step.t.findIndex((v) => v >= t)
  const after = found < 0 ? step.t.length - 1 : found
  const before = step.t[after] > t ? after - 1 : after
  const k = before === after ? 0 : (t - step.t[before]) / (step.t[after] - step.t[before])
  const value = (i: number) => {
    const from = step.uv[before * FRAME_VALUES + i]
    return (from + (step.uv[after * FRAME_VALUES + i] - from) * k) / JOINT_UNITS
  }
  const joints = Object.fromEntries(REPLAY_JOINTS.map((joint, i) => [joint, { u: value(2 * i), v: value(2 * i + 1) }])) as FigureJoints
  const stretch = step.stretch?.[before] ?? 0
  return {
    index,
    step,
    joints,
    overstretched: LIMBS.filter((_, i) => stretch & (1 << i)),
    hold: step.limb && step.limbs[step.limb].hold,
  }
}
