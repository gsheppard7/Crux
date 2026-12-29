import { SKELETON_BONES, skeletonAt, skeletonToNormalized, type JointName } from '../avatar/skeleton'
import { LIMBS, type Beta, type Limb, type PlannerContext } from '../planner/types'
import { clamp, normalizedToScreen, type Point, type Size, type ViewTransform } from '../model/coords'
import { themeForColor, type AvatarTheme } from '../ui/avatarTheme'
import { MARKER_CASING } from '../ui/theme'

const LIMB_END: Record<Limb, JointName> = { LH: 'L_hand', RH: 'R_hand', LF: 'L_foot', RF: 'R_foot' }
/** Drawn as one filled shape instead of separate lines. */
const TORSO: JointName[] = ['L_shoulder', 'R_shoulder', 'R_hip', 'L_hip']
const LIMB_BONES = SKELETON_BONES.filter(([, end]) => /elbow|hand|knee|foot/.test(end))
const BENDS: JointName[] = ['L_elbow', 'R_elbow', 'L_knee', 'R_knee']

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
  const theme: AvatarTheme = themeForColor(avatarColor)
  const { skeleton, step } = skeletonAt(beta, ctx, time)
  const norm = skeletonToNormalized(skeleton, ctx)
  const pt = (key: JointName) => normalizedToScreen(transform, image, norm[key])
  const hot = new Set(skeleton.overstretched.map((limb) => LIMB_END[limb]))

  // The body grows with zoom, but never gets too thin to see or thick enough to hide the holds.
  const neck = pt('neck')
  const pelvis = pt('pelvis')
  const torso = Math.hypot(neck.x - pelvis.x, neck.y - pelvis.y)
  const width = clamp(torso * 0.09, 3, 9)
  const head = pt('head')
  const headR = clamp(torso * 0.2, 6, 22)

  const limbs = LIMB_BONES.map(([a, b]) => {
    const stress = hot.has(a) || hot.has(b)
    return { key: `${a}-${b}`, from: pt(a), to: pt(b), color: stress ? theme.strokeHot : theme.bone }
  })

  return (
    <g className="pointer-events-none" data-testid="avatar-overlay">
      <g stroke={MARKER_CASING} strokeOpacity={0.75} strokeWidth={width + 4} strokeLinecap="round" strokeLinejoin="round" fill="none">
        <polygon points={toPoints(TORSO.map(pt))} />
        <Bone from={neck} to={head} />
        {limbs.map((l) => (
          <Bone key={l.key} from={l.from} to={l.to} />
        ))}
      </g>
      <g stroke={theme.bone} strokeWidth={width} strokeLinecap="round" strokeLinejoin="round">
        <Bone from={neck} to={head} />
        <polygon points={toPoints(TORSO.map(pt))} fill={theme.bone} fillOpacity={0.45} />
        {limbs.map((l) => (
          <Bone key={l.key} from={l.from} to={l.to} stroke={l.color} />
        ))}
      </g>
      {BENDS.map((key) => {
        const p = pt(key)
        return <circle key={key} cx={p.x} cy={p.y} r={width * 0.55} fill={theme.joint} />
      })}
      <circle cx={head.x} cy={head.y} r={headR} fill={theme.bone} stroke={MARKER_CASING} strokeWidth={2} />
      {LIMBS.map((limb) => {
        const key = LIMB_END[limb]
        const p = pt(key)
        // The moving limb is highlighted, a planted one is solid, and a flagging or hanging one is hollow.
        const state = step.limb === limb ? 'moving' : step.contacts[limb] ? 'planted' : 'free'
        const r = clamp(width * 0.95, 5, 8)
        const color = hot.has(key) ? theme.jointHot : theme.joint
        return (
          <g key={limb} data-testid={`avatar-${limb}`} data-contact={state}>
            {state === 'moving' && (
              <>
                <circle cx={p.x} cy={p.y} r={r + 5} fill="none" stroke={MARKER_CASING} strokeWidth={5} />
                <circle cx={p.x} cy={p.y} r={r + 5} fill="none" stroke="#fff" strokeWidth={2.5} />
              </>
            )}
            <circle cx={p.x} cy={p.y} r={r} fill={state === 'free' ? MARKER_CASING : color} stroke={state === 'free' ? color : MARKER_CASING} strokeWidth={2} />
          </g>
        )
      })}
    </g>
  )
}

const toPoints = (points: Point[]) => points.map((p) => `${p.x},${p.y}`).join(' ')

function Bone({ from, to, stroke }: { from: Point; to: Point; stroke?: string }) {
  return <line x1={from.x} y1={from.y} x2={to.x} y2={to.y} stroke={stroke} />
}
