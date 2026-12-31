import { z } from 'zod'
import { ClimberProfileSchema, type ClimberProfile } from '../climber/profile'
import { DEFAULT_AVATAR_COLOR } from '../ui/avatarTheme'
import type { Beta, PlanResult } from '../planner/types'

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

const isPlayableBeta = (beta: unknown) =>
  isRecord(beta) &&
  Array.isArray(beta.caveats) &&
  Array.isArray(beta.steps) &&
  beta.steps.length > 0 &&
  beta.steps.every((s: unknown) => isRecord(s) && isRecord(s.contacts) && isRecord(s.pose) && isRecord(s.statics) && Array.isArray(s.detail))

/**
 * The saved plan if the studio can show it, or null. A plan is stored without
 * a schema, and a damaged one would otherwise stop the app at every launch.
 */
export function playablePlan(session: ClimbSession | null | undefined): PlanResult | null {
  const plan: unknown = session?.plan
  if (!isPlanResult(plan) || !isRecord(plan.stats)) return null
  const playable = plan.ok ? plan.betas.every(isPlayableBeta) : Array.isArray(plan.diagnostics) && (!plan.partial || isPlayableBeta(plan.partial))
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
