import { useEffect, useRef, useState, type CSSProperties, type FormEvent } from 'react'
import { cleanUpVideos, dropVideo } from '../media/videoCleanup'
import { createId } from '../model/route'
import { holdIdOf } from '../planner/patches'
import { REDUCED_MOTION_QUERY, usePlayback } from '../state/usePlayback'
import { onAppHide } from '../state/useRouteEditor'
import { useMediaQuery } from '../ui/useMediaQuery'
import { share, toggle, type Board, type Change, type Post, type Profile, type ShareResult } from './posts'
import { Icon } from './Icon'
import { PostCarousel } from './PostCarousel'
import { ReplayFigure, ReplayPlayer } from './PostReplay'
import { replayAt } from './replay'

/** A steady color for each climber, from their ID. */
const hue = (id: string) => [...id].reduce((sum, c) => (sum * 31 + c.charCodeAt(0)) % 360, 7)

export function Avatar({ person }: { person: Profile }) {
  return (
    <span className="avatar" aria-hidden="true" style={{ '--hue': hue(person.id) } as CSSProperties}>
      {person.name.slice(0, 1).toUpperCase()}
    </span>
  )
}

const SHARE_MESSAGES: Record<Exclude<ShareResult, 'cancelled'>, string> = {
  shared: 'Climb shared.',
  downloaded: 'Post file download started.',
  copied: 'Climb details copied.',
  failed: 'Unable to share this climb.',
}

