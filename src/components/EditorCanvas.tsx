import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react'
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
  type Point,
  type Size,
  type ViewState,
  type ViewTransform,
} from '../model/coords'
import {
  addHold,
  createHold,
  holdRole,
  MAX_HOLD_RADIUS,
  MIN_HOLD_RADIUS,
  moveHold,
  removeHold,
  setWall,
  updateHold,
  type HoldRole,
} from '../model/route'
import type { CommitOptions } from '../state/useRouteEditor'
import { GLASS, MARKER_CASING, ROLE_COLORS } from '../ui/theme'
import { TOUCH_QUERY, useMediaQuery } from '../ui/useMediaQuery'

export type Tool = 'select' | 'add' | 'outline'

interface Props {
  route: Route
  selectedId: string | null
  onSelect: (id: string | null) => void
  tool: Tool
  onToolChange: (tool: Tool) => void
  view: ViewState
  onViewChange: (view: ViewState) => void
  apply: (fn: (r: Route) => Route, opts?: CommitOptions) => void
  /** Drop the edit a cancelled gesture made, named by its `coalesceKey`. */
  cancelEdit: (key: string) => void
  /** Phone layout: tools in a row above the photo instead of over it. */
  compact?: boolean
  /** Hidden tabs stay mounted to preserve unfinished outlines. */
  active?: boolean
  /** Pan and zoom only, so touches during playback cannot move holds. */
  readOnly?: boolean
  /** False while the studio is hidden. Keys are then ignored, and an unfinished outline is kept. */
  active?: boolean
  /** Optional SVG overlay drawn above holds (e.g. avatar). */
  overlay?: (t: ViewTransform, image: Size) => ReactNode
  /** Eyedropper: click samples image color instead of selecting holds. */
  pickMode?: boolean
  onPickColor?: (rgb: { r: number; g: number; b: number }, n: { u: number; v: number }) => void
}

type Gesture =
  | { kind: 'move'; id: string; pointerId: number; start: Point; grab: Point; moved: boolean; session: string; prevSelected: string | null }
  /** `grab` is how far from the hold's edge the handle was grabbed, in px. */
  | { kind: 'resize'; id: string; pointerId: number; grab: number; session: string }
  | { kind: 'pan'; pointerId: number; start: Point; startView: ViewState; moved: boolean; deselectOnClick: boolean }
  | { kind: 'floor'; pointerId: number; session: string }
  /** Touch only: acts when the finger lifts, so a second finger or a drag can still turn it into a pinch or pan. */
  | { kind: 'tap'; pointerId: number; start: Point; action: 'outline' | 'pick' }
  | { kind: 'pinch'; ids: [number, number]; startView: ViewState; startMid: Point; startDist: number }

type HoldHandler = (e: ReactPointerEvent, hold: Hold) => void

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

/**
 * The hold a finger at `p` most likely means. Enlarged touch areas overlap, so
 * a hold drawn under the finger wins (the smallest, for holds on volumes),
 * then the one with the nearest edge.
 */
