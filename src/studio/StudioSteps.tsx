import type { ReactNode } from 'react'
import type { StudioStep } from '../model/schema'

const STEPS: { step: StudioStep; label: string }[] = [
  { step: 'holds', label: 'Holds' },
  { step: 'size', label: 'Size' },
  { step: 'beta', label: 'Beta' },
  { step: 'post', label: 'Post' },
]

/** The four steps of a climb. Any of them can be opened at any time. */
export function StepTabs({ step, onStep }: { step: StudioStep; onStep: (step: StudioStep) => void }) {
  return (
    <nav aria-label="Studio steps" className="studio-steps">
      {STEPS.map((s, i) => (
        <button key={s.step} type="button" aria-current={s.step === step ? 'step' : undefined} onClick={() => onStep(s.step)}>
          <span aria-hidden="true">{i + 1}</span>
          {s.label}
        </button>
      ))}
    </nav>
  )
}

/** The row with the current step's own controls. */
export function StepBar({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div role="toolbar" aria-label={label} className="studio-controls">
      {children}
    </div>
  )
}

/**
 * A short sheet over the photo's lower edge. It leaves the photo's size alone,
 * and the photo above it still takes touches, so it is not modal.
 */
export function StudioSheet({
  title,
  hidden = false,
  onClose,
  children,
}: {
  title: string
  /** Hidden sheets stay in the page, so what was typed or chosen in them is kept. */
  hidden?: boolean
  onClose?: () => void
  children: ReactNode
}) {
  return (
    <section role="dialog" aria-label={title} hidden={hidden} className="studio-panel">
      <div className="studio-panel-head">
        <h2>{title}</h2>
        {onClose && (
          <button type="button" aria-label={`Close ${title}`} onClick={onClose}>
            ✕
          </button>
        )}
      </div>
      <div className="inspector">{children}</div>
    </section>
  )
}

export function BarButton({
  children,
  onClick,
  label,
  disabled,
  pressed,
  expanded,
  primary,
}: {
  children: ReactNode
  onClick: () => void
  /** Accessible name, when the text alone is too short to be clear. */
  label?: string
  disabled?: boolean
  pressed?: boolean
  expanded?: boolean
  primary?: boolean
}) {
  return (
    <button
      type="button"
      aria-label={label}
      aria-pressed={pressed}
      aria-expanded={expanded}
      disabled={disabled}
      data-primary={primary || undefined}
      onClick={onClick}
    >
      {children}
    </button>
  )
}
