import type { ContactPatch, Hold, HoldType } from '../model/schema'
import type { BodyDims, ClimberProfile } from '../climber/profile'
import type { WallFrame } from '../model/coords'

export type HandLimb = 'LH' | 'RH'
export type FootLimb = 'LF' | 'RF'
export type Limb = HandLimb | FootLimb
export const LIMBS: Limb[] = ['LH', 'RH', 'LF', 'RF']

/** A foot is on a hold, smearing the wall at a point, or free (flagging / dangling). */
export type FootContact =
  | { kind: 'hold'; id: string; /** Secondary contact spot. Omit for the primary patch. */ patch?: string }
  | { kind: 'smear'; x: number; y: number }
  | null

/** Hips square, one hip turned in, a drop knee, or an outside flag. */
export type StanceId =
  | 'square'
  | 'hip-in-L'
  | 'hip-in-R'
  | 'drop-knee-L'
  | 'drop-knee-R'
  | 'flag-outside-L'
  | 'flag-outside-R'

export interface Contacts {
  LH: string | null
  RH: string | null
  LF: FootContact
  RF: FootContact
}

/**
 * Pelvis position in wall-local meters, torso lean (radians, + = shoulders to the right),
 * and a discrete hip stance. Yaw lives in the stance, not as a free variable.
 */
export interface Pose {
  x: number
  y: number
  lean: number
  stance: StanceId
}

export interface PlannerHold {
  id: string
  label: string
  x: number
  y: number
  /** Radius in meters. */
  r: number
  depth: number
  type: HoldType
  facingDeg: number | null
  difficulty: number | null
  hand: boolean
  foot: boolean
  matchable: boolean
  confidence: number
  source: Hold['source']
  /** Derived when the route hold has no patches of its own. */
  patches: ContactPatch[]
}

export interface PlannerContext {
  holds: PlannerHold[]
  byId: Map<string, PlannerHold>
  handHolds: PlannerHold[]
  footHolds: PlannerHold[]
  startIds: string[]
  finishIds: string[]
  angleDeg: number
  frame: WallFrame
  profile: ClimberProfile
  dims: BodyDims
  /** Planar (in-wall) reach after accounting for the body's distance from the wall. */
  handReach: number
  footReach: number
  scaleCalibrated: boolean
}

export interface HandLoad {
  limb: HandLimb
  holdId: string
  /** Load as a fraction of bodyweight. */
  load: number
  capacity: number
  u: number
}

export interface Statics {
  /** Worst hand utilization (load / capacity). > 1 = cannot hold. */
  uMax: number
  hands: HandLoad[]
  handShare: number
  /** How far (m) the center of mass sits outside the contacts sideways. */
  barnDoor: number
  flag: FootLimb | null
  feet: { limb: FootLimb; effectiveness: number }[]
  /**
   * False when the center of mass is outside the contacts and no loaded
   * patch can push back against that swing. Cone angles are priors.
   */
  opposed: boolean
}

/** How tired each hand is: 0 fresh, 1 spent. An estimate, not a measurement. */
export type HandFatigue = Record<HandLimb, number>

/**
 * The body just before a limb lets go. Every limb is still on the contacts of
 * the step before, and the hips have moved to where the other three carry best.
 */
export interface StepPrep {
  /** Reaches all of the previous step's contacts, in that step's stance. */
  pose: Pose
  /** What the remaining contacts have to spare: 1 = everything, 0 = at the limit, below 0 = not enough. */
  support: number
  /** How far the hips travel from the previous pose, in meters. */
  shiftM: number
}

export type MoveKind ='start' | 'reach' | 'match' | 'cross' | 'dyno' | 'mantle' | 'foot' | 'high-step' | 'smear' | 'flag' | 'cut'

export interface BetaStep {
  index: number
  kind: MoveKind
  limb: Limb | null
  contacts: Contacts
  pose: Pose
  statics: Statics
  /** Worst utilization while the moving limb is off. */
  uMid: number | null
  /** Stretch ratio (distance / reach) per loaded limb. */
  stretch: Partial<Record<Limb, number>>
  dynamic: boolean
  title: string
  detail: string[]
  caveats: string[]
  /** Missing on the start, on plans saved before v3, and when no legal pose reaches every old contact. */
  prep?: StepPrep
  /** Once this step is done. Missing on plans saved before v3. */
  fatigue?: HandFatigue
  /** Worst hand effort of the step with tiredness counted. Missing on plans saved before v3. */
  effort?: number
}

export interface Beta {
  id: string
  label: string
  steps: BetaStep[]
  cost: number
  cruxStep: number
  maxEffort: number
  summary: string
  verdict: string
  caveats: string[]
  /** Why the hardest step is hard, in everyday words. Missing on plans saved before v3. */
  crux?: string
  /** Never better than fair: the inputs are estimates. Missing on plans saved before v3. */
  confidence?: 'low' | 'fair'
  /** What this beta depends on most that the model cannot judge well. */
  doubts?: string[]
}

export interface PlanStats {
  expanded: number
  ms: number
}

export type PlanResult =
  | { ok: true; betas: Beta[]; warnings: string[]; stats: PlanStats }
  | { ok: false; reason: string; diagnostics: string[]; warnings: string[]; partial: Beta | null; stats: PlanStats }
