import { useEffect, useState } from 'react'
import { Button, inputClass } from '../components/form'
import { Modal } from '../components/Modal'

/** A route of the open photo. */
export interface PhotoRoute {
  id: string
  name: string
  grade: string
}

/** Shows which route is open. Tapping it lists the others on the same photo. */
export function RouteChip({ name, grade, onOpen }: { name: string; grade: string; onOpen: () => void }) {
  return (
    <button
      type="button"
      aria-label={`Routes on this photo: ${name}`}
      aria-haspopup="dialog"
      onClick={onOpen}
      className="flex h-11 max-w-full min-w-11 items-center gap-1.5 rounded-full border border-white/10 bg-white/5 px-3.5 text-[15px] font-bold tracking-tight text-white hover:bg-white/10"
    >
      <span className="min-w-0 truncate" title={name}>
        {name}
        {grade && <span className="font-medium text-stone-400"> · {grade}</span>}
      </span>
      <span aria-hidden="true" className="shrink-0 text-xs text-stone-400">
        ▾
      </span>
    </button>
  )
}

interface Props {
  openId: string
  /** The open route's name as it is now. */
  name: string
  onRename: (name: string) => void
  /** Reads the routes of this photo. It must always include the open one. */
  listRoutes: () => Promise<PhotoRoute[]>
  onCreate: () => Promise<void>
  onSwitch: (id: string) => Promise<void>
  onDuplicate: () => Promise<void>
  onDelete: (id: string) => Promise<void>
  onChoosePhoto: () => void
  onClose: () => void
}

/** Several routes can share one photo and its holds. None of these actions reads or scans the photo again. */
export function RouteSwitcher({ openId, name, onRename, listRoutes, onCreate, onSwitch, onDuplicate, onDelete, onChoosePhoto, onClose }: Props) {
  /** Null until the library has been read. */
  const [routes, setRoutes] = useState<PhotoRoute[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  /** The route whose Delete button was tapped once. */
  const [confirming, setConfirming] = useState<string | null>(null)
  /** Goes up after a deletion, to read the list again. */
  const [version, setVersion] = useState(0)

  useEffect(() => {
    let cancelled = false
    listRoutes()
      .then((rows) => {
        if (!cancelled) setRoutes(rows)
      })
      .catch((e: Error | null) => {
        if (!cancelled) setError(e?.message || 'Could not read the routes of this photo.')
      })
    return () => {
      cancelled = true
    }
    // Read once each time the sheet opens. Renaming the open route does not need another read.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [version])

  const run = async (action: () => Promise<void>, close: boolean) => {
    setBusy(true)
    setError(null)
    setConfirming(null)
    try {
      await action()
      if (close) onClose()
      else setVersion((n) => n + 1)
    } catch (e) {
      setError((e as Error | null)?.message || 'That did not work. Try again.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal
      title="Routes on this photo"
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" disabled={busy} onClick={onChoosePhoto}>
            Another photo
          </Button>
          <Button disabled={busy} onClick={() => void run(onDuplicate, true)}>
            Duplicate
          </Button>
          <Button variant="primary" disabled={busy} onClick={() => void run(onCreate, true)}>
            New route
          </Button>
        </>
      }
    >
      {error && (
        <p role="alert" className="rounded-2xl bg-rose-500/15 px-3.5 py-2.5 text-rose-100">
          {error}
        </p>
      )}
      <label className="block space-y-1.5">
        <span className="block text-[13px] font-medium text-stone-300">Name of the open route</span>
        <input type="text" className={inputClass} value={name} maxLength={120} onChange={(e) => onRename(e.target.value)} />
      </label>
      {routes === null && !error && <p className="text-stone-400">Loading…</p>}
      {routes && (
        <ul aria-label="Routes on this photo" className="space-y-1.5">
          {routes.map((r) => {
            const open = r.id === openId
            const shownName = (open ? name : r.name) || 'Untitled route'
            return (
              <li key={r.id} className={`flex items-center gap-2 rounded-2xl p-1.5 ${open ? 'bg-amber-500/15 ring-1 ring-amber-500/50' : 'bg-white/5'}`}>
                <button
                  type="button"
                  aria-label={`Open ${shownName}`}
                  aria-current={open || undefined}
                  disabled={busy}
                  onClick={() => (open ? onClose() : void run(() => onSwitch(r.id), true))}
                  className="min-h-11 min-w-0 flex-1 rounded-xl px-2.5 text-left font-medium text-white"
                >
                  <span className="block truncate">
                    {shownName}
                    {r.grade && <span className="text-stone-400"> · {r.grade}</span>}
                  </span>
                  {open && <span className="block text-xs text-stone-400">Open now</span>}
                </button>
                <Button
                  variant={confirming === r.id ? 'danger' : 'ghost'}
                  disabled={busy}
                  aria-label={confirming === r.id ? `Really delete ${shownName}` : `Delete ${shownName}`}
                  onClick={() => (confirming === r.id ? void run(() => onDelete(r.id), false) : setConfirming(r.id))}
                >
                  {confirming === r.id ? 'Delete it?' : 'Delete'}
                </Button>
              </li>
            )
          })}
        </ul>
      )}
      <p className="text-xs text-stone-500">Routes share the photo and its holds. Each has its own start, finish, beta, name and grade. Deleting a route cannot be undone.</p>
    </Modal>
  )
}
