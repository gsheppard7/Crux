import { formatFeetInches, type ClimberProfile } from '../climber/profile'
import type { Route } from '../model/schema'
import type { CommitOptions } from '../state/useRouteEditor'
import { acceptScale, applyFigureScale, figureOf, resizeFigure } from './climberScale'
import { BarButton, StepBar } from './StudioSteps'

/** One tap of a size button. */
const STEP = 1.05

/** Size: match the figure to how tall the climber would be at the wall. Dragging and pinching it is handled by the canvas. */
export function SizeStep({
  route,
  climber,
  disabled,
  apply,
  onEditClimber,
  onDone,
}: {
  route: Route
  climber: ClimberProfile
  /** There is no wall yet to compare the climber with. */
  disabled: boolean
  apply: (fn: (r: Route) => Route, opts?: CommitOptions) => void
  onEditClimber: () => void
  onDone: () => void
}) {
  const height = climber.heightM
  const resize = (factor: number) =>
    apply(
      (r) => {
        const figure = figureOf(r, height)
        return applyFigureScale(r, resizeFigure(figure, r.image, figure.heightPx * factor), height)
      },
      { coalesceKey: 'figure:buttons' },
    )
  return (
    <StepBar label="Size controls">
      <BarButton label="Smaller climber" disabled={disabled} onClick={() => resize(1 / STEP)}>
        −
      </BarButton>
      <BarButton label="Bigger climber" disabled={disabled} onClick={() => resize(STEP)}>
        +
      </BarButton>
      <BarButton label={`Climber height ${formatFeetInches(height)}. Edit climber`} onClick={onEditClimber}>
        {formatFeetInches(height)}
      </BarButton>
      <BarButton
        primary
        disabled={disabled}
        onClick={() => {
          apply((r) => acceptScale(r, height))
          onDone()
        }}
      >
        Looks right
      </BarButton>
    </StepBar>
  )
}
