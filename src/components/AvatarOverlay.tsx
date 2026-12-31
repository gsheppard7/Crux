import { limbStates } from '../avatar/limbStates'
import { skeletonAt, skeletonToNormalized } from '../avatar/skeleton'
import { normalizedToScreen, type Size, type ViewTransform } from '../model/coords'
import type { Beta, PlannerContext } from '../planner/types'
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
  const { skeleton, step } = skeletonAt(beta, ctx, time)
  return (
    <AvatarFigure
      joints={skeletonToNormalized(skeleton, ctx)}
      limbs={limbStates(step)}
      overstretched={skeleton.overstretched}
      project={(p) => normalizedToScreen(transform, image, p)}
      avatarColor={avatarColor}
    />
  )
}
