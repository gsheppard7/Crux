import { useRef, useState, type ChangeEvent, type FormEvent } from 'react'
import { Modal } from '../components/Modal'
import { VideoPicker } from '../media/VideoPicker'
import type { VideoRef } from '../media/videoRef'
import { deleteVideo } from '../media/videoStore'
import { PostCarousel } from './PostCarousel'
import type { Post } from './posts'

const FIELDS = [
  ['title', 'Climb name', 120],
  ['grade', 'Difficulty', 20],
  ['place', 'Gym or location', 100],
  ['caption', 'Caption', 1500],
  ['beta', 'Intended beta', 2000],
] as const

export function Composer({
  draft,
  close,
  publish,
  onVideoChange,
}: {
  draft: Post
  close: () => void
  /** Resolves to false if the post was not saved. The composer then stays open as it is. */
  publish: (post: Post) => Promise<boolean>
  /** Pass this to keep the chosen video with the climb. Its owner then also decides when to delete videos. */
  onVideoChange?: (video: VideoRef | null) => void
}) {
  const [post, setPost] = useState(draft)
  const [saving, setSaving] = useState(false)
  const [posting, setPosting] = useState(false)
  const picked = useRef<string[]>([])
  const video = post.video ?? null

  /** Delete the videos picked here that nothing refers to. */
  function discard(keep?: string) {
    if (onVideoChange) return
    for (const id of picked.current) if (id !== keep) void deleteVideo(id).catch(() => {})
  }

  function changeVideo(next: VideoRef | null) {
    if (next) picked.current.push(next.id)
    // Saving a video takes a while, so keep what was typed in the meantime.
    setPost((current) => ({ ...current, video: next }))
    onVideoChange?.(next)
  }

  async function submit(e: FormEvent) {
    e.preventDefault()
    const title = post.title.trim()
    if (!title || saving || posting) return
    setPosting(true)
    if (await publish({ ...post, title })) discard(video?.id)
    setPosting(false)
  }

  function cancel() {
    if (posting) return
    discard()
    close()
  }

  return (
    <Modal title="New post" onClose={cancel}>
      <form className="compose" onSubmit={(e) => void submit(e)}>
        <PostCarousel post={post} alt="Climb preview" />
        <VideoPicker video={video} onChange={changeVideo} onBusyChange={setSaving} />
        <small>
          {video
            ? 'Swipe the preview to see the video. It stays on this device and is left out of shared post files.'
            : 'A video of your climb is optional. It becomes the second page of the post.'}
        </small>
        {FIELDS.map(([key, label, maxLength]) => {
          const props = {
            maxLength,
            value: post[key],
            onChange: (e: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
              const { value } = e.target
              setPost((current) => ({ ...current, [key]: value }))
            },
          }
          return (
            <label key={key}>
              {label}
              {maxLength > 500 ? <textarea rows={3} {...props} /> : <input {...props} required={key === 'title'} />}
            </label>
          )
        })}
        {post.moves.length ? (
          <details>
            <summary>Planned beta · {post.moves.length} steps</summary>
            <ol>
              {post.moves.map((move, i) => (
                <li key={i}>{move.title}</li>
              ))}
            </ol>
          </details>
        ) : (
          <p>To include planned steps, use Find beta before posting.</p>
        )}
        <small>Beta is a suggestion. Only post photos and videos you have permission to share. Every profile on this device can see this post.</small>
        <button className="action" disabled={!post.title.trim() || saving || posting}>
          Post climb
        </button>
      </form>
    </Modal>
  )
}
