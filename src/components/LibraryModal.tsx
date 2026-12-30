import { useEffect, useState, type ReactNode } from 'react'
import type { Route } from '../model/schema'
import { isDraft, listClimbs, type ClimbMeta, type DraftProgress } from '../lib/library'
import { openSample, sampleRoutes } from '../samples/sampleRoutes'
import { Modal } from './Modal'
import { Button } from './form'

function formatRelativeDate(iso: string, now = Date.now()): string {
  const t = Date.parse(iso)
  if (!Number.isFinite(t)) return iso
  const sec = Math.round((now - t) / 1000)
  if (sec < 45) return 'just now'
  if (sec < 3600) return `${Math.floor(sec / 60)}m ago`
  if (sec < 86400) return `${Math.floor(sec / 3600)}h ago`
  if (sec < 86400 * 14) return `${Math.floor(sec / 86400)}d ago`
  return new Date(t).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' })
}

function formatAngle(deg: number): string {
  if (deg === 0) return 'vertical'
  if (deg > 0) return `${deg}° overhang`
  return `${Math.abs(deg)}° slab`
}

export type LibrarySection = 'drafts' | 'climbs' | 'samples'
const sectionId = (section: LibrarySection) => `library-${section}`

interface LibraryModalProps {
  open: boolean
  onClose: () => void
  /** Open a saved climb or draft. The parent decides, because it may hold edits newer than the saved copy. */
  onOpenClimb: (id: string) => Promise<void>
  onLoadSample: (route: Route, message: string) => void
  onDelete: (id: string) => void | Promise<void>
  /** The section to scroll to when the library opens. Default is the top. */
  initialSection?: LibrarySection
}

export function LibraryModal({ open, ...props }: LibraryModalProps) {
  // Mounted anew each time, so it never shows an old list.
  return open ? <Library {...props} /> : null
}

function Library({ onClose, onOpenClimb, onLoadSample, onDelete, initialSection }: Omit<LibraryModalProps, 'open'>) {
  /** Null until the library has been read. */
  const [saved, setSaved] = useState<ClimbMeta[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busyId, setBusyId] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    listClimbs()
      .then((rows) => {
        if (!cancelled) setSaved(rows)
      })
      .catch((e) => {
        if (!cancelled) setError((e as Error).message || 'Could not read the climb library.')
      })
    return () => {
      cancelled = true
    }
  }, [])

  // Once the lists have their full height.
  const loaded = saved !== null
  useEffect(() => {
    if (loaded && initialSection) document.getElementById(sectionId(initialSection))?.scrollIntoView?.({ block: 'start' })
  }, [loaded, initialSection])

  const run = async (id: string, action: () => void | Promise<void>, failure: string) => {
    setBusyId(id)
    try {
      await action()
    } catch (e) {
      setError((e as Error).message || failure)
    } finally {
      setBusyId(null)
    }
  }
  const rowProps = (c: ClimbMeta) => ({
    climb: c,
    busy: busyId === c.id,
    onOpen: () =>
      void run(
        c.id,
        async () => {
          await onOpenClimb(c.id)
          onClose()
        },
        'Could not load climb.',
      ),
    onDelete: () =>
      void run(
        c.id,
        async () => {
          await onDelete(c.id)
          setSaved((prev) => prev?.filter((x) => x.id !== c.id) ?? null)
        },
        'Could not delete climb.',
      ),
  })
  const drafts = saved?.filter(isDraft) ?? []
  const climbs = saved?.filter((c) => !isDraft(c)) ?? []
  const emptyText = (text: string) => <p className="text-sm text-stone-500">{loaded ? text : error ? 'Not available.' : 'Loading…'}</p>

  return (
    <Modal title="Climb library" onClose={onClose}>
      {error && <p className="rounded-md border border-rose-900 bg-rose-950/60 px-3 py-2 text-rose-200">{error}</p>}

      <section id={sectionId('drafts')} className="space-y-2">
        <h3 className="text-base font-semibold text-white">Drafts</h3>
        {drafts.length === 0 ? (
          emptyText('No drafts. A climb you have not posted yet is kept here.')
        ) : (
          <ul className="space-y-1.5" aria-label="Drafts">
            {drafts.map((c) => (
              <ClimbRow key={c.id} {...rowProps(c)} detail={formatRelativeDate(c.updatedAt)}>
                {c.progress && <ProgressChips progress={c.progress} />}
              </ClimbRow>
            ))}
          </ul>
        )}
      </section>

      <section id={sectionId('climbs')} className="space-y-2 border-t border-white/10 pt-4">
        <h3 className="text-base font-semibold text-white">Climbs</h3>
        {climbs.length === 0 ? (
          emptyText('No saved climbs yet. Export or save a route to keep it here.')
        ) : (
          <ul className="space-y-1.5" aria-label="Saved climbs">
            {climbs.map((c) => (
              <ClimbRow
                key={c.id}
                {...rowProps(c)}
                detail={`${c.holdCount} hold${c.holdCount === 1 ? '' : 's'} · ${formatAngle(c.angleDeg)} · ${formatRelativeDate(c.updatedAt)}`}
              />
            ))}
          </ul>
        )}
      </section>

      <section id={sectionId('samples')} className="space-y-2 border-t border-white/10 pt-4">
        <h3 className="text-base font-semibold text-white">Samples</h3>
        <ul className="space-y-1" aria-label="Sample routes">
          {sampleRoutes.map((s) => (
            <li key={s.id} className="flex items-center justify-between gap-3 rounded-3xl bg-white/5 py-2 pr-2 pl-4">
              <div className="min-w-0">
                <span className="font-medium text-stone-100">{s.name}</span>
                <span className="ml-2 text-amber-400/90">{s.grade}</span>
              </div>
              <Button
                onClick={() => {
                  const route = openSample(s)
                  onLoadSample(route, `Loaded sample “${route.name}”`)
                  onClose()
                }}
              >
                Open
              </Button>
            </li>
          ))}
        </ul>
      </section>
    </Modal>
  )
}

