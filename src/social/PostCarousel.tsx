import { memo, useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import type { VideoRef } from '../media/videoRef'
import { loadVideo } from '../media/videoStore'
import { Icon } from './Icon'
import type { Post } from './posts'

/** During a replay the climber changes with every frame, but the markers only with the step. */
const Markers = memo(function Markers({ holds, labels, target }: { holds: Post['holds']; labels: boolean; target: string | null }) {
  return holds.map((h) => (
    <span
      key={h.id}
      aria-hidden="true"
      className={`marker${labels ? ' labeled' : ''}${target === h.id ? ' hot' : ''}`}
      style={{ left: `${h.u * 100}%`, top: `${h.v * 100}%` }}
    >
      {labels && h.label}
    </span>
  ))
})

interface PhotoProps {
  post: Post
  alt: string
  labels?: boolean
  /** The hold to highlight. */
  target?: string | null
  /** Drawn over the photo, in the image's own box. */
  overlay?: ReactNode
}

/** The wall photo with its holds. Markers use the image's own box, so (u, v) maps straight to percentages. */
export function WallPhoto({ post, alt, labels = false, target = null, overlay }: PhotoProps) {
  const [failed, setFailed] = useState(false)
  const missing = failed || !post.photo
  const size = post.replay?.image
  return (
    // Without the photo, the holds and the climber keep their places in a box of the same shape.
    <div className={missing ? 'wall no-photo' : 'wall'} style={missing ? { aspectRatio: size ? `${size.width} / ${size.height}` : '3 / 4' } : undefined}>
      {missing ? <p>The wall photo cannot be shown.</p> : <img src={post.photo} loading="lazy" alt={alt} onError={() => setFailed(true)} />}
      <Markers holds={post.holds} labels={labels} target={target} />
      {overlay}
    </div>
  )
}

type Media = { status: 'loading' | 'missing' | 'failed' } | { status: 'ready'; url: string; poster?: string }

const NOTES = {
  loading: 'Loading video…',
  missing: 'This video is no longer on this device.',
  failed: 'This video cannot be played.',
}

/** Plays inline, starts muted, and pauses when its page or its card leaves the screen. */
function ClimbVideo({ id, title, active }: { id: string; title: string; active: boolean }) {
  const video = useRef<HTMLVideoElement>(null)
  const [media, setMedia] = useState<Media>({ status: 'loading' })
  const [playing, setPlaying] = useState(false)
  const [muted, setMuted] = useState(true)
  const ready = media.status === 'ready'

  useEffect(() => {
    let live = true
    const urls: string[] = []
    const link = (blob: Blob) => {
      const url = URL.createObjectURL(blob)
      urls.push(url)
      return url
    }
    loadVideo(id)
      .then((found) => {
        if (!live) return
        setMedia(found ? { status: 'ready', url: link(found.blob), poster: found.poster ? link(found.poster) : undefined } : { status: 'missing' })
      })
      .catch(() => {
        if (live) setMedia({ status: 'failed' })
      })
    return () => {
      live = false
      for (const url of urls) URL.revokeObjectURL(url)
    }
  }, [id])

  useEffect(() => {
    const el = video.current
    if (!active && el && !el.paused) el.pause()
  }, [active])

  useEffect(() => {
    const el = video.current
    if (!ready || !el || typeof IntersectionObserver === 'undefined') return
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[entries.length - 1].intersectionRatio < 0.3 && !el.paused) el.pause()
      },
      { threshold: 0.3 },
    )
    observer.observe(el)
    return () => observer.disconnect()
  }, [ready])

  function togglePlay() {
    const el = video.current
    if (!el) return
    if (!el.paused) {
      el.pause()
      return
    }
    // A pause during loading also rejects, which is not a fault. Real faults fire `error`.
    void Promise.resolve(el.play()).catch(() => {})
  }

  if (media.status !== 'ready') {
    return (
      <div className="wall video">
        <p role="status">{NOTES[media.status]}</p>
      </div>
    )
  }
  return (
    <div className="wall video">
      {/* With a poster nothing is decoded until the user plays, which matters in a long feed. */}
      <video
        ref={video}
        src={media.url}
        poster={media.poster}
        preload={media.poster ? 'none' : 'metadata'}
        playsInline
        muted={muted}
        aria-label={`Video of ${title}`}
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => setPlaying(false)}
        onError={() => setMedia({ status: 'failed' })}
      />
      <button type="button" className={playing ? 'play playing' : 'play'} aria-label={playing ? 'Pause video' : 'Play video'} onClick={togglePlay}>
        <span>
          <Icon name={playing ? 'pause' : 'play'} filled={!playing} />
        </span>
      </button>
      <button type="button" className="sound" aria-label={muted ? 'Turn sound on' : 'Turn sound off'} onClick={() => setMuted(!muted)}>
        <Icon name={muted ? 'muted' : 'sound'} />
      </button>
    </div>
  )
}

