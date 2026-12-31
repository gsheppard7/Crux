import {
  memo,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react'
import type { Hold, Route } from '../model/schema'
import {
  clamp,
  fitView,
  imageToNormalized,
  isInsideImage,
  normalizedToImage,
  normalizedToScreen,
  panBy,
  radiusToScreen,
  screenRadiusToNormalized,
  screenToImage,
  viewTransform,
  wallFrame,
  zoomAt,
  type Normalized,
  type Point,
  type Size,
  type ViewState,
  type ViewTransform,
} from '../model/coords'
import {
  addHold,
  createHold,
  getHold,
  holdRole,
  MAX_HOLD_RADIUS,
  MIN_HOLD_RADIUS,
  moveHold,
  removeHold,
  setWall,
  updateHold,
  type HoldRole,
} from '../model/route'
import type { BodyDims } from '../climber/profile'
import type { CommitOptions } from '../state/useRouteEditor'
import { ClimberFigure } from '../studio/ClimberFigure'
import { isOnFigure, moveFigure, resizeFigure, type Figure } from '../studio/climberScale'
import { GLASS, HOLD_TYPE_LABELS, MARKER_CASING, ROLE_COLORS, ROLE_LABELS } from '../ui/theme'
import { TOUCH_QUERY, useMediaQuery } from '../ui/useMediaQuery'
import { HoldChooser } from './HoldChooser'
import {
  holdName,
  holdToward,
  MIN_DRAWN_RADIUS_PX,
  orderHolds,
  overlapGroup,
  placeOnPhoto,
  tapCandidates,
  viewShowing,
  type Direction,
} from './holdHits'

/** `tap` puts holds in and out of the route and adds missing ones. */
export type Tool = 'tap' | 'outline'

export interface CanvasFigure {
  figure: Figure
  dims: BodyDims
  color: string
  /** `session` names the gesture, so that all of it is one undo step. */
  onChange: (next: Figure, change: 'move' | 'size', session: string) => void
}

interface Props {
  route: Route
  /** The hold whose details are open. Only this one can be dragged and resized. */
  selectedId: string | null
  /** A long press on a hold selects it. */
  onSelect: (id: string | null) => void
  /** One tap on a hold. */
  onTapHold: (id: string) => void
  /** One tap on the photo where there is no hold. Never after a drag or a pinch. */
  onTapPhoto: (point: Normalized) => void
  tool: Tool
  onToolChange: (tool: Tool) => void
  view: ViewState
  onViewChange: (view: ViewState) => void
  apply: (fn: (r: Route) => Route, opts?: CommitOptions) => void
  /** Drop the edit a cancelled gesture made, named by its `coalesceKey`. */
  cancelEdit: (key: string) => void
  /** Phone layout, without the legend and coordinates. */
  compact?: boolean
  /** Holds cannot be changed. Pan, zoom and the climber figure still work. */
  readOnly?: boolean
  /** Whether to draw the holds outside the route. */
  showOffRoute?: boolean
  /** A climber to move and resize on the photo. */
  figure?: CanvasFigure
  /** False while the studio is hidden. Keys are then ignored, and an unfinished outline is kept. */
  active?: boolean
  /** Optional SVG overlay drawn above holds (e.g. avatar). */
  overlay?: (t: ViewTransform, image: Size) => ReactNode
  /** Eyedropper: click samples image color instead of selecting holds. */
  pickMode?: boolean
  onPickColor?: (rgb: { r: number; g: number; b: number }, n: { u: number; v: number }) => void
  /** Holds to point out on the photo. The first is moved into view when it changes. */
  highlight?: readonly string[]
  /** Height of the sheet that covers the lower part of the photo while holds are pointed out, in px. */
  coveredBottom?: number
}

/** What happens to the hold that a tap or a long press means. */
type HoldAction = 'tap' | 'details'

type Gesture =
  /** Acts when the finger lifts, so a second finger or a drag can still turn it into a pinch or pan. `holds` are those it can mean. */
  | { kind: 'press'; pointerId: number; start: Point; action: 'tap' | 'outline' | 'pick'; holds: string[] }
  /** Only the selected hold moves. Without a drag this is a tap on one of `holds`. */
  | { kind: 'move'; id: string; holds: string[]; pointerId: number; start: Point; grab: Point; moved: boolean; session: string }
  /** `grab` is how far from the hold's edge the handle was grabbed, in px. Without a drag this is a tap on a hold under the handle. */
  | { kind: 'resize'; id: string; pointerId: number; start: Point; grab: number; moved: boolean; session: string }
  | { kind: 'pan'; pointerId: number; start: Point; startView: ViewState; moved: boolean }
  /** Without a drag this is a tap on the photo. */
  | { kind: 'floor'; pointerId: number; start: Point; moved: boolean; session: string }
  | { kind: 'figure-move' | 'figure-resize'; pointerId: number; start: Point; startFigure: Figure; moved: boolean; session: string }
  | { kind: 'figure-pinch'; ids: [number, number]; startFigure: Figure; startDist: number; session: string }
  | { kind: 'pinch'; ids: [number, number]; startView: ViewState; startMid: Point; startDist: number }

type HoldHandler = (e: ReactPointerEvent, hold: Hold) => void

/** A tap that can mean several holds, waiting for the user to choose. */
interface Choice {
  at: Point
  ids: string[]
  focusedId: string
  action: HoldAction
  /** What it was opened on. It closes when any of this changes. */
  route: Route
  view: ViewState
  size: Size
  selectedId: string | null
}

const DIRECTIONS: Partial<Record<string, Direction>> = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right' }
const HIGHLIGHT = '#c6ff4f'

export const LONG_PRESS_MS = 500
const DRAG_THRESHOLD_PX = 3
/** A finger wobbles more than a mouse. */
const TOUCH_DRAG_THRESHOLD_PX = 8
/** Half of the 44 px minimum touch target. */
const TOUCH_RADIUS_PX = 22
/** On touch screens the resize handle sits this far outside the hold, so both can be hit. */
const TOUCH_HANDLE_GAP_PX = 36
let sessionCounter = 0

const isTouch = (e: ReactPointerEvent) => e.pointerType === 'touch'
const midpoint = (a: Point, b: Point): Point => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 })
const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y)
/** By value, because a view or size that did not change can still be a new object. */
const sameView = (a: ViewState, b: ViewState) => a.zoom === b.zoom && a.center.x === b.center.x && a.center.y === b.center.y
const sameSize = (a: Size, b: Size) => a.width === b.width && a.height === b.height

