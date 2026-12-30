import type { ReactNode } from 'react'
import { Button } from './form'

interface HeaderProps {
  /** The route chip. */
  children: ReactNode
  canUndo: boolean
  canRedo: boolean
  onUndo: () => void
  onRedo: () => void
  moreOpen: boolean
  onMore: () => void
}

/** The studio's top bar on phones. It is the same in every step. */
export function PhoneHeader({ children, canUndo, canRedo, onUndo, onRedo, moreOpen, onMore }: HeaderProps) {
  return (
    <header className="studio-header">
      <div className="flex min-w-0 flex-1">{children}</div>
      <Button variant="ghost" className="w-11 px-0! text-lg!" onClick={onUndo} disabled={!canUndo} aria-label="Undo">
        ↶
      </Button>
      <Button variant="ghost" className="w-11 px-0! text-lg!" onClick={onRedo} disabled={!canRedo} aria-label="Redo">
        ↷
      </Button>
      <button
        type="button"
        aria-label="More actions"
        aria-expanded={moreOpen}
        onClick={onMore}
        className="grid h-11 w-11 shrink-0 place-items-center rounded-full text-lg font-bold text-stone-200 hover:bg-white/10"
      >
        ⋯
      </button>
    </header>
  )
}