export function PostCard({
  post,
  me,
  board,
  write,
  visit,
  notify,
}: {
  post: Post
  me: Profile
  board: Board
  write: (changes: Change[]) => Promise<boolean>
  visit: (p: Profile) => void
  notify: (text: string, error?: boolean) => void
}) {
  const [comments, setComments] = useState(false)
  const [show, setShow] = useState(false)
  const [step, setStep] = useState(0)
  const [text, setText] = useState('')
  const [sending, setSending] = useState(false)

  const author = board.profiles.find((p) => p.id === post.author.id) ?? post.author
  const actions = board.activity.filter((a) => a.target === post.id)
  const likes = actions.filter((a) => a.kind === 'like')
  const replies = actions.filter((a) => a.kind === 'comment')
  const liked = likes.some((a) => a.user === me.id)
  const saved = actions.some((a) => a.kind === 'save' && a.user === me.id)
  const move = post.moves[step]
  const last = post.moves.length - 1

  const { replay } = post
  const playback = usePlayback(
    replay?.steps.length ?? 0,
    1,
    replay?.steps.map((s) => s.duration ?? 1),
  )
  const { setPlaying } = playback
  // With reduced motion only settled positions are shown, also after a pause or a change of the setting.
  const reducedMotion = useMediaQuery(REDUCED_MOTION_QUERY)
  const time = reducedMotion ? Math.ceil(playback.time) : playback.time
  /** The one source of the pose, note, moving limb and highlighted hold. */
  const moment = show && replay ? replayAt(replay, time) : null
  const [photoRequest, setPhotoRequest] = useState(0)
  const media = useRef<HTMLDivElement>(null)
  const onScreen = useRef(true)
  const replaying = moment !== null

  useEffect(() => onAppHide(() => setPlaying(false)), [setPlaying])
  useEffect(() => {
    const el = media.current
    if (!replaying || !el || typeof IntersectionObserver === 'undefined') return
    const observer = new IntersectionObserver(
      (entries) => {
        onScreen.current = entries[entries.length - 1].intersectionRatio >= 0.3
        if (!onScreen.current) setPlaying(false)
      },
      { threshold: 0.3 },
    )
    observer.observe(el)
    return () => {
      observer.disconnect()
      onScreen.current = true
    }
  }, [replaying, setPlaying])

  /** Playing pauses while the photo is out of view, so bring it back first. */
  function showPhoto() {
    setPhotoRequest((n) => n + 1)
    if (!onScreen.current) media.current?.scrollIntoView?.({ block: 'nearest' })
  }

  async function send() {
    const result = await share({ ...post, author })
    if (result === 'cancelled') return
    const failed = result === 'failed'
    notify(post.video && !failed ? `${SHARE_MESSAGES[result]} The video is not included.` : SHARE_MESSAGES[result], failed)
  }

  async function comment(e: FormEvent) {
    e.preventDefault()
    if (!text.trim() || sending) return
    setSending(true)
    const value = { id: createId('comment'), target: post.id, user: me.id, kind: 'comment' as const, text: text.trim(), created: Date.now() }
    if (await write([{ table: 'activity', value }])) setText('')
    setSending(false)
  }

  async function remove() {
    if (!window.confirm('Delete this post and its comments?')) return
    if (!(await write([{ table: 'posts', value: post, remove: true }, ...actions.map((value) => ({ table: 'activity' as const, value, remove: true }))]))) return
    // The video goes only if no climb or other post uses it.
    dropVideo(post.video)
    void cleanUpVideos()
  }

  return (
    <article className="post" aria-label={post.title}>
      <div className="line">
        <button className="byline" onClick={() => visit(author)}>
          <Avatar person={author} />
          <span>
            {author.name}
            <small>{new Date(post.created).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}</small>
          </span>
        </button>
        {post.grade && <b className="grade">{post.grade}</b>}
      </div>

      <div ref={media}>
        <PostCarousel
          post={post}
          alt={`Wall photo of ${post.title}`}
          labels={show}
          // Posts from earlier releases can name a spot on the hold, not only the hold.
          target={moment ? moment.hold : show ? holdIdOf(move?.target) : null}
          overlay={replay && moment && <ReplayFigure replay={replay} moment={moment} />}
          photoRequest={photoRequest}
          onPage={(page) => {
            if (page !== 0) playback.pause()
          }}
        />
      </div>

      {/* Next to the photo, so the climber stays in view while stepping. */}
      <button
        className="soft"
        aria-expanded={show}
        onClick={() => {
          playback.pause()
          setShow(!show)
        }}
      >
        {show ? 'Hide beta' : 'View beta'}
      </button>
      {show && (
        <section className="details" aria-label="Beta">
          {replay && moment && (
            <ReplayPlayer replay={replay} moment={moment} time={time} playback={playback} wholeSteps={reducedMotion} onUse={showPhoto} />
          )}
          {post.beta && <p>{post.beta}</p>}
          {!replay && move && (
            <>
              <div className="line stepper">
                <button aria-label="Previous step" disabled={step === 0} onClick={() => setStep(step - 1)}>
                  <Icon name="back" />
                </button>
                <b>
                  Step {step + 1} of {post.moves.length}
                </b>
                <button aria-label="Next step" disabled={step === last} onClick={() => setStep(step + 1)}>
                  <Icon name="next" />
                </button>
              </div>
              <div className="progress" aria-hidden="true">
                <span style={{ width: `${((step + 1) / post.moves.length) * 100}%` }} />
              </div>
              <p aria-live="polite">{move.title}</p>
            </>
          )}
          {!replay && !move && !post.beta && <p>No beta posted.</p>}
          {!replay && (move || post.beta) && <small>This post has no climber replay.</small>}
          <small>Beta is a suggestion. Reach and grip vary.</small>
        </section>
      )}

      <div className="line reactions">
        <button aria-label={`Like (${likes.length})`} aria-pressed={liked} onClick={() => void write([toggle(board, me.id, 'like', post.id)])}>
          <Icon name="Like" filled={liked} />
          {likes.length}
        </button>
        <button aria-label={`Comments (${replies.length})`} aria-expanded={comments} onClick={() => setComments(!comments)}>
          <Icon name="Comment" />
          {replies.length}
        </button>
        <button aria-label="Share climb" onClick={() => void send()}>
          <Icon name="Share" />
        </button>
        <button className="push" aria-label="Save post" aria-pressed={saved} onClick={() => void write([toggle(board, me.id, 'save', post.id)])}>
          <Icon name="Saved" filled={saved} />
        </button>
      </div>

      <h2>{post.title}</h2>
      {post.place && (
        <p className="place">
          <Icon name="Place" />
          {post.place}
        </p>
      )}
      {post.caption && <p>{post.caption}</p>}

      {/* An imported post has no author on this device, so anyone here can remove it. */}
      {(me.id === author.id || post.author.id.startsWith('import:')) && (
        <div className="line">
          <button className="push muted" onClick={() => void remove()}>
            Delete
          </button>
        </div>
      )}

      {comments && (
        <section className="details" aria-label="Comments">
          {replies.length === 0 && <p className="muted">No comments yet.</p>}
          {replies.map((a) => (
            <p key={a.id}>
              <b>{board.profiles.find((p) => p.id === a.user)?.name ?? 'Climber'}</b> {a.text}
            </p>
          ))}
          <form className="line" onSubmit={(e) => void comment(e)}>
            <input placeholder="Add a comment" aria-label="Add a comment" required maxLength={500} value={text} onChange={(e) => setText(e.target.value)} />
            <button className="link" disabled={!text.trim() || sending}>
              Send
            </button>
          </form>
        </section>
      )}
    </article>
  )
}
