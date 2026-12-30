import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import type { VideoRef } from '../media/videoRef'
import { loadVideo } from '../media/videoStore'
import { Icon } from './Icon'
import type { Post } from './posts'

/** The wall photo with its holds. Markers use the image's own box, so (u, v) maps straight to percentages. */
export function WallPhoto({ post, alt, labels = false, target = null }: { post: Post; alt: string; labels?: boolean; target?: string | null }) {
  return (
    <div className="wall">
      <img src={post.photo} loading="lazy" alt={alt} />
      {post.holds.map((h) => (
        <span
          key={h.id}
          aria-hidden="true"
          className={`marker${labels ? ' labeled' : ''}${target === h.id ? ' hot' : ''}`}
          style={{ left: `${h.u * 100}%`, top: `${h.v * 100}%` }}
        >
          {labels && h.label}
        </span>
      ))}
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

function TwoPages({ post, video, alt, labels, target }: { post: Post; video: VideoRef; alt: string; labels: boolean; target: string | null }) {
  const slides = useRef<HTMLDivElement>(null)
  /** The page a dot or key is scrolling to. The pages passed on the way do not count. */
  const goal = useRef<number | null>(null)
  const [page, setPage] = useState(0)

  function show(next: number) {
    const el = slides.current
    if (!el || next < 0 || next >= PAGES.length || next === page) return
    goal.current = next
    setPage(next)
    el.scrollLeft = next * el.clientWidth
  }

  function onScroll() {
    const el = slides.current
    if (!el?.clientWidth) return
    const at = Math.min(PAGES.length - 1, Math.max(0, Math.round(el.scrollLeft / el.clientWidth)))
    if (goal.current !== null && goal.current !== at) return
    goal.current = null
    setPage(at)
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

  // The highlighted steps are on the photo, so opening the beta returns to it.
  useEffect(() => {
    if (!labels || !slides.current) return
    goal.current = null
    slides.current.scrollLeft = 0
  }, [labels])

  return (
    <div className="carousel" role="group" aria-roledescription="carousel" aria-label="Beta and video" onKeyDown={onKeyDown}>
      <div className="slides" ref={slides} tabIndex={0} role="group" aria-label="Pages" onScroll={onScroll} onTouchStart={release} onWheel={release}>
        <div className="slide" role="group" aria-roledescription="slide" aria-label={`${PAGES[0]}, 1 of 2`}>
          <WallPhoto post={post} alt={alt} labels={labels} target={target} />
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
export function PostCarousel({ post, alt, labels = false, target = null }: { post: Post; alt: string; labels?: boolean; target?: string | null }) {
  if (!post.video) return <WallPhoto post={post} alt={alt} labels={labels} target={target} />
  return <TwoPages post={post} video={post.video} alt={alt} labels={labels} target={target} />
}
