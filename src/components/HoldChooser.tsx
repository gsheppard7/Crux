import { useEffect, useRef } from 'react'
import type { Point, Size } from '../model/coords'
import type { Hold, Route } from '../model/schema'
import { HOLD_TYPE_LABELS } from '../ui/theme'
import { diameterCm, holdName, placeChooser } from './holdHits'

/** Keys that edit the open hold elsewhere in the studio. They must not reach it while another hold is highlighted. */
const HOLD_KEYS = /^(Delete|Backspace|[sfr[\]])$/i

const isTyping = (target: EventTarget | null) =>
  target instanceof HTMLElement && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName))

/**
 * Let the rest of this press, up to and including its click, change nothing.
 * It outlives the chooser, which is gone before the click arrives. If no click
 * comes, as after a drag, the next press or key ends it.
 */
function ignorePress(pressed: Element) {
  const ignored = ['touchstart', 'mousedown', 'click']
  const ends = ['pointerdown', 'pointercancel', 'keydown']
  const stop = () => {
    for (const type of ignored) window.removeEventListener(type, ignore, true)
    for (const type of ends) window.removeEventListener(type, stop, true)
  }
  const ignore = (e: Event) => {
    if (e.target instanceof Node && (pressed.contains(e.target) || e.target.contains(pressed))) {
      e.preventDefault()
      e.stopPropagation()
    }
    if (e.type === 'click') stop()
  }
  // Not passive, because a slider already moves on the touch itself.
  for (const type of ignored) window.addEventListener(type, ignore, { capture: true, passive: false })
  for (const type of ends) window.addEventListener(type, stop, true)
}

/**
 * Asks which of several overlapping holds a tap meant. The focused one is
 * highlighted on the photo by the canvas, and nothing changes until one is chosen.
 */
export function HoldChooser({
  route,
  holds,
  focusedId,
  at,
  bounds,
  title,
  onFocus,
  onChoose,
  onDismiss,
}: {
  route: Route
  /** Most likely first. */
  holds: Hold[]
  focusedId: string
  /** Where the tap was, in px inside `bounds`. */
  at: Point
  bounds: Size
  title: string
  onFocus: (id: string) => void
  onChoose: (id: string) => void
  onDismiss: () => void
}) {
  const root = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const choices = root.current?.querySelectorAll<HTMLElement>('[data-choice]') ?? []
    const choice = [...choices].find((el) => el.dataset.choice === focusedId)
    choice?.focus({ preventScroll: true })
    choice?.scrollIntoView?.({ block: 'nearest' })
  }, [focusedId])

  // On the window and before other listeners, so it also works if the focus is still elsewhere.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return
      const inside = e.target instanceof Node && root.current?.contains(e.target)
      if (!inside && isTyping(e.target)) return
      const claim = () => {
        e.preventDefault()
        e.stopPropagation()
      }
      const focus = (index: number) => {
        claim()
        onFocus(holds[(index + holds.length) % holds.length].id)
      }
      const index = holds.findIndex((h) => h.id === focusedId)
      if (e.key === 'Escape') {
        claim()
        onDismiss()
      } else if (e.key === 'ArrowDown' || e.key === 'ArrowRight') focus(index + 1)
      else if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') focus(index - 1)
      else if (e.key === 'Home') focus(0)
      else if (e.key === 'End') focus(holds.length - 1)
      else if (HOLD_KEYS.test(e.key)) claim()
      // The canvas uses Space to pan, which would keep it from pressing the button.
      else if (inside && e.key === ' ') e.stopPropagation()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [holds, focusedId, onFocus, onDismiss])

  // A sheet's controls change its own hold, so a press there only closes this while another one is highlighted.
  // The canvas closes this itself, because there the press must not count as a tap.
  useEffect(() => {
    const onElsewhere = (e: Event) => {
      if (!(e.target instanceof Element) || root.current?.contains(e.target) || e.target.closest('.hold-canvas')) return
      const inSheet = e.target.closest('[role=dialog]') !== null
      if (e.type === 'click') {
        // Only without a press before it, as from a screen reader. Undo and the step buttons still work.
        if (!inSheet) return
        e.preventDefault()
        e.stopPropagation()
      } else if (e.type === 'pointerdown' && inSheet) ignorePress(e.target)
      onDismiss()
    }
    const types = ['pointerdown', 'focusin', 'click']
    for (const type of types) window.addEventListener(type, onElsewhere, true)
    return () => {
      for (const type of types) window.removeEventListener(type, onElsewhere, true)
    }
  }, [onDismiss])

  // The canvas zooms on every wheel event inside it.
  useEffect(() => {
    const el = root.current
    const keep = (e: WheelEvent) => e.stopPropagation()
    el?.addEventListener('wheel', keep)
    return () => el?.removeEventListener('wheel', keep)
  }, [])

  const largest = Math.max(...holds.map((h) => h.radius))
  return (
    <div ref={root} role="menu" aria-label={title} className="hold-chooser" style={placeChooser(at, bounds, holds.length)}>
      <div className="hold-chooser-head" role="none">
        <strong>{title}</strong>
        <button type="button" role="menuitem" aria-label="Cancel, change nothing" onClick={onDismiss}>
          ✕
        </button>
      </div>
      {holds.map((hold, i) => {
        const type = HOLD_TYPE_LABELS[hold.type]
        const cm = diameterCm(route, hold)
        const dot = Math.max(6, (24 * hold.radius) / largest)
        return (
          <button
            key={hold.id}
            type="button"
            role="menuitem"
            data-choice={hold.id}
            data-focused={hold.id === focusedId || undefined}
            aria-label={`${holdName(hold)}, ${type}, about ${cm} cm across, ${i + 1} of ${holds.length}`}
            onFocus={() => onFocus(hold.id)}
            onPointerEnter={(e) => e.pointerType === 'mouse' && onFocus(hold.id)}
            // Highlights the hold while the finger is down. Sliding off the row cancels.
            onPointerDown={() => onFocus(hold.id)}
            onClick={() => onChoose(hold.id)}
          >
            <span className="hold-chooser-size" aria-hidden="true">
              <span style={{ width: dot, height: dot }} />
            </span>
            <span className="hold-chooser-name">{holdName(hold)}</span>
            <small>
              {type} · {cm} cm
            </small>
          </button>
        )
      })}
    </div>
  )
}
