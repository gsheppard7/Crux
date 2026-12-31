import { z } from 'zod'
import { ClimberProfileSchema, type ClimberProfile } from '../climber/profile'
import { DEFAULT_AVATAR_COLOR } from '../ui/avatarTheme'
import { LIMBS, type Beta, type PlanResult } from '../planner/types'

const hex = z.string().regex(/^#[0-9a-f]{6}$/i)

/** Persisted with the route: climber snapshot, avatar color, and last beta plan. */
export const ClimbSessionSchema = z.object({
  climber: ClimberProfileSchema,
  avatarColor: hex,
  /** Full `planBeta` output, or null if no plan has been run yet. */
  plan: z.unknown().nullable(),
  betaIndex: z.number().int().min(0).default(0),
  /** Stamp of route + climber when `plan` was computed (for stale detection). */
  stamp: z.string().default(''),
})

export type ClimbSession = z.infer<typeof ClimbSessionSchema>

export function emptySession(climber: ClimberProfile, avatarColor = DEFAULT_AVATAR_COLOR): ClimbSession {
  return { climber, avatarColor, plan: null, betaIndex: 0, stamp: '' }
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null

export function isPlanResult(v: unknown): v is PlanResult {
  return isRecord(v) && typeof v.ok === 'boolean' && Array.isArray(v.warnings) && (!v.ok || Array.isArray(v.betas))
}

const isText = (v: unknown): v is string => typeof v === 'string'
const isTexts = (v: unknown): v is string[] => Array.isArray(v) && v.every(isText)
const isFiniteNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
/** An effort can be infinite, which JSON turns into null. */
const isEffort = (v: unknown) => v === null || typeof v === 'number'
/** For fields that older plans do not have. */
const isMissingOr = (v: unknown, check: (v: unknown) => boolean) => v === undefined || check(v)

const isHandContact = (v: unknown) => v === null || isText(v)
const isFootContact = (v: unknown) =>
  v === null ||
  (isRecord(v) && (v.kind === 'hold' ? isText(v.id) && isMissingOr(v.patch, isText) : v.kind === 'smear' && isFiniteNumber(v.x) && isFiniteNumber(v.y)))
const isContacts = (v: unknown) => isRecord(v) && isHandContact(v.LH) && isHandContact(v.RH) && isFootContact(v.LF) && isFootContact(v.RF)
const isPose = (v: unknown) => isRecord(v) && isFiniteNumber(v.x) && isFiniteNumber(v.y) && isFiniteNumber(v.lean) && isMissingOr(v.stance, isText)

/** Whether the moves of a saved beta can be listed: what each one says, and what it holds. */
export function hasReadableMoves(beta: unknown): beta is Pick<Beta, 'steps'> {
  return (
    isRecord(beta) &&
    Array.isArray(beta.steps) &&
    beta.steps.every(
      (s: unknown) => isRecord(s) && isText(s.title) && (s.limb === null || LIMBS.some((limb) => limb === s.limb)) && isContacts(s.contacts),
    )
  )
}

/** Everything that the panel shows and the drawing of the climber reads. */
const isPlayableStep = (s: unknown, index: number) =>
  isRecord(s) &&
  s.index === index &&
  isTexts(s.detail) &&
  isPose(s.pose) &&
  isRecord(s.statics) &&
  isEffort(s.statics.uMax) &&
  isMissingOr(s.uMid, isEffort) &&
  isMissingOr(s.effort, isEffort) &&
  isMissingOr(s.prep, (prep) => isRecord(prep) && isPose(prep.pose) && isFiniteNumber(prep.shiftM))

const isPlayableBeta = (beta: unknown) =>
  isRecord(beta) &&
  [beta.id, beta.label, beta.summary, beta.verdict].every(isText) &&
  isTexts(beta.caveats) &&
  isMissingOr(beta.crux, isText) &&
  isMissingOr(beta.doubts, isTexts) &&
  hasReadableMoves(beta) &&
  beta.steps.length > 0 &&
  beta.steps.every(isPlayableStep)

/**
 * The saved plan if the studio can show it, or null. A plan is stored without
 * a schema, and a damaged one would otherwise stop the app at every launch.
 */
export function playablePlan(session: ClimbSession | null | undefined): PlanResult | null {
  const plan: unknown = session?.plan
  if (!isPlanResult(plan) || !isTexts(plan.warnings) || !isRecord(plan.stats)) return null
  if (!isFiniteNumber(plan.stats.expanded) || !isFiniteNumber(plan.stats.ms)) return null
  const playable = plan.ok ? plan.betas.every(isPlayableBeta) : isText(plan.reason) && isTexts(plan.diagnostics) && (!plan.partial || isPlayableBeta(plan.partial))
  return playable ? plan : null
}

export function sessionFromParts(
  climber: ClimberProfile,
  avatarColor: string,
  plan: PlanResult | null,
  betaIndex: number,
  stamp: string,
): ClimbSession {
  return { climber, avatarColor, plan, betaIndex, stamp }
}

export function betasFromSession(session: ClimbSession | null | undefined): Beta[] {
  if (!session?.plan || !isPlanResult(session.plan)) return []
  const p = session.plan
  return p.ok ? p.betas : p.partial ? [p.partial] : []
}