function ClimbRow({
  climb,
  busy,
  detail,
  onOpen,
  onDelete,
  children,
}: {
  climb: ClimbMeta
  busy: boolean
  detail: string
  onOpen: () => void
  onDelete: () => void
  children?: ReactNode
}) {
  return (
    <li className="flex flex-wrap items-center gap-3 rounded-3xl bg-white/5 p-3">
      {climb.thumbDataUrl ? (
        <img src={climb.thumbDataUrl} alt="" className="h-20 w-15 shrink-0 rounded-2xl object-cover" />
      ) : (
        <div className="flex h-20 w-15 shrink-0 items-center justify-center rounded-2xl bg-white/5 text-stone-500">—</div>
      )}
      <div className="min-w-0 flex-1">
        <div className="truncate font-medium text-stone-100">
          {climb.name || 'Untitled route'}
          {climb.grade ? <span className="ml-2 text-amber-400/90">{climb.grade}</span> : null}
        </div>
        <div className="mt-0.5 text-xs text-stone-400">{detail}</div>
      </div>
      <div className="flex shrink-0 flex-col gap-1 sm:flex-row">
        <Button variant="primary" disabled={busy} onClick={onOpen}>
          Open
        </Button>
        <Button variant="danger" disabled={busy} onClick={onDelete}>
          Delete
        </Button>
      </div>
      {children}
    </li>
  )
}

const CHIPS = [
  ['holds', 'Holds'],
  ['size', 'Size'],
  ['beta', 'Beta'],
  ['video', 'Video'],
] as const satisfies readonly (readonly [keyof DraftProgress, string])[]

/** What is done and what is left, on its own line under the row. */
function ProgressChips({ progress }: { progress: DraftProgress }) {
  return (
    <div role="group" aria-label="Progress" className="flex basis-full flex-wrap gap-1.5 text-xs font-medium">
      {CHIPS.map(([key, label]) => (
        <span
          key={key}
          aria-label={`${label}: ${progress[key] ? 'done' : 'not done'}`}
          role="img"
          className={`rounded-full px-2.5 py-1 ${progress[key] ? 'bg-white/15 text-stone-100' : 'border border-white/10 text-stone-500'}`}
        >
          {progress[key] ? '✓ ' : ''}
          {label}
        </span>
      ))}
      {progress.ready && <span className="rounded-full bg-amber-500 px-2.5 py-1 text-stone-950">Ready to post</span>}
    </div>
  )
}
