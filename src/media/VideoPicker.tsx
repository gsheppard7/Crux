import { useEffect, useRef, useState, type ChangeEvent } from 'react'
import { Icon } from '../social/Icon'
import type { VideoRef } from './videoRef'
import { deleteVideo, loadVideo, saveVideo, VideoError } from './videoStore'

/** For example "0:12 · 24 MB". */
function describe({ durationS, size }: VideoRef): string {
  const mb = `${Math.max(1, Math.round(size / 1024 / 1024))} MB`
  if (durationS === null) return mb
  const seconds = Math.round(durationS)
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')} · ${mb}`
}

function Thumbnail({ video }: { video: VideoRef }) {
  const [poster, setPoster] = useState('')
  const [missing, setMissing] = useState(false)

  useEffect(() => {
    let live = true
    let url = ''
    loadVideo(video.id)
      .then((found) => {
        if (!live) return
        if (!found) setMissing(true)
        else if (found.poster) setPoster((url = URL.createObjectURL(found.poster)))
      })
      .catch(() => {}) // The placeholder stays.
    return () => {
      live = false
      if (url) URL.revokeObjectURL(url)
    }
  }, [video.id])

  return (
    <div className="line clip">
      <span className="thumb">{poster ? <img src={poster} alt="Video thumbnail" /> : <Icon name="Video" />}</span>
      <span className="clip-text">
        {video.name || 'Climb video'}
        <small>{missing ? 'This video is no longer on this device. Replace or remove it.' : describe(video)}</small>
      </span>
    </div>
  )
}

/**
 * Pick, record, replace or remove the video of a climb. A video is saved before
 * `onChange` is called, so a failure leaves the earlier one in place. Replaced
 * and removed videos stay stored, because a post or draft may still use them.
 */
export function VideoPicker({
  video,
  onChange,
  onBusyChange,
}: {
  video: VideoRef | null
  onChange: (video: VideoRef | null) => void
  onBusyChange?: (busy: boolean) => void
}) {
  const library = useRef<HTMLInputElement>(null)
  const camera = useRef<HTMLInputElement>(null)
  const live = useRef(true)
  /** Saving takes a while, so report to the current callback and not the one from when the file was picked. */
  const report = useRef(onChange)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    report.current = onChange
  }, [onChange])
  useEffect(() => {
    live.current = true
    return () => {
      live.current = false
    }
  }, [])

  async function take(file: File) {
    setError('')
    setBusy(true)
    onBusyChange?.(true)
    try {
      const saved = await saveVideo(file)
      if (live.current) report.current(saved)
      else await deleteVideo(saved.id) // Closed while saving, so nothing refers to it.
    } catch (e) {
      setError(e instanceof VideoError ? e.message : 'Unable to save this video. Try again.')
    }
    setBusy(false)
    onBusyChange?.(false)
  }

  function pick(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    if (file) void take(file)
    e.target.value = ''
  }

  return (
    <section className="video-picker" aria-label="Climb video" aria-busy={busy}>
      <input ref={library} type="file" accept="video/*" aria-label="Video file" hidden onChange={pick} />
      <input ref={camera} type="file" accept="video/*" capture="environment" aria-label="Video recording" hidden onChange={pick} />
      {video && <Thumbnail key={video.id} video={video} />}
      <div className="line">
        <button type="button" className="soft" disabled={busy} onClick={() => library.current?.click()}>
          {video ? 'Replace' : 'Choose video'}
        </button>
        {video ? (
          <button
            type="button"
            className="soft"
            disabled={busy}
            onClick={() => {
              setError('')
              onChange(null)
            }}
          >
            Remove
          </button>
        ) : (
          <button type="button" className="soft" disabled={busy} onClick={() => camera.current?.click()}>
            Record video
          </button>
        )}
      </div>
      {busy && <small role="status">Saving video…</small>}
      {error && (
        <p className="problem" role="alert">
          {error}
        </p>
      )}
    </section>
  )
}