function useElementSize<T extends HTMLElement>() {
  const ref = useRef<T>(null)
  const [size, setSize] = useState<Size>({ width: 800, height: 600 })
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const measure = () => {
      const r = el.getBoundingClientRect()
      if (r.width > 0 && r.height > 0) setSize({ width: r.width, height: r.height })
    }
    measure()
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', measure)
      return () => window.removeEventListener('resize', measure)
    }
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  return [ref, size] as const
}

export function EditorCanvas({
  route,
  selectedId,
  onSelect,
  onTapHold,
  onTapPhoto,
  tool: chosenTool,
  onToolChange,
  view,
  onViewChange,
  apply,
  cancelEdit,
  compact = false,
  readOnly = false,
  showOffRoute = true,
  figure,
  active = true,
  overlay,
  pickMode: pickRequested,
  onPickColor,
  highlight,
  coveredBottom = 0,
}: Props) {
  const tool = readOnly ? 'tap' : chosenTool
  const pickMode = !!pickRequested && !readOnly
  const coarse = useMediaQuery(TOUCH_QUERY)
  const [containerRef, size] = useElementSize<HTMLDivElement>()
  const svgRef = useRef<SVGSVGElement>(null)
  const gesture = useRef<Gesture | null>(null)
  /** Fingers currently on the canvas. */
  const touches = useRef(new Map<number, Point>())
  const longPress = useRef<number | undefined>(undefined)
  useEffect(() => () => window.clearTimeout(longPress.current), [])
  const [spaceDown, setSpaceDown] = useState(false)
  const [panning, setPanning] = useState(false)
  const [hover, setHover] = useState<Point | null>(null)
  const [draft, setDraft] = useState<{ u: number; v: number }[]>([])
  const image = route.image
  const t = viewTransform(size, image, view)
  /** The coordinates under the mouse, for editing on a desktop only. */
  const showReadout = !readOnly && !compact
  const visibleHolds = showOffRoute ? route.holds : route.holds.filter((h) => h.inRoute || h.id === selectedId)

  /** Taps and keys can change holds now. */
  const canTap = active && !readOnly && tool === 'tap' && !pickMode
  const [openChoice, setChoice] = useState<Choice | null>(null)
  const choiceFits =
    openChoice !== null &&
    canTap &&
    openChoice.route === route &&
    openChoice.selectedId === selectedId &&
    sameView(openChoice.view, view) &&
    sameSize(openChoice.size, size)
  // Dropped, not only hidden, so that undo or zooming back cannot bring it back.
  if (openChoice && !choiceFits) setChoice(null)
  const choice = choiceFits ? openChoice : null
  /** The hold that the keyboard is on, and the overlapping holds it was reached with. */
  const [aim, setAim] = useState<{ id: string; group: string[] } | null>(null)
  // Never beside an open hold, so there is only one hold that a key can change.
  const aimed = canTap && !choice && selectedId === null && aim ? visibleHolds.find((h) => h.id === aim.id) : undefined
  const helpId = useId()

  // Latest values for the native wheel listener, the long press timer and the tap at the end of a gesture.
  const latest = useRef({ view, size, image, onViewChange, readOnly, onSelect, onTapHold, route, selectedId, coveredBottom })
  useEffect(() => {
    latest.current = { view, size, image, onViewChange, readOnly, onSelect, onTapHold, route, selectedId, coveredBottom }
  })

  const shownId = highlight?.[0]
  useEffect(() => {
    const { route, view, size, image, onViewChange, coveredBottom } = latest.current
    const hold = getHold(route, shownId)
    const next = hold && viewShowing(hold, view, size, image, coveredBottom)
    if (next) onViewChange(next)
  }, [shownId])

  useEffect(() => {
    const el = containerRef.current
    if (!el) return
    const onWheel = (e: WheelEvent) => {
      e.preventDefault()
      const { view, size, image, onViewChange } = latest.current
      const rect = el.getBoundingClientRect()
      const p = { x: e.clientX - rect.left, y: e.clientY - rect.top }
      const speed = e.ctrlKey ? 0.01 : 0.0015
      onViewChange(zoomAt(view, size, image, p, Math.exp(-e.deltaY * speed)))
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [containerRef])

  useEffect(() => {
    const isTyping = (e: KeyboardEvent) =>
      e.target instanceof HTMLElement && (e.target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName))
    const down = (e: KeyboardEvent) => {
      if (active && e.code === 'Space' && !isTyping(e)) {
        e.preventDefault()
        setSpaceDown(true)
      }
    }
    // Not limited to the active studio, so releasing Space after leaving it still ends panning.
    const up = (e: KeyboardEvent) => {
      if (e.code === 'Space') setSpaceDown(false)
    }
    window.addEventListener('keydown', down)
    window.addEventListener('keyup', up)
    return () => {
      window.removeEventListener('keydown', down)
      window.removeEventListener('keyup', up)
      setSpaceDown(false)
    }
  }, [active])

  const localPoint = (e: { clientX: number; clientY: number }): Point => {
    const rect = containerRef.current!.getBoundingClientRect()
    return { x: e.clientX - rect.left, y: e.clientY - rect.top }
  }

  const capture = (e: ReactPointerEvent) => {
    try {
      svgRef.current?.setPointerCapture(e.pointerId)
    } catch {
      // Synthetic events (tests) have no active pointer to capture.
    }
  }

  // Leaving the outline tool, by any route, discards the unfinished outline.
  const [draftTool, setDraftTool] = useState(tool)
  if (tool !== draftTool) {
    setDraftTool(tool)
    if (tool !== 'outline') setDraft([])
  }

  const closeOutline = useCallback(() => {
    if (draft.length < 3) return
    let su = 0
    let sv = 0
    for (const p of draft) {
      su += p.u
      sv += p.v
    }
    const u = su / draft.length
    const v = sv / draft.length
    const aspect = image.height / Math.max(1, image.width)
    let reach = MIN_HOLD_RADIUS
    for (const p of draft) {
      reach = Math.max(reach, Math.hypot(p.u - u, (p.v - v) * aspect))
    }
    const hold = createHold({
      u,
      v,
      radius: reach,
      outline: draft,
      source: 'manual',
      confidence: 1,
    })
    apply((r) => addHold(r, hold))
    onSelect(hold.id)
    setDraft([])
    onToolChange('tap')
  }, [apply, draft, image.height, image.width, onSelect, onToolChange])

  const addOutlinePoint = useCallback(
    (p: Point) => {
      const imgPt = screenToImage(t, p)
      if (!isInsideImage(image, imgPt)) return
      const n = imageToNormalized(image, imgPt)
      if (draft.length >= 3) {
        const first = normalizedToScreen(t, image, draft[0]!)
        if (Math.hypot(p.x - first.x, p.y - first.y) <= 12) {
          closeOutline()
          return
        }
      }
      setDraft((pts) => [...pts, n])
    },
    [closeOutline, draft, image, t],
  )

  useEffect(() => {
    if (!active || tool !== 'outline') return
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLElement && (e.target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName))) return
      if (e.key === 'Enter') {
        e.preventDefault()
        closeOutline()
      } else if (e.key === 'Backspace' && draft.length > 0) {
        e.preventDefault()
        setDraft((pts) => pts.slice(0, -1))
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [active, closeOutline, draft.length, tool])

  const tapPhoto = (p: Point) => {
    const imgPt = screenToImage(t, p)
    if (isInsideImage(image, imgPt)) onTapPhoto(imageToNormalized(image, imgPt))
    else onSelect(null)
  }

  /** Abandon the current gesture and take back anything it changed. */
  const cancelGesture = () => {
    const g = gesture.current
    gesture.current = null
    setPanning(false)
    if (g && 'session' in g) cancelEdit(g.session)
  }

  /** What a tap or long press does to the one hold it can mean. If it can mean several, ask, and change nothing yet. */
  const act = (ids: string[], at: Point, action: HoldAction) => {
    const { route, view, size, selectedId, onSelect, onTapHold } = latest.current
    const known = ids.filter((id) => getHold(route, id))
    if (known.length > 1) setChoice({ at, ids: known, focusedId: known[0], action, route, view, size, selectedId })
    else if (known.length === 1 && action === 'details') onSelect(known[0])
    else if (known.length === 1) onTapHold(known[0])
  }

  const closeChoice = () => {
    setChoice(null)
    // If the focused button is about to go away, the canvas takes the keyboard back.
    if (document.activeElement?.closest('.hold-chooser')) svgRef.current?.focus({ preventScroll: true })
  }

  /** Smallest drawn target around a hold's center. While outlining, targets are tight so a new hold can go next to an old one. */
  const minHitRadius = coarse && tool === 'tap' ? TOUCH_RADIUS_PX : 10
  const candidatesAt = (e: ReactPointerEvent, p: Point) =>
    tapCandidates(visibleHolds, t, image, p, isTouch(e) ? TOUCH_RADIUS_PX : minHitRadius).map((h) => h.id)

  /** Runs before any hold or handle sees the press, so a second finger, or a press that closes the chooser, never starts an edit. */
  const onPointerDownCapture = (e: ReactPointerEvent) => {
    setAim(null)
    if (choice) setChoice(null)
    if (isTouch(e)) {
      // A primary touch is the first finger down. Forget any finger whose release was missed.
      if (e.isPrimary) touches.current.clear()
      touches.current.set(e.pointerId, localPoint(e))
    }
    if (!isTouch(e) || touches.current.size < 2) {
      if (!choice) return
      e.stopPropagation()
      gesture.current = { kind: 'pan', pointerId: e.pointerId, start: localPoint(e), startView: view, moved: false }
      capture(e)
      return
    }
    e.stopPropagation()
    const g = gesture.current
    if (g?.kind === 'pinch' || g?.kind === 'figure-pinch') return
    // Taken before the first finger's drag is undone, which only shows in the next render.
    const pressedFigure = g?.kind === 'figure-move' || g?.kind === 'figure-resize' ? g.startFigure : null
    cancelGesture()
    const [a, b] = [...touches.current].slice(-2)
    const ids: [number, number] = [a[0], b[0]]
    const startMid = midpoint(a[1], b[1])
    const startDist = Math.max(1, distance(a[1], b[1]))
    capture(e)
    if (figure && (pressedFigure || isOnFigure(figure.figure, image, t, startMid, TOUCH_RADIUS_PX))) {
      const startFigure = pressedFigure ?? figure.figure
      gesture.current = { kind: 'figure-pinch', ids, startFigure, startDist, session: `figure:${++sessionCounter}` }
    } else {
      gesture.current = { kind: 'pinch', ids, startView: view, startMid, startDist }
    }
  }

  /** Open the details if the finger stays where it is. */
  const waitForLongPress = (held: Extract<Gesture, { kind: 'press' | 'move' }>) => {
    longPress.current = window.setTimeout(() => {
      // A second finger, a release or panning has replaced this gesture by now. Dragging the open hold has not.
      if (gesture.current !== held || (held.kind === 'move' && held.moved)) return
      gesture.current = null
      if (!latest.current.readOnly) act(held.holds, held.start, 'details')
    }, LONG_PRESS_MS)
  }

  const startPress = (e: ReactPointerEvent, action: 'tap' | 'outline' | 'pick', holds: string[] = []) => {
    const press = { kind: 'press' as const, pointerId: e.pointerId, start: localPoint(e), action, holds }
    gesture.current = press
    capture(e)
    window.clearTimeout(longPress.current)
    if (holds.length > 0) waitForLongPress(press)
  }

  const startFigureGesture = (e: ReactPointerEvent, kind: 'figure-move' | 'figure-resize') => {
    if (!figure || e.button !== 0 || spaceDown) return
    e.stopPropagation()
    gesture.current = {
      kind,
      pointerId: e.pointerId,
      start: localPoint(e),
      startFigure: figure.figure,
      moved: false,
      session: `figure:${++sessionCounter}`,
    }
    capture(e)
  }

  const onHoldPointerDown = (e: ReactPointerEvent, pressed: Hold) => {
    if (e.button !== 0 || spaceDown || readOnly) return
    if (isTouch(e) && (tool === 'outline' || pickMode)) return // The background handles taps.
    if (tool === 'outline') {
      e.stopPropagation()
      addOutlinePoint(localPoint(e))
      return
    }
    if (pickMode) {
      e.stopPropagation()
      void sampleColorAt(localPoint(e))
      return
    }
    e.stopPropagation()
    const p = localPoint(e)
    // The marker that got the press is only the one painted on top. Its rings reach past the hold, where nothing else is found.
    const found = candidatesAt(e, p)
    const holds = found.length > 0 ? found : [pressed.id]
    const selected = holds.includes(selectedId ?? '') ? getHold(route, selectedId) : undefined
    if (!selected) {
      startPress(e, 'tap', holds)
      return
    }
    const imgPt = screenToImage(t, p)
    const center = normalizedToImage(image, selected)
    const move = {
      kind: 'move' as const,
      id: selected.id,
      holds,
      pointerId: e.pointerId,
      start: p,
      grab: { x: imgPt.x - center.x, y: imgPt.y - center.y },
      moved: false,
      session: `move:${selected.id}:${++sessionCounter}`,
    }
    gesture.current = move
    capture(e)
    window.clearTimeout(longPress.current)
    if (holds.length > 1) waitForLongPress(move)
  }

  const onHandlePointerDown = (e: ReactPointerEvent, hold: Hold) => {
    if (e.button !== 0) return
    e.stopPropagation()
    const start = localPoint(e)
    const grab = distance(start, normalizedToScreen(t, image, hold)) - radiusToScreen(t, image, hold.radius)
    gesture.current = { kind: 'resize', id: hold.id, pointerId: e.pointerId, start, grab, moved: false, session: `resize:${hold.id}:${++sessionCounter}` }
    capture(e)
  }

  const onBackgroundPointerDown = (e: ReactPointerEvent) => {
    const p = localPoint(e)
    if (isTouch(e) && (pickMode || tool === 'outline')) {
      startPress(e, pickMode ? 'pick' : 'outline')
      return
    }
    if (pickMode && e.button === 0 && !spaceDown) {
      void sampleColorAt(p)
      return
    }
    if (e.button === 0 && tool === 'outline' && !spaceDown) {
      addOutlinePoint(p)
      return
    }
    if (e.button === 0 && !spaceDown && !readOnly) {
      startPress(e, 'tap')
      return
    }
    if (e.button === 0 || e.button === 1 || spaceDown) {
      e.preventDefault()
      gesture.current = { kind: 'pan', pointerId: e.pointerId, start: p, startView: view, moved: false }
      setPanning(true)
      capture(e)
    }
  }

  const onPointerMove = (e: ReactPointerEvent) => {
    const p = localPoint(e)
    if (showReadout && !isTouch(e)) setHover(p)
    if (touches.current.has(e.pointerId)) touches.current.set(e.pointerId, p)
    const threshold = isTouch(e) ? TOUCH_DRAG_THRESHOLD_PX : DRAG_THRESHOLD_PX
    const g = gesture.current
    if (!g) return
    if (g.kind === 'pinch') {
      const a = touches.current.get(g.ids[0])
      const b = touches.current.get(g.ids[1])
      if (!a || !b || !g.ids.includes(e.pointerId)) return
      // Zoom about the starting midpoint, then follow the fingers.
      const mid = midpoint(a, b)
      const zoomed = zoomAt(g.startView, size, image, g.startMid, distance(a, b) / g.startDist)
      onViewChange(panBy(zoomed, size, image, mid.x - g.startMid.x, mid.y - g.startMid.y))
      return
    }
    if (g.kind === 'figure-pinch') {
      const a = touches.current.get(g.ids[0])
      const b = touches.current.get(g.ids[1])
      if (!a || !b || !g.ids.includes(e.pointerId)) return
      figure?.onChange(resizeFigure(g.startFigure, image, (g.startFigure.heightPx * distance(a, b)) / g.startDist), 'size', g.session)
      return
    }
    if (g.pointerId !== e.pointerId) return
    if (g.kind === 'figure-move' || g.kind === 'figure-resize') {
      if (!figure || (!g.moved && distance(p, g.start) < threshold)) return
      g.moved = true
      const by = { x: (p.x - g.start.x) / t.scale, y: (p.y - g.start.y) / t.scale }
      if (g.kind === 'figure-move') figure.onChange(moveFigure(g.startFigure, image, by), 'move', g.session)
      else figure.onChange(resizeFigure(g.startFigure, image, g.startFigure.heightPx - by.y), 'size', g.session)
      return
    }
    // The canvas can turn read-only while a finger is still down.
    if (readOnly && g.kind !== 'pan') return
    if (g.kind === 'press') {
      if (distance(p, g.start) < threshold) return
      gesture.current = { kind: 'pan', pointerId: e.pointerId, start: g.start, startView: view, moved: true }
      setPanning(true)
      onViewChange(panBy(view, size, image, p.x - g.start.x, p.y - g.start.y))
    } else if (g.kind === 'pan') {
      if (!g.moved && distance(p, g.start) < threshold) return
      g.moved = true
      onViewChange(panBy(g.startView, size, image, p.x - g.start.x, p.y - g.start.y))
    } else if (g.kind === 'move') {
      if (!g.moved && distance(p, g.start) < threshold) return
      g.moved = true
      const imgPt = screenToImage(t, p)
      const n = imageToNormalized(image, { x: imgPt.x - g.grab.x, y: imgPt.y - g.grab.y })
      apply((r) => moveHold(r, g.id, n), { coalesceKey: g.session, sticky: true })
    } else if (g.kind === 'resize') {
      if (!g.moved && distance(p, g.start) < threshold) return
      g.moved = true
      const hold = route.holds.find((h) => h.id === g.id)
      if (!hold) return
      const c = normalizedToScreen(t, image, hold)
      const radius = clamp(screenRadiusToNormalized(t, image, distance(p, c) - g.grab), MIN_HOLD_RADIUS, MAX_HOLD_RADIUS)
      apply((r) => updateHold(r, g.id, { radius }), { coalesceKey: g.session, sticky: true })
    } else if (g.kind === 'floor') {
      if (!g.moved && distance(p, g.start) < threshold) return
      g.moved = true
      const ip = screenToImage(t, p)
      const n = imageToNormalized(image, ip)
      apply((r) => setWall(r, { floorV: clamp(n.v, 0.05, 0.98) }), { coalesceKey: g.session, sticky: true })
    }
  }

  const endGesture = (e: ReactPointerEvent) => {
    touches.current.delete(e.pointerId)
    const g = gesture.current
    if (!g) return
    if ('ids' in g) {
      // The finger still down does nothing until it lifts or another joins it.
      if (g.ids.includes(e.pointerId)) gesture.current = null
      return
    }
    if (g.pointerId !== e.pointerId) return
    gesture.current = null
    setPanning(false)
    if (readOnly) return
    if (g.kind === 'press') {
      if (g.action === 'pick') void sampleColorAt(g.start)
      else if (g.action === 'outline') addOutlinePoint(g.start)
      else if (g.holds.length > 0) act(g.holds, g.start, 'tap')
      else tapPhoto(g.start)
    } else if (g.kind === 'move' && !g.moved) {
      act(g.holds, g.start, 'tap')
    } else if (g.kind === 'resize' && !g.moved) {
      // The handle's touch area can cover another hold.
      const under = candidatesAt(e, g.start)
      if (under.some((id) => id !== g.id)) act(under, g.start, 'tap')
    } else if (g.kind === 'floor' && !g.moved) {
      tapPhoto(g.start)
    }
  }

  /** The system took the touch away, for example for an edge swipe or a call. */
  const onPointerCancel = (e: ReactPointerEvent) => {
    touches.current.delete(e.pointerId)
    const g = gesture.current
    if (!g) return
    if ('ids' in g ? g.ids.includes(e.pointerId) : g.pointerId === e.pointerId) cancelGesture()
  }

  const onKeyDown = (e: ReactKeyboardEvent) => {
    // The chooser handles its own keys.
    if (!canTap || choice || e.metaKey || e.ctrlKey || e.altKey) return
    /** Handled here, so the studio's shortcuts must not see it as well. */
    const claim = () => {
      e.preventDefault()
      e.stopPropagation()
    }
    const list = orderHolds(visibleHolds)
    const groupOf = (hold: Hold) => overlapGroup(visibleHolds, hold, image).map((h) => h.id)
    const aimAt = (hold: Hold | undefined, group?: string[]) => {
      if (!hold) return
      if (selectedId !== null) onSelect(null)
      setAim({ id: hold.id, group: group ?? groupOf(hold) })
      const next = viewShowing(hold, view, size, image, 0)
      if (next) onViewChange(next)
    }
    const direction = DIRECTIONS[e.key]
    if (direction) {
      // With a hold open, the studio nudges it.
      if (selectedId !== null) return
      claim()
      aimAt(aimed ? holdToward(visibleHolds, aimed, direction, image) : list[0])
      return
    }
    const from = aimed ?? visibleHolds.find((h) => h.id === selectedId)
    switch (e.key) {
      case 'PageDown':
      case 'PageUp': {
        claim()
        const step = e.key === 'PageDown' ? 1 : -1
        aimAt(from ? list[(list.indexOf(from) + step + list.length) % list.length] : list.at(step > 0 ? 0 : -1))
        return
      }
      case 'c':
      case 'C': {
        if (!from) return
        claim()
        // The group of the first hold is kept, so repeating the key visits all of it.
        const group = aimed && aim ? aim.group.filter((id) => visibleHolds.some((h) => h.id === id)) : groupOf(from)
        const next = group[(group.indexOf(from.id) + (e.shiftKey ? -1 : 1) + group.length) % group.length]
        if (group.length > 1) aimAt(getHold(route, next), group)
        return
      }
      case 'Enter':
        if (!aimed) return
        claim()
        if (e.shiftKey) onSelect(aimed.id)
        else onTapHold(aimed.id)
        return
      case 'Delete':
      case 'Backspace': {
        if (!aimed) return
        claim()
        const { id } = aimed
        const index = list.indexOf(aimed)
        apply((r) => removeHold(r, id))
        const next = list[index + 1] ?? list[index - 1]
        setAim(next ? { id: next.id, group: groupOf(next).filter((other) => other !== id) } : null)
        return
      }
      case 'Escape':
        if (!aimed) return
        claim()
        setAim(null)
    }
  }

  const zoomBy = (factor: number) =>
    onViewChange(zoomAt(view, size, image, { x: size.width / 2, y: size.height / 2 }, factor))

  const imgW = image.width * t.scale
  const imgH = image.height * t.scale
  const cursor = panning ? 'grabbing' : spaceDown || readOnly ? 'grab' : 'crosshair'

  const frame = wallFrame(image, route.wall)
  const hoverInfo = (() => {
    if (!hover || !showReadout) return null
    const ip = screenToImage(t, hover)
    if (!isInsideImage(image, ip)) return null
    const n = imageToNormalized(image, ip)
    const w = frame.toWall(n)
    return { n, w }
  })()

  const sampleColorAt = async (p: Point) => {
    if (!image.dataUrl || !onPickColor) return
    const ip = screenToImage(t, p)
    if (!isInsideImage(image, ip)) return
    const n = imageToNormalized(image, ip)
    const img = new Image()
    img.src = image.dataUrl
    await img.decode()
    const canvas = document.createElement('canvas')
    canvas.width = img.naturalWidth
    canvas.height = img.naturalHeight
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    ctx.drawImage(img, 0, 0)
    const x = clamp(Math.floor(ip.x), 0, canvas.width - 1)
    const y = clamp(Math.floor(ip.y), 0, canvas.height - 1)
    const [r, g, b] = ctx.getImageData(x, y, 1, 1).data
    onPickColor({ r, g, b }, n)
  }

  // Stable handlers, so moving the climber does not redraw every hold.
  const holdHandlers = useRef<{ press: HoldHandler; pressHandle: HoldHandler } | null>(null)
  useLayoutEffect(() => {
    holdHandlers.current = { press: onHoldPointerDown, pressHandle: onHandlePointerDown }
  })
  const pressHold = useCallback<HoldHandler>((e, hold) => holdHandlers.current?.press(e, hold), [])
  const pressHandle = useCallback<HoldHandler>((e, hold) => holdHandlers.current?.pressHandle(e, hold), [])

  // Draw the selected hold last so it sits on top.
  const ordered = [...visibleHolds].sort((a, b) => Number(a.id === selectedId) - Number(b.id === selectedId))

  const choiceHolds = choice ? choice.ids.flatMap((id) => getHold(route, id) ?? []) : []
  const marked: { hold: Hold; focused: boolean }[] = choice
    ? choiceHolds.map((hold) => ({ hold, focused: hold.id === choice.focusedId }))
    : aimed
      ? [{ hold: aimed, focused: true }]
      : (highlight ?? []).flatMap((id) => getHold(route, id) ?? []).map((hold) => ({ hold, focused: true }))
  const aimedText = () => {
    if (!aimed || !aim) return ''
    const list = orderHolds(visibleHolds)
    const place =
      aim.group.length > 1
        ? `${aim.group.indexOf(aimed.id) + 1} of ${aim.group.length} overlapping holds. Press C for the next one`
        : `${list.indexOf(aimed) + 1} of ${list.length} holds`
    return `${holdName(aimed)}, ${HOLD_TYPE_LABELS[aimed.type]}, ${ROLE_LABELS[holdRole(route, aimed)]}, ${placeOnPhoto(aimed)}, ${place}.`
  }

  const zoomButtons = (
    <>
      <ToolButton onClick={() => zoomBy(1 / 1.25)} title="Zoom out" label="Zoom out">
        −
      </ToolButton>
      {!compact && (
        <span className="w-12 text-center text-sm tabular-nums" data-testid="zoom-level">
          {Math.round(view.zoom * 100)}%
        </span>
      )}
      <ToolButton onClick={() => zoomBy(1.25)} title="Zoom in" label="Zoom in">
        +
      </ToolButton>
      <ToolButton onClick={() => onViewChange(fitView(image))} title="Fit photo (0)">
        Fit
      </ToolButton>
    </>
  )
  const outlineBar = tool === 'outline' && (
    <div role="group" aria-label="Outline actions" className={`${GLASS} pointer-events-auto flex flex-wrap items-center gap-1 px-3 py-1 text-xs`}>
      <span className="mr-auto pr-1">
        {compact
          ? draft.length === 0
            ? 'Tap the corners of the hold'
            : `${draft.length} point${draft.length === 1 ? '' : 's'}`
          : `Click corners of the hold. Enter finishes (${draft.length} point${draft.length === 1 ? '' : 's'}). Backspace removes the last point.`}
      </span>
      <ToolButton disabled={draft.length === 0} onClick={() => setDraft((pts) => pts.slice(0, -1))} title="Remove the last point (Backspace)">
        Undo point
      </ToolButton>
      <ToolButton disabled={draft.length < 3} onClick={closeOutline} title="Finish the outline (Enter). Needs 3 points.">
        Finish
      </ToolButton>
      <ToolButton onClick={() => onToolChange('tap')} title="Discard this outline">
        Cancel
      </ToolButton>
    </div>
  )

  return (
    <div
      ref={containerRef}
      className="relative h-full w-full overflow-hidden bg-stone-900 select-none [-webkit-touch-callout:none]"
      data-testid="editor-canvas"
    >
      {image.dataUrl ? (
        <img
          src={image.dataUrl}
          alt="Wall photo"
          draggable={false}
          className="pointer-events-none absolute max-w-none"
          style={{ left: t.offsetX, top: t.offsetY, width: imgW, height: imgH }}
        />
      ) : (
        <>
          {/* Where the photo would be, so any holds keep their frame. */}
          <div
            className="pointer-events-none absolute rounded-3xl bg-linear-to-b from-white/10 to-white/[0.03]"
            style={{ left: t.offsetX, top: t.offsetY, width: imgW, height: imgH }}
          />
          <div
            data-testid="photo-empty"
            className={`pointer-events-none absolute inset-0 grid justify-items-center p-6 text-center ${route.holds.length > 0 ? 'content-end pb-20' : 'content-center'}`}
          >
            <svg viewBox="0 0 48 48" className="mb-3 h-12 w-12 text-stone-400" fill="none" stroke="currentColor" strokeWidth={2.5} strokeLinejoin="round" aria-hidden="true">
              <rect x="5" y="9" width="38" height="30" rx="7" />
              <path d="m6 34 11-12 8 8 6-6 11 11" />
              <circle cx="32" cy="18" r="3" />
            </svg>
            <p className="text-lg font-semibold text-white">{image.name ? 'Photo not embedded' : 'No wall photo yet'}</p>
            <p className="mt-1 max-w-64 text-sm text-stone-400">
              {readOnly ? 'Open Holds, then tap Choose photo' : 'Tap Choose photo to add one'}
            </p>
          </div>
        </>
      )}

      <svg
        ref={svgRef}
        className="hold-canvas absolute inset-0 h-full w-full touch-none"
        tabIndex={readOnly ? undefined : 0}
        onKeyDown={onKeyDown}
        onBlur={() => setAim(null)}
        aria-describedby={readOnly ? undefined : helpId}
        style={{ cursor: pickMode ? 'crosshair' : cursor }}
        onPointerDownCapture={onPointerDownCapture}
        onPointerDown={onBackgroundPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endGesture}
        onPointerCancel={onPointerCancel}
        onPointerLeave={() => setHover(null)}
        onContextMenu={(e) => e.preventDefault()}
        role="application"
        aria-label="Hold annotation canvas"
      >
        {route.wall.floorV != null && (
          <FloorLine
            t={t}
            image={image}
            floorV={route.wall.floorV}
            imgW={imgW}
            imgH={imgH}
            disabled={spaceDown || pickMode || readOnly || tool === 'outline'}
            wideTarget={coarse && tool === 'tap' && !readOnly}
            onDragStart={(e, session) => {
              gesture.current = { kind: 'floor', pointerId: e.pointerId, start: localPoint(e), moved: false, session }
            }}
            capture={capture}
          />
        )}
        {ordered.map((hold) => (
          <HoldMarker
            key={hold.id}
            hold={hold}
            role={holdRole(route, hold)}
            selected={hold.id === selectedId}
            image={image}
            scale={t.scale}
            offsetX={t.offsetX}
            offsetY={t.offsetY}
            canvasWidth={size.width}
            coarse={coarse}
            minHitRadius={minHitRadius}
            editable={!readOnly && !spaceDown && tool !== 'outline' && !pickMode}
            onPress={pressHold}
            onPressHandle={pressHandle}
          />
        ))}
        {draft.length > 0 && (
          <g data-testid="outline-draft">
            <polyline
              points={draft
                .map((p) => {
                  const s = normalizedToScreen(t, image, p)
                  return `${s.x},${s.y}`
                })
                .join(' ')}
              fill="none"
              stroke="#fbbf24"
              strokeWidth={2}
              strokeDasharray="4 3"
            />
            {draft.map((p, i) => {
              const s = normalizedToScreen(t, image, p)
              return <circle key={i} cx={s.x} cy={s.y} r={i === 0 ? 6 : 3.5} fill={i === 0 ? '#fbbf24' : '#fff'} stroke="#0c0a09" strokeWidth={1} />
            })}
          </g>
        )}
        {overlay?.(t, image)}
        {figure && (
          <ClimberFigure
            figure={figure.figure}
            dims={figure.dims}
            color={figure.color}
            image={image}
            transform={t}
            onPress={(e) => startFigureGesture(e, 'figure-move')}
            onPressHandle={(e) => startFigureGesture(e, 'figure-resize')}
          />
        )}
        {marked.map(({ hold, focused }) => (
          <HoldHighlight key={hold.id} hold={hold} focused={focused} image={image} t={t} />
        ))}
      </svg>
      {!readOnly && (
        <>
          <p id={helpId} className="sr-only">
            Arrow keys and Page Up or Page Down go to a hold. C goes to the next one that overlaps it. Enter takes it out or puts it in, Shift and Enter opens
            its details, Delete removes it, and Escape cancels.
          </p>
          <p aria-live="polite" className="sr-only" data-testid="aimed-hold">
            {aimedText()}
          </p>
        </>
      )}
      {choice && (
        <HoldChooser
          route={route}
          holds={choiceHolds}
          focusedId={choice.focusedId}
          at={choice.at}
          bounds={size}
          title={choice.action === 'details' ? 'Details for…' : 'Which hold?'}
          onFocus={(focusedId) => setChoice((c) => (c && c.focusedId !== focusedId ? { ...c, focusedId } : c))}
          onChoose={(id) => {
            closeChoice()
            if (choice.action === 'details') onSelect(id)
            else onTapHold(id)
          }}
          onDismiss={closeChoice}
        />
      )}

      {/* Laid out with grid: src/social/social.css hides flex layers that sit directly in the canvas. */}
      <div className="pointer-events-none absolute top-3 right-3 grid justify-items-end gap-2">
        <div role="group" aria-label="Zoom" className={`${GLASS} pointer-events-auto flex items-center p-0.5`}>
          {zoomButtons}
        </div>
        {hoverInfo && (
          <div data-testid="coordinates" className={`${GLASS} px-3 py-1.5 font-mono text-xs tabular-nums`}>
            u {hoverInfo.n.u.toFixed(3)} v {hoverInfo.n.v.toFixed(3)} · x {hoverInfo.w.x.toFixed(2)} m y {hoverInfo.w.y.toFixed(2)} m
          </div>
        )}
      </div>
      {!compact && !readOnly && !outlineBar && (
        <div data-testid="hold-legend" className="pointer-events-none absolute bottom-3 left-3">
          <div className={`${GLASS} flex flex-wrap gap-x-3 gap-y-1 px-3 py-2 text-xs`}>
            <Legend color={ROLE_COLORS.start} label="Start" />
            <Legend color={ROLE_COLORS.finish} label="Finish" />
            <Legend color={ROLE_COLORS.route} label="Route" />
            <Legend color={ROLE_COLORS['off-route']} label="Off route" dashed />
            <span className="text-stone-400">dotted = feet only · tick = facing</span>
          </div>
        </div>
      )}
      {outlineBar && <div className="pointer-events-none absolute inset-x-2 bottom-2">{outlineBar}</div>}
    </div>
  )
}

/**
 * One hold. Role shows in shape as well as color: a badge for start and finish,
 * a second ring for finish, dashes for off-route. Each colored line sits on a
 * dark one, which stays crisp and is cheaper to draw than a shadow filter.
 */
const HoldMarker = memo(function HoldMarker({
  hold,
  role,
  selected,
  image,
  scale,
  offsetX,
  offsetY,
  canvasWidth,
  coarse,
  minHitRadius,
  editable,
  onPress,
  onPressHandle,
}: {
  hold: Hold
  role: HoldRole
  selected: boolean
  image: Size
  /** The view transform, as plain numbers so that an unchanged view compares equal. */
  scale: number
  offsetX: number
  offsetY: number
  canvasWidth: number
  coarse: boolean
  minHitRadius: number
  editable: boolean
  onPress: HoldHandler
  onPressHandle: HoldHandler
}) {
  const t: ViewTransform = { scale, offsetX, offsetY }
  const c = normalizedToScreen(t, image, hold)
  const r = Math.max(MIN_DRAWN_RADIUS_PX, radiusToScreen(t, image, hold.radius))
  const color = ROLE_COLORS[role]
  const offRoute = role === 'off-route'
  const isStart = role === 'start' || role === 'start-finish'
  const isFinish = role === 'finish' || role === 'start-finish'
  const footOnly = hold.allowFoot && !hold.allowHand
  const dash = offRoute ? '4 4' : footOnly ? '2 3.5' : undefined
  const lineWidth = selected ? 3.5 : offRoute ? 1.75 : 2.75
  const facing = hold.facingDeg === null ? null : (hold.facingDeg * Math.PI) / 180
  const tick = facing === null ? null : { x: c.x + Math.sin(facing) * r * 0.85, y: c.y - Math.cos(facing) * r * 0.85 }
  const outline =
    hold.outline && hold.outline.length >= 3
      ? hold.outline
          .map((p) => {
            const s = normalizedToScreen(t, image, p)
            return `${s.x},${s.y}`
          })
          .join(' ')
      : null
  const shape = (props: React.SVGAttributes<SVGElement>) =>
    outline ? <polygon points={outline} strokeLinejoin="round" {...props} /> : <circle cx={c.x} cy={c.y} r={r} {...props} />

  const outerRing = r + (isFinish ? 5 : 0)
  const handleReach = r + (coarse ? TOUCH_HANDLE_GAP_PX : 0)
  // Flip the handle to the left when it would be cut off at the right edge.
  const side = coarse && c.x + handleReach + 8 > canvasWidth ? -1 : 1
  const labelX = c.x + r * 0.72 + 4
  const labelY = c.y - r * 0.72 - 4
  const badge = isStart ? `S ${hold.label}` : isFinish ? `F ${hold.label}` : null
  // A photo can have many holds of other colors, and their numbers would hide it.
  const showLabel = !offRoute || selected

  return (
    <g
      data-testid={`hold-${hold.id}`}
      data-role={role}
      onPointerDown={(e) => onPress(e, hold)}
      style={{ cursor: editable ? (selected ? 'move' : 'pointer') : undefined }}
      opacity={offRoute && !selected ? 0.75 : 1}
    >
      <circle cx={c.x} cy={c.y} r={Math.max(r, minHitRadius)} fill="transparent" />
      {selected && (
        <>
          <circle cx={c.x} cy={c.y} r={outerRing + 6} fill="none" stroke={MARKER_CASING} strokeOpacity={0.8} strokeWidth={5.5} />
          <circle data-testid="selected-ring" cx={c.x} cy={c.y} r={outerRing + 6} fill="none" stroke="#fff" strokeWidth={2.5} />
        </>
      )}
      {isFinish && (
        <>
          <circle cx={c.x} cy={c.y} r={outerRing} fill="none" stroke={MARKER_CASING} strokeOpacity={0.8} strokeWidth={4.5} />
          <circle cx={c.x} cy={c.y} r={outerRing} fill="none" stroke={ROLE_COLORS.finish} strokeWidth={2} />
        </>
      )}
      {shape({ fill: 'none', stroke: MARKER_CASING, strokeOpacity: 0.8, strokeWidth: lineWidth + 2.5 })}
      {shape({ fill: color, fillOpacity: selected ? 0.25 : offRoute ? 0 : 0.14, stroke: color, strokeWidth: lineWidth, strokeDasharray: dash })}
      {tick && (
        <>
          <line x1={c.x} y1={c.y} x2={tick.x} y2={tick.y} stroke={MARKER_CASING} strokeOpacity={0.8} strokeWidth={4.5} strokeLinecap="round" />
          <line x1={c.x} y1={c.y} x2={tick.x} y2={tick.y} stroke={color} strokeWidth={2} strokeLinecap="round" />
        </>
      )}
      {badge ? (
        <g className="pointer-events-none">
          <rect
            x={labelX - 2}
            y={labelY - 14}
            width={badge.length * 7.5 + 10}
            height={19}
            rx={9.5}
            fill={color}
            stroke={MARKER_CASING}
            strokeWidth={1.5}
          />
          <text x={labelX + 3} y={labelY} fontSize={12.5} fontWeight={800} fill={MARKER_CASING}>
            {badge}
          </text>
        </g>
      ) : (
        showLabel && (
          <text
            x={labelX}
            y={labelY}
            fontSize={13}
            fontWeight={700}
            fill="#fff"
            stroke={MARKER_CASING}
            strokeWidth={3.5}
            strokeLinejoin="round"
            paintOrder="stroke"
            className="pointer-events-none"
          >
            {hold.label}
          </text>
        )
      )}
      {selected && editable && (
        <g style={{ cursor: 'ew-resize' }} onPointerDown={(e) => onPressHandle(e, hold)}>
          {coarse && (
            <>
              <line x1={c.x + side * r} y1={c.y} x2={c.x + side * handleReach} y2={c.y} stroke="#fff" strokeWidth={2} className="pointer-events-none" />
              <circle data-testid="resize-touch-area" cx={c.x + side * handleReach} cy={c.y} r={TOUCH_RADIUS_PX} fill="transparent" />
            </>
          )}
          <circle
            data-testid="resize-handle"
            cx={c.x + side * handleReach}
            cy={c.y}
            r={coarse ? 9 : 6}
            fill="#fff"
            stroke={MARKER_CASING}
            strokeWidth={2}
          />
        </g>
      )}
    </g>
  )
})

/** Points out a hold that an action is about to change. Drawn above every marker, and takes no presses. */
function HoldHighlight({ hold, focused, image, t }: { hold: Hold; focused: boolean; image: Size; t: ViewTransform }) {
  const c = normalizedToScreen(t, image, hold)
  const r = Math.max(MIN_DRAWN_RADIUS_PX, radiusToScreen(t, image, hold.radius))
  const points =
    hold.outline && hold.outline.length >= 3
      ? hold.outline
          .map((p) => normalizedToScreen(t, image, p))
          .map((p) => `${p.x},${p.y}`)
          .join(' ')
      : null
  const shape = (props: React.SVGAttributes<SVGElement>) =>
    points ? <polygon points={points} strokeLinejoin="round" {...props} /> : <circle cx={c.x} cy={c.y} r={r} {...props} />
  return (
    <g data-testid={`highlight-${hold.id}`} data-focused={focused} pointerEvents="none">
      {shape({ fill: 'none', stroke: MARKER_CASING, strokeWidth: focused ? 8 : 5 })}
      {shape({
        fill: HIGHLIGHT,
        fillOpacity: focused ? 0.35 : 0,
        stroke: focused ? HIGHLIGHT : '#fff',
        strokeWidth: focused ? 4 : 2,
        strokeDasharray: focused ? undefined : '3 3',
      })}
      {/* A ring that can be seen around a tiny hold. */}
      {focused && r < 14 && <circle cx={c.x} cy={c.y} r={20} fill="none" stroke={HIGHLIGHT} strokeWidth={2} />}
    </g>
  )
}

function FloorLine({
  t,
  image,
  floorV,
  imgW,
  imgH,
  disabled,
  wideTarget,
  onDragStart,
  capture,
}: {
  /** Add an invisible strip that a finger can grab. */
  wideTarget: boolean
  t: ViewTransform
  image: Size
  floorV: number
  imgW: number
  imgH: number
  disabled: boolean
  onDragStart: (e: ReactPointerEvent, session: string) => void
  capture: (e: ReactPointerEvent) => void
}) {
  const y = normalizedToScreen(t, image, { u: 0, v: floorV }).y
  const x0 = t.offsetX
  const bottom = t.offsetY + imgH
  return (
    <g data-testid="floor-line">
      <rect x={x0} y={y} width={imgW} height={Math.max(0, bottom - y)} fill="#0c0a09" opacity={0.35} />
      <g
        onPointerDown={(e) => {
          if (e.button !== 0 || disabled) return
          e.stopPropagation()
          onDragStart(e, `floor:${++sessionCounter}`)
          capture(e)
        }}
        style={{ cursor: disabled ? undefined : 'ns-resize' }}
      >
        <line x1={x0} y1={y} x2={x0 + imgW} y2={y} stroke={MARKER_CASING} strokeOpacity={0.7} strokeWidth={4.5} />
        <line x1={x0} y1={y} x2={x0 + imgW} y2={y} stroke="#38bdf8" strokeWidth={2} strokeDasharray="6 4" />
        {wideTarget && <line x1={x0} y1={y} x2={x0 + imgW} y2={y} stroke="transparent" strokeWidth={TOUCH_RADIUS_PX * 2} />}
      </g>
    </g>
  )
}

function ToolButton({
  onClick,
  title,
  label,
  disabled,
  children,
}: {
  onClick: () => void
  title: string
  /** Accessible name, for buttons that show only a symbol. */
  label?: string
  disabled?: boolean
  children: React.ReactNode
}) {
  return (
    <button
      type="button"
      title={title}
      aria-label={label}
      disabled={disabled}
      onClick={onClick}
      className="min-h-11 min-w-11 shrink-0 rounded-[14px] px-2 text-sm font-semibold whitespace-nowrap text-white hover:bg-white/10 disabled:opacity-40 md:px-3"
    >
      {children}
    </button>
  )
}

function Legend({ color, label, dashed }: { color: string; label: string; dashed?: boolean }) {
  return (
    <span className="flex items-center gap-1.5">
      <svg width="12" height="12">
        <circle cx="6" cy="6" r="4.5" fill="none" stroke={color} strokeWidth="2" strokeDasharray={dashed ? '2 2' : undefined} />
      </svg>
      {label}
    </span>
  )
}
