import { limbStates } from '../avatar/limbStates'
import { skeletonAt, skeletonToNormalized } from '../avatar/skeleton'
import { normalizedToScreen, type Size, type ViewTransform } from '../model/coords'
import type { Beta, PlannerContext } from '../planner/types'
import { stepAt } from '../state/usePlayback'
import { AvatarFigure } from './AvatarFigure'

/** The climber at a time in a planned beta, on the studio canvas. */
export function AvatarOverlay({
  beta,
  ctx,
  time,
  transform,
  image,
  avatarColor,
}: {
  beta: Beta
  ctx: PlannerContext
  time: number
  transform: ViewTransform
  image: Size
  avatarColor: string
}) {
  const { skeleton } = skeletonAt(beta, ctx, time)
  return (
    <AvatarFigure
      joints={skeletonToNormalized(skeleton, ctx)}
      // The step that the panel names, so its limb is the one marked as moving.
      limbs={limbStates(beta.steps[stepAt(time, beta.steps.length)])}
      overstretched={skeleton.overstretched}
      project={(p) => normalizedToScreen(transform, image, p)}
      avatarColor={avatarColor}
    />
  )
}
