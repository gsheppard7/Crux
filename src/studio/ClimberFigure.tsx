import type { PointerEvent } from 'react'
import { formatFeetInches, type BodyDims } from '../climber/profile'
import { clamp, type Point, type Size, type ViewTransform } from '../model/coords'
import { themeForColor } from '../ui/avatarTheme'
import { MARKER_CASING } from '../ui/theme'
import { figureBox, type Figure } from './climberScale'

const TOUCH_RADIUS_PX = 22
/** How far the resize handle sits above the head, so that it does not cover the body's touch area. */
export const HANDLE_GAP_PX = 26

/**
 * The climber standing on the photo, in the proportions the planner uses. The
 * canvas handles the gestures, because it also has to tell a pinch on the
 * figure from one on the photo.
 */
export function ClimberFigure({
  figure,
  dims,
  color,
  image,
  transform,
  onPress,
  onPressHandle,
}: {
  figure: Figure
  dims: BodyDims
  color: string
  image: Size
  transform: ViewTransform
  onPress: (e: PointerEvent) => void
  onPressHandle: (e: PointerEvent) => void
}) {
  const box = figureBox(figure, image, transform)
  const x0 = box.left + box.width / 2
  const y0 = box.top + box.height
  /** Screen px per meter of the climber. */
  const s = box.height / dims.height
  /** A point on the body: meters to the side of the middle and up from the feet. */
  const at = (side: number, up: number): Point => ({ x: x0 + side * s, y: y0 - up * s })

  const bones = ([-1, 1] as const).flatMap((k) => {
    const shoulder = at((k * dims.shoulderWidth) / 2, dims.shoulderHeight)
    const elbow = at(k * (dims.shoulderWidth / 2 + 0.03 * dims.height), dims.shoulderHeight - dims.upperArm)
    const hand = at(k * (dims.shoulderWidth / 2 + 0.05 * dims.height), dims.shoulderHeight - dims.upperArm - dims.forearm)
    const hip = at((k * dims.hipWidth) / 2, dims.hipHeight)
    const knee = at(k * (dims.hipWidth / 2 + 0.01 * dims.height), dims.hipHeight - dims.thigh)
    const foot = at(k * (dims.hipWidth / 2 + 0.02 * dims.height), 0)
    return [
      [shoulder, elbow],
      [elbow, hand],
      [hip, knee],
      [knee, foot],
    ]
  })
  const torso = [
    at(-dims.shoulderWidth / 2, dims.shoulderHeight),
    at(dims.shoulderWidth / 2, dims.shoulderHeight),
    at(dims.hipWidth / 2, dims.hipHeight),
    at(-dims.hipWidth / 2, dims.hipHeight),
  ]
    .map((p) => `${p.x},${p.y}`)
    .join(' ')
  const head = at(0, dims.height - dims.headRadius)
  const width = clamp(box.height * 0.03, 3, 10)
  const theme = themeForColor(color)
  const handleY = box.top - HANDLE_GAP_PX

  const lines = (stroke: string, strokeWidth: number, strokeOpacity = 1) => (
    <g stroke={stroke} strokeWidth={strokeWidth} strokeOpacity={strokeOpacity} strokeLinecap="round" strokeLinejoin="round">
      <polygon points={torso} fill={theme.bone} fillOpacity={0.45} />
      {bones.map(([a, b], i) => (
        <line key={i} x1={a.x} y1={a.y} x2={b.x} y2={b.y} />
      ))}
    </g>
  )

  return (
    <g data-testid="climber-figure" data-height-px={figure.heightPx}>
      <g onPointerDown={onPress} style={{ cursor: 'move' }}>
        <rect data-testid="figure-touch-area" x={box.left} y={box.top} width={box.width} height={box.height} fill="transparent" />
        {lines(MARKER_CASING, width + 4, 0.75)}
        {lines(theme.bone, width)}
        <circle cx={head.x} cy={head.y} r={Math.max(3, dims.headRadius * s)} fill={theme.bone} stroke={MARKER_CASING} strokeWidth={2} />
        <line x1={box.left} y1={y0} x2={box.left + box.width} y2={y0} stroke="#fff" strokeWidth={2} strokeDasharray="4 3" />
      </g>
      <g onPointerDown={onPressHandle} style={{ cursor: 'ns-resize' }}>
        <line x1={x0} y1={handleY} x2={x0} y2={box.top} stroke="#fff" strokeWidth={2} />
        <circle data-testid="figure-handle" cx={x0} cy={handleY} r={TOUCH_RADIUS_PX} fill="transparent" />
        <circle cx={x0} cy={handleY} r={10} fill="#fff" stroke={MARKER_CASING} strokeWidth={2} />
        <path d={`M${x0 - 3.5} ${handleY - 2}l3.5-4 3.5 4M${x0 - 3.5} ${handleY + 2}l3.5 4 3.5-4`} fill="none" stroke={MARKER_CASING} strokeWidth={1.75} />
      </g>
      <text
        x={x0 + 18}
        y={handleY + 5}
        fontSize={14}
        fontWeight={700}
        fill="#fff"
        stroke={MARKER_CASING}
        strokeWidth={3.5}
        strokeLinejoin="round"
        paintOrder="stroke"
        className="pointer-events-none"
      >
        {formatFeetInches(dims.height)}
      </text>
    </g>
  )
}