const PAGES = ['Beta photo', 'Climb video']

interface CarouselProps extends PhotoProps {
  /** Raise this to return to the photo. */
  photoRequest?: number
  /** Called when the page changes. The photo is page 0. */
  onPage?: (page: number) => void
}

function TwoPages({ post, video, labels, photoRequest, onPage, ...photo }: CarouselProps & { video: VideoRef }) {
  const slides = useRef<HTMLDivElement>(null)
  /** The page a dot or key is scrolling to. The pages passed on the way do not count. */
  const goal = useRef<number | null>(null)
  const [page, setPage] = useState(0)

  function open(next: number) {
    setPage(next)
    if (next !== page) onPage?.(next)
  }

  function show(next: number) {
    const el = slides.current
    if (!el || next < 0 || next >= PAGES.length || next === page) return
    goal.current = next
    open(next)
    el.scrollLeft = next * el.clientWidth
  }

  function onScroll() {
    const el = slides.current
    if (!el?.clientWidth) return
    const at = Math.min(PAGES.length - 1, Math.max(0, Math.round(el.scrollLeft / el.clientWidth)))
    if (goal.current !== null && goal.current !== at) return
    goal.current = null
    open(at)
  }

  const release = () => {
    goal.current = null
  }

  function onKeyDown(e: KeyboardEvent) {
    const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0
    if (!step) return
    e.preventDefault()
    show(page + step)
  }

  // The highlighted steps and the climber are on the photo, so opening or using the beta returns to it.
  useEffect(() => {
    const el = slides.current
    if (!labels || !el || el.scrollLeft === 0) return
    // The video page is still in view while this scrolls, and must not count as opened again.
    goal.current = 0
    el.scrollLeft = 0
  }, [labels, photoRequest])

  return (
    <div className="carousel" role="group" aria-roledescription="carousel" aria-label="Beta and video" onKeyDown={onKeyDown}>
      <div className="slides" ref={slides} tabIndex={0} role="group" aria-label="Pages" onScroll={onScroll} onTouchStart={release} onWheel={release}>
        <div className="slide" role="group" aria-roledescription="slide" aria-label={`${PAGES[0]}, 1 of 2`}>
          <WallPhoto post={post} labels={labels} {...photo} />
        </div>
        <div className="slide" role="group" aria-roledescription="slide" aria-label={`${PAGES[1]}, 2 of 2`}>
          <ClimbVideo key={video.id} id={video.id} title={post.title} active={page === 1} />
        </div>
      </div>
      <div className="dots">
        {PAGES.map((name, i) => (
          <button key={name} type="button" aria-label={name} aria-current={page === i ? 'true' : undefined} onClick={() => show(i)}>
            <span />
          </button>
        ))}
      </div>
    </div>
  )
}

/** Page 1 is the beta on the photo and page 2 the video. Without a video there is only the photo. */
export function PostCarousel({ photoRequest, onPage, ...photo }: CarouselProps) {
  const { video } = photo.post
  if (!video) return <WallPhoto {...photo} />
  return <TwoPages {...photo} video={video} photoRequest={photoRequest} onPage={onPage} />
}
