import { useState, type CSSProperties, type FormEvent } from 'react'
import { createId } from '../model/route'
import { share, toggle, type Board, type Change, type Post, type Profile, type ShareResult } from './posts'
import { Icon } from './Icon'

/** A steady color for each climber, from their ID. */
const hue = (id: string) => [...id].reduce((sum, c) => (sum * 31 + c.charCodeAt(0)) % 360, 7)

export function Avatar({ person }: { person: Profile }) {
  return (
    <span className="avatar" aria-hidden="true" style={{ '--hue': hue(person.id) } as CSSProperties}>
      {person.name.slice(0, 1).toUpperCase()}
    </span>
  )
}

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

  async function send() {
    const result = await share({ ...post, author })
    if (result !== 'cancelled') notify(SHARE_MESSAGES[result], result === 'failed')
  }

  async function comment(e: FormEvent) {
    e.preventDefault()
    if (!text.trim() || sending) return
    setSending(true)
    const value = { id: createId('comment'), target: post.id, user: me.id, kind: 'comment' as const, text: text.trim(), created: Date.now() }
    if (await write([{ table: 'activity', value }])) setText('')
    setSending(false)
  }

  function remove() {
    if (!window.confirm('Delete this post and its comments?')) return
    void write([{ table: 'posts', value: post, remove: true }, ...actions.map((value) => ({ table: 'activity' as const, value, remove: true }))])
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

      <WallPhoto post={post} alt={`Wall photo of ${post.title}`} labels={show} target={show ? move?.target : null} />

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

      <div className="line">
        <button className="soft" aria-expanded={show} onClick={() => setShow(!show)}>
          {show ? 'Hide beta' : 'View beta'}
        </button>
        {me.id === author.id && (
          <button className="push muted" onClick={remove}>
            Delete
          </button>
        )}
      </div>

      {show && (
        <section className="details" aria-label="Beta">
          {post.beta && <p>{post.beta}</p>}
          {move && (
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
          {!move && !post.beta && <p>No beta posted.</p>}
          <small>Beta is a suggestion. Reach and grip vary.</small>
        </section>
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
