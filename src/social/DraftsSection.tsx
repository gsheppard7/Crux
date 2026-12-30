import { useEffect, useState } from 'react'
import { isDraft, listClimbs, onLibraryChange, type ClimbMeta, type DraftProgress } from '../lib/library'
import { Icon } from './Icon'

const CHIPS = [
  ['holds', 'Holds'],
  ['size', 'Size'],
  ['beta', 'Beta'],
  ['video', 'Video'],
] as const satisfies readonly (readonly [keyof DraftProgress, string])[]

/** The climbs on this device that are not posted yet, newest first. Shows nothing if there are none. */
export function DraftsSection({ onOpen }: { onOpen: (id: string) => void }) {
  const [drafts, setDrafts] = useState<ClimbMeta[]>([])
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    let live = true
    let latest = 0
    const load = () => {
      const n = ++latest
      // Reads can finish out of order.
      const current = () => live && n === latest
      listClimbs().then(
        (climbs) => {
          if (!current()) return
          setDrafts(climbs.filter(isDraft))
          setFailed(false)
        },
        () => {
          if (current()) setFailed(true)
        },
      )
    }
    load()
    // The studio saves a moment after an edit, which can be after this page has opened.
    const stop = onLibraryChange(load)
    return () => {
      live = false
      stop()
    }
  }, [attempt])

  if (!failed && drafts.length === 0) return null
  return (
    <section className="drafts" aria-labelledby="drafts-title">
      <h2 id="drafts-title">Drafts</h2>
      {failed && (
        <div className="line">
          <p className="problem" role="alert">
            Your drafts could not be read.
          </p>
          <button className="soft" onClick={() => setAttempt(attempt + 1)}>
            Try again
          </button>
        </div>
      )}
      <ul>
        {drafts.map(({ id, name, thumbDataUrl, progress }) => (
          <li key={id}>
            <button className="identity" aria-label={`Open draft ${name || 'Untitled route'}`} aria-describedby={progress && `draft-${id}`} onClick={() => onOpen(id)}>
              <span className="thumb">{thumbDataUrl ? <img src={thumbDataUrl} alt="" /> : <Icon name="Climb" />}</span>
              <span>
                {name || 'Untitled route'}
                {progress && (
                  <span className="chips" id={`draft-${id}`}>
                    {CHIPS.map(([key, label]) => (
                      <span key={key} role="img" aria-label={`${label}: ${progress[key] ? 'done' : 'not done'}`} className={progress[key] ? 'done' : undefined}>
                        {label}
                      </span>
                    ))}
                    {progress.ready && <span className="ready">Ready to post</span>}
                  </span>
                )}
              </span>
              <Icon name="arrow" />
            </button>
          </li>
        ))}
      </ul>
    </section>
  )
}
