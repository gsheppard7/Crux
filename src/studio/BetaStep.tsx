import { BetaPanel, type BetaPlayback } from '../components/BetaPanel'
import type { ClimberProfile } from '../climber/profile'
import type { Route } from '../model/schema'
import { playablePlan } from '../model/session'
import type { PlanResult } from '../planner/types'

/** Beta: the panel, with the plan that is saved in the route. */
export function BetaStep({
  route,
  climber,
  ...panel
}: {
  route: Route
  climber: ClimberProfile
  visible: boolean
  sheetHidden: boolean
  onSheetOpen: () => void
  onEditClimber: () => void
  onPlayback: (p: BetaPlayback) => void
  onPlanSaved: (plan: PlanResult, betaIndex: number, stamp: string) => void
}) {
  const { session } = route
  return (
    <BetaPanel
      // A session without a plan has an empty stamp. Gaining one must not reset the panel.
      key={`beta-${route.id}-${session?.stamp || 'new'}`}
      route={route}
      profile={climber}
      sessionStamp={session?.stamp ?? ''}
      initialPlan={playablePlan(session)}
      initialBetaIndex={session?.betaIndex ?? 0}
      {...panel}
    />
  )
}
