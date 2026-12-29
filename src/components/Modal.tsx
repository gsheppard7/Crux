import { useEffect, useRef, type ReactNode } from 'react'

/** A bottom sheet on phones, a centered card on wider screens. Only the body scrolls. */
export function Modal({
  title,
  onClose,
  children,
  footer,
}: {
  title: string
  onClose: () => void
  children: ReactNode
  footer?: ReactNode
}) {
  const overlay = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation()
        onClose()
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [onClose])

  // The iOS keyboard covers the page without changing dvh, so size the overlay to the visible part.
  useEffect(() => {
    const viewport = window.visualViewport
    const el = overlay.current
    if (!viewport || !el) return
    const fit = () => {
      if (viewport.scale > 1.01) return // Zoomed in by the user, not resized by a keyboard.
      el.style.setProperty('--viewport-top', `${viewport.offsetTop}px`)
      el.style.setProperty('--viewport-height', `${viewport.height}px`)
    }
    const onResize = () => {
      fit()
      const focused = document.activeElement
      if (focused && el.contains(focused) && focused.matches('input, textarea, select')) focused.scrollIntoView?.({ block: 'nearest' })
    }
    fit()
    viewport.addEventListener('resize', onResize)
    viewport.addEventListener('scroll', fit)
    return () => {
      viewport.removeEventListener('resize', onResize)
      viewport.removeEventListener('scroll', fit)
    }
  }, [])

  return (
    <div ref={overlay} className="sheet-overlay" data-testid="modal-overlay" onMouseDown={onClose}>
      <div role="dialog" aria-modal="true" aria-label={title} className="sheet" onMouseDown={(e) => e.stopPropagation()}>
        <div className="flex shrink-0 items-center justify-between gap-3 py-2 pr-3 pl-5">
          <h2 className="min-w-0 text-xl font-bold tracking-tight text-white">{title}</h2>
          <button
            type="button"
            onClick={onClose}
            className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-white/10 text-stone-200 hover:bg-white/20"
            aria-label="Close"
          >
            ✕
          </button>
        </div>
        <div className="sheet-body scroll-touch space-y-4 px-5 pt-2 pb-5 text-sm text-stone-300" data-testid="modal-body">
          {children}
        </div>
        {footer && (
          <div className="flex shrink-0 flex-wrap justify-end gap-2 border-t border-white/10 px-5 py-3" data-testid="modal-footer">
            {footer}
          </div>
        )}
      </div>
    </div>
  )
}