function nearestHold(holds: Hold[], t: ViewTransform, image: Size, p: Point): Hold | undefined {
  let best: { hold: Hold; inside: boolean; score: number } | undefined
  for (const hold of holds) {
    const r = Math.max(3, radiusToScreen(t, image, hold.radius))
    const d = distance(p, normalizedToScreen(t, image, hold))
    if (d > Math.max(r, TOUCH_RADIUS_PX)) continue
    const inside = d <= r
    const score = inside ? r : d - r
    if (!best || (inside && !best.inside) || (inside === best.inside && score < best.score)) best = { hold, inside, score }
  }
  return best?.hold
}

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
  tool: chosenTool,
  onToolChange,
  view,
  onViewChange,
  apply,
  cancelEdit,
  compact = false,
  active = true,
  readOnly = false,
  active = true,
  overlay,
  pickMode: pickRequested,
  onPickColor,
}: Props) {
  const tool = readOnly ? 'select' : chosenTool
  const pickMode = !!pickRequested && !readOnly
  const coarse = useMediaQuery(TOUCH_QUERY)
  const [containerRef, size] = useElementSize<HTMLDivElement>()
  const svgRef = useRef<SVGSVGElement>(null)
  const gesture = useRef<Gesture | null>(null)
  /** Fingers currently on the canvas. */
  const touches = useRef(new Map<number, Point>())
  const pressedHold = useRef(false)
  const [spaceDown, setSpaceDown] = useState(false)
  const [panning, setPanning] = useState(false)
  const [hover, setHover] = useState<Point | null>(null)
  const [draft, setDraft] = useState<{ u: number; v: number }[]>([])
  const image = route.image
  const t = viewTransform(size, image, view)
  /** The coordinates under the mouse, for editing on a desktop only. */
  const showReadout = !readOnly && !compact

  // Latest values for the native wheel listener.
  const latest = useRef({ view, size, image, onViewChange })
  useEffect(() => {
    latest.current = { view, size, image, onViewChange }
  })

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
    if (!active) return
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
    onToolChange('select')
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

  const addAt = useCallback(
    (p: Point, opts?: CommitOptions): string | null => {
      const imgPt = screenToImage(t, p)
      if (!isInsideImage(image, imgPt)) return null
      const n = imageToNormalized(image, imgPt)
      const hold = createHold({ ...n })
      apply((r) => addHold(r, hold), opts)
      onSelect(hold.id)
      return hold.id
    },
    [apply, image, onSelect, t],
  )

  /** Abandon the current gesture and take back anything it changed. */
  const cancelGesture = () => {
    const g = gesture.current
    gesture.current = null
    setPanning(false)
    if (g?.kind === 'move' || g?.kind === 'resize' || g?.kind === 'floor') cancelEdit(g.session)
    if (g?.kind === 'move') onSelect(g.prevSelected)
  }

  /** Runs before any hold or handle sees the touch, so a second finger never starts an edit. */
  const onPointerDownCapture = (e: ReactPointerEvent) => {
    if (!isTouch(e)) return
    // A primary touch is the first finger down. Forget any finger whose release was missed.
    if (e.isPrimary) touches.current.clear()
    touches.current.set(e.pointerId, localPoint(e))
    if (touches.current.size < 2) return
    e.stopPropagation()
    if (gesture.current?.kind === 'pinch') return
    cancelGesture()
    const [a, b] = [...touches.current].slice(-2)
    gesture.current = { kind: 'pinch', ids: [a[0], b[0]], startView: view, startMid: midpoint(a[1], b[1]), startDist: Math.max(1, distance(a[1], b[1])) }
    capture(e)
  }

  const startTap = (e: ReactPointerEvent, action: 'outline' | 'pick') => {
    gesture.current = { kind: 'tap', pointerId: e.pointerId, start: localPoint(e), action }
    capture(e)
  }

  const onHoldPointerDown = (e: ReactPointerEvent, pressed: Hold) => {
    if (e.button !== 0 || spaceDown || readOnly) return
    if (isTouch(e) && (tool === 'outline' || pickMode)) return // The background handles taps.
    pressedHold.current = true
    const hold = (isTouch(e) && nearestHold(route.holds, t, image, localPoint(e))) || pressed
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
    onSelect(hold.id)
    const p = localPoint(e)
    const imgPt = screenToImage(t, p)
    const center = normalizedToImage(image, hold)
    gesture.current = {
      kind: 'move',
      id: hold.id,
      pointerId: e.pointerId,
      start: p,
      grab: { x: imgPt.x - center.x, y: imgPt.y - center.y },
      moved: false,
      session: `move:${hold.id}:${++sessionCounter}`,
      prevSelected: selectedId,
    }
    capture(e)
  }

  const onHandlePointerDown = (e: ReactPointerEvent, hold: Hold) => {
    if (e.button !== 0) return
    e.stopPropagation()
    pressedHold.current = true
    const grab = distance(localPoint(e), normalizedToScreen(t, image, hold)) - radiusToScreen(t, image, hold.radius)
    gesture.current = { kind: 'resize', id: hold.id, pointerId: e.pointerId, grab, session: `resize:${hold.id}:${++sessionCounter}` }
    capture(e)
  }

  const onBackgroundPointerDown = (e: ReactPointerEvent) => {
    pressedHold.current = false
    const p = localPoint(e)
    if (isTouch(e) && (pickMode || tool === 'outline')) {
      startTap(e, pickMode ? 'pick' : 'outline')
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
    const wantsPan = e.button === 1 || spaceDown || (e.button === 0 && tool === 'select')
    if (e.button === 0 && tool === 'add' && !spaceDown) {
      // Add + the drag that follows share one undo step.
      const session = `add:${++sessionCounter}`
      const id = addAt(p, { coalesceKey: session, sticky: true })
      if (id) {
        const imgPt = screenToImage(t, p)
        const center = normalizedToImage(image, imageToNormalized(image, imgPt))
        gesture.current = {
          kind: 'move',
          id,
          pointerId: e.pointerId,
          start: p,
          grab: { x: imgPt.x - center.x, y: imgPt.y - center.y },
          moved: false,
          session,
          prevSelected: selectedId,
        }
        capture(e)
      }
      return
    }
    if (wantsPan) {
      e.preventDefault()
      gesture.current = { kind: 'pan', pointerId: e.pointerId, start: p, startView: view, moved: false, deselectOnClick: e.button === 0 && !spaceDown }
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
    if (g.pointerId !== e.pointerId) return
    // The canvas can turn read-only while a finger is still down.
    if (readOnly && g.kind !== 'pan') return
    if (g.kind === 'tap') {
      if (distance(p, g.start) < threshold) return
      gesture.current = { kind: 'pan', pointerId: e.pointerId, start: g.start, startView: view, moved: true, deselectOnClick: false }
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
      const hold = route.holds.find((h) => h.id === g.id)
      if (!hold) return
      const c = normalizedToScreen(t, image, hold)
      const radius = clamp(screenRadiusToNormalized(t, image, distance(p, c) - g.grab), MIN_HOLD_RADIUS, MAX_HOLD_RADIUS)
      apply((r) => updateHold(r, g.id, { radius }), { coalesceKey: g.session, sticky: true })
    } else if (g.kind === 'floor') {
      const ip = screenToImage(t, p)
      const n = imageToNormalized(image, ip)
      apply((r) => setWall(r, { floorV: clamp(n.v, 0.05, 0.98) }), { coalesceKey: g.session, sticky: true })
    }
  }

  const endGesture = (e: ReactPointerEvent) => {
    touches.current.delete(e.pointerId)
    const g = gesture.current
    if (!g) return
    if (g.kind === 'pinch') {
      // The finger still down does nothing until it lifts or another joins it.
      if (g.ids.includes(e.pointerId)) gesture.current = null
      return
    }
    if (g.pointerId !== e.pointerId) return
    gesture.current = null
    setPanning(false)
    if (g.kind === 'pan' && !g.moved && g.deselectOnClick) onSelect(null)
    if (g.kind === 'tap') {
      if (g.action === 'pick') void sampleColorAt(g.start)
      else addOutlinePoint(g.start)
    }
  }

  /** The system took the touch away, for example for an edge swipe or a call. */
  const onPointerCancel = (e: ReactPointerEvent) => {
    touches.current.delete(e.pointerId)
    const g = gesture.current
    if (!g) return
    if (g.kind === 'pinch' ? g.ids.includes(e.pointerId) : g.pointerId === e.pointerId) cancelGesture()
  }

  const onDoubleClick = (e: React.MouseEvent) => {
    // Pointer capture can retarget the click to the canvas, so also check what was pressed.
    if (readOnly || pickMode || pressedHold.current) return
    if (tool === 'select' && e.target === svgRef.current) addAt(localPoint(e))
  }

  const zoomBy = (factor: number) =>
    onViewChange(zoomAt(view, size, image, { x: size.width / 2, y: size.height / 2 }, factor))

  const imgW = image.width * t.scale
  const imgH = image.height * t.scale
  const cursor = panning ? 'grabbing' : spaceDown ? 'grab' : tool === 'add' ? 'crosshair' : 'default'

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
  const ordered = [...route.holds].sort((a, b) => Number(a.id === selectedId) - Number(b.id === selectedId))
  // With an adding tool, keep hold targets tight so a new hold can go next to an old one.
  const minHitRadius = coarse && tool === 'select' ? TOUCH_RADIUS_PX : 10
  const selectedHold = route.holds.find((h) => h.id === selectedId)

  const toolButtons = (
    <>
      <ToolButton active={tool === 'select'} onClick={() => onToolChange('select')} title="Select / move (V). Drag background to pan; double-click to add.">
        Select
      </ToolButton>
      <ToolButton active={tool === 'add'} onClick={() => onToolChange('add')} title="Add holds (A). Click to place a circle, drag to adjust.">
        + Circle
      </ToolButton>
      <ToolButton active={tool === 'outline'} onClick={() => onToolChange('outline')} title="Outline a hold (O). Click corners, then Enter or click the first point.">
        Outline
      </ToolButton>
    </>
  )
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
      <ToolButton onClick={() => onToolChange('select')} title="Discard this outline">
        Cancel
      </ToolButton>
    </div>
  )

  return (
    <div className="flex h-full w-full flex-col">
    {compact && !readOnly && (
      <div
        role="toolbar"
        aria-label="Photo tools"
        className="flex shrink-0 items-center gap-0.5 overflow-x-auto overscroll-x-contain border-b border-white/10 bg-stone-950/80 px-2 py-1 backdrop-blur-xl"
      >
        {toolButtons}
        <span className="flex-1" />
        {zoomButtons}
      </div>
    )}
    <div
      ref={containerRef}
      className="relative min-h-0 w-full flex-1 overflow-hidden bg-stone-900 select-none"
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
              {readOnly ? 'Tap Choose photo to add one' : compact ? 'Tap Done, then Choose photo' : 'Attach one from the toolbar'}
</p>
          </div>
        </>
      )}

      <svg
        ref={svgRef}
        className="absolute inset-0 h-full w-full touch-none"
        style={{ cursor: pickMode ? 'crosshair' : cursor }}
        onPointerDownCapture={onPointerDownCapture}
        onPointerDown={onBackgroundPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endGesture}
        onPointerCancel={onPointerCancel}
        onPointerLeave={() => setHover(null)}
        onDoubleClick={onDoubleClick}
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
            disabled={!!spaceDown || !!pickMode || readOnly}
            wideTarget={coarse && tool === 'select' && !readOnly}
            onDragStart={(pointerId, session) => {
              gesture.current = { kind: 'floor', pointerId, session }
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
            movable={!spaceDown && !readOnly}
            resizable={!readOnly && tool !== 'outline' && !pickMode}
            readOnly={readOnly}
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
      </svg>

      {/* Laid out with grid: src/social/social.css hides flex layers that sit directly in the canvas. */}
      {(readOnly || !compact) && (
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
      )}
      {!compact && !readOnly && (
        <>
          <div className="pointer-events-none absolute top-3 left-3 grid justify-items-start gap-2">
            <div role="toolbar" aria-label="Photo tools" className={`${GLASS} pointer-events-auto flex gap-0.5 p-0.5`}>
              {toolButtons}
            </div>
            {outlineBar}
          </div>
          <div data-testid="hold-legend" className="pointer-events-none absolute bottom-3 left-3">
            <div className={`${GLASS} flex flex-wrap gap-x-3 gap-y-1 px-3 py-2 text-xs`}>
              <Legend color={ROLE_COLORS.start} label="Start" />
              <Legend color={ROLE_COLORS.finish} label="Finish" />
              <Legend color={ROLE_COLORS.route} label="Route" />
              <Legend color={ROLE_COLORS['off-route']} label="Off route" dashed />
              <span className="text-stone-400">dotted = feet only · tick = facing</span>
            </div>
          </div>
        </>
      )}

      {compact && outlineBar && <div className="pointer-events-none absolute inset-x-2 bottom-2">{outlineBar}</div>}
      {(compact || coarse) && selectedHold && !readOnly && !pickMode && tool !== 'outline' && (
        <div className={`${GLASS} absolute right-3 bottom-3 border-rose-400/50! bg-rose-950/75! p-0.5`}>
          <ToolButton
            onClick={() => {
              apply((r) => removeHold(r, selectedHold.id))
              onSelect(null)
            }}
            title="Delete the selected hold"
          >
            Delete hold {selectedHold.label}
          </ToolButton>
        </div>
      )}
    </div>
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
  movable,
  resizable,
  readOnly,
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
  movable: boolean
  resizable: boolean
  readOnly: boolean
  onPress: HoldHandler
  onPressHandle: HoldHandler
}) {
  const t: ViewTransform = { scale, offsetX, offsetY }
  const c = normalizedToScreen(t, image, hold)
  const r = Math.max(3, radiusToScreen(t, image, hold.radius))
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
  // Off-route labels are only needed to match the hold list while editing.
  const showLabel = !offRoute || selected || !readOnly

  return (
    <g
      data-testid={`hold-${hold.id}`}
      data-role={role}
      onPointerDown={(e) => onPress(e, hold)}
      style={{ cursor: movable ? 'move' : undefined }}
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
      {selected && resizable && (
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
  onDragStart: (pointerId: number, session: string) => void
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
          onDragStart(e.pointerId, `floor:${++sessionCounter}`)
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
  active,
  onClick,
  title,
  label,
  disabled,
  children,
}: {
  active?: boolean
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
      aria-pressed={active}
      disabled={disabled}
      onClick={onClick}
      className={`min-h-11 min-w-11 shrink-0 rounded-[14px] px-2 text-sm font-semibold whitespace-nowrap disabled:opacity-40 md:px-3 ${
        active ? 'bg-amber-500 text-stone-950' : 'text-white hover:bg-white/10'
      }`}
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
