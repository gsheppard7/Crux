import { useEffect, useState } from 'react'
import { Button, MenuItem } from './form'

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

  // No backdrop-filter or transform here: either would trap the fixed menu inside the header.
  return (
    <header className="safe-header flex shrink-0 items-center gap-1 px-3 pb-2">
      <div className="min-w-0 flex-1 truncate px-1 text-lg font-bold tracking-tight text-white" title={name}>
        {name}
        {grade && <span className="text-base font-medium text-stone-400"> · {grade}</span>}
      </div>
      <Button variant="ghost" className="w-11 px-0! text-lg!" onClick={onUndo} disabled={!canUndo} aria-label="Undo">
        ↶
      </Button>
      <Button variant="ghost" className="w-11 px-0! text-lg!" onClick={onRedo} disabled={!canRedo} aria-label="Redo">
        ↷
      </Button>
      <Button onClick={onSave}>Save</Button>
      <button
        type="button"
        aria-label="More actions"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="grid h-11 w-11 shrink-0 place-items-center rounded-full text-lg font-bold text-stone-200 hover:bg-white/10"
      >
        ⋯
      </button>

      {open && (
        <>
          <div className="fixed inset-0 z-40" data-testid="menu-backdrop" onClick={() => setOpen(false)} />
          <div
            role="group"
            aria-label="More actions"
            className="safe-menu scroll-touch fixed z-50 w-72 max-w-[calc(100vw-1rem)] rounded-3xl border border-white/10 bg-stone-900/90 p-2 shadow-2xl backdrop-blur-2xl"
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

interface EditToggleProps {
  editing: boolean
  onEdit: () => void
  onDone: () => void
  /** Draw attention to Edit, because the photo scan needs help. */
  needsEdit?: boolean
}

/** Opens and closes the manual editor. One button, so keyboard focus stays on it. */
export function EditToggle({ editing, onEdit, onDone, needsEdit = false }: EditToggleProps) {
  return (
    <button type="button" className="studio-mode" data-strong={editing || needsEdit} onClick={editing ? onDone : onEdit}>
      {editing ? 'Done' : 'Edit'}
    </button>
  )
}

/** The phone's bottom bar: Edit or Done, and hiding the panel to see more of the photo. */
export function StepBar({
  panelOpen,
  onTogglePanel,
  ...toggle
}: EditToggleProps & {
  panelOpen: boolean
  onTogglePanel: () => void
}) {
  return (
    <nav aria-label="Studio controls">
      <EditToggle {...toggle} />
      <button type="button" aria-expanded={panelOpen} aria-label={panelOpen ? 'Hide panel' : 'Show panel'} onClick={onTogglePanel}>
        {panelOpen ? '▾' : '▴'}
      </button>
    </nav>
  )
}
