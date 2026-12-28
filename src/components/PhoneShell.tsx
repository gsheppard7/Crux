import { useEffect, useState } from 'react'
import { Button, MenuItem } from './form'

export type PhoneStep = 'photo' | 'holds' | 'beta'
const STEPS: { id: PhoneStep; label: string }[] = [
  { id: 'photo', label: 'Photo' },
  { id: 'holds', label: 'Edit' },
  { id: 'beta', label: 'Beta' },
]

interface HeaderProps {
  name: string
  grade: string
  canUndo: boolean
  canRedo: boolean
  onUndo: () => void
  onRedo: () => void
  onSave: () => void
  menu: { title: string; detail?: string; disabled?: boolean; onClick: () => void }[]
}

export function PhoneHeader({ name, grade, canUndo, canRedo, onUndo, onRedo, onSave, menu }: HeaderProps) {
  const [open, setOpen] = useState(false)

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.stopPropagation()
      setOpen(false)
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [open])

  return (
    <header className="safe-header flex shrink-0 items-center gap-1 border-b border-stone-800 bg-stone-900 px-2 pb-2">
      <div className="min-w-0 flex-1 truncate px-1 text-sm font-bold" title={name}>
        {name}
        {grade && <span className="font-normal text-stone-400"> · {grade}</span>}
      </div>
      <Button variant="ghost" onClick={onUndo} disabled={!canUndo} aria-label="Undo">
        ↶
      </Button>
      <Button variant="ghost" onClick={onRedo} disabled={!canRedo} aria-label="Redo">
        ↷
      </Button>
      <Button onClick={onSave}>Save</Button>
      <button
        type="button"
        aria-label="More actions"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="rounded-md text-lg font-bold text-stone-200 hover:bg-stone-800"
      >
        ⋯
      </button>

      {open && (
        <>
          <div className="fixed inset-0 z-40" data-testid="menu-backdrop" onClick={() => setOpen(false)} />
          <div
            role="group"
            aria-label="More actions"
            className="safe-menu fixed z-50 w-64 overflow-y-auto overscroll-contain rounded-lg border border-stone-700 bg-stone-900 p-1 shadow-xl"
          >
            {menu.map((item) => (
              <MenuItem
                key={item.title}
                title={item.title}
                detail={item.detail}
                disabled={item.disabled}
                onClick={() => {
                  setOpen(false)
                  item.onClick()
                }}
              />
            ))}

          </div>
        </>
      )}
    </header>
  )
}

export function StepBar({
  step,
  onStep,
  panelOpen,
  onTogglePanel,
}: {
  step: PhoneStep
  onStep: (step: PhoneStep) => void
  panelOpen: boolean
  onTogglePanel: () => void
}) {
  return (
    <nav aria-label="Steps" className="editor-steps shrink-0 border-t border-stone-800 bg-stone-900">
      <div className="flex gap-1 p-1">
        {STEPS.map((s) => (
          <button
            key={s.id}
            type="button"
            aria-current={s.id === step ? 'step' : undefined}
            onClick={() => onStep(s.id)}
            className={`flex-1 rounded-md text-sm font-semibold ${s.id === step ? 'bg-amber-500 text-stone-950' : 'text-stone-300 hover:bg-stone-800'}`}
          >
            {s.label}
          </button>
        ))}
        <button
          type="button"
          aria-expanded={panelOpen}
          aria-label={panelOpen ? 'Hide panel' : 'Show panel'}
          onClick={onTogglePanel}
          className="rounded-md text-stone-300 hover:bg-stone-800"
        >
          {panelOpen ? '▾' : '▴'}
        </button>
      </div>
    </nav>
  )
}
