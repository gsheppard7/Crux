import { LIMBS, type BetaStep, type Limb } from '../planner/types'

/** The limb this step moves, one on its contact, or one that flags or hangs. */
export type LimbState = 'moving' | 'planted' | 'free'

export function limbStates(step: Pick<BetaStep, 'limb' | 'contacts'>): Record<Limb, LimbState> {
  const state = (limb: Limb): LimbState => (step.limb === limb ? 'moving' : step.contacts[limb] ? 'planted' : 'free')
  return Object.fromEntries(LIMBS.map((limb) => [limb, state(limb)])) as Record<Limb, LimbState>
}
