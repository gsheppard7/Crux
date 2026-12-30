import type { ReactNode } from 'react'
import { inputClass } from '../components/form'
import type { DraftProgress } from '../lib/library'
import { setMeta } from '../model/route'
import type { Route } from '../model/schema'
import type { CommitOptions } from '../state/useRouteEditor'
import { BarButton, StepBar } from './StudioSteps'

/** What a post still lacks, in the order of the steps. */
function missingFor({ holds, size, beta }: DraftProgress, hasPhoto: boolean): string | null {
  if (!hasPhoto) return 'Add a wall photo in Holds before you post.'
  const missing = [!holds && 'holds', !size && 'the climber’s size', !beta && 'a current beta'].filter((x) => x !== false)
  return missing.length > 0 ? `Not set yet: ${missing.join(', ')}. You can still post.` : null
}

/** Post: name, grade and the Post button. `videoControl` goes in the strip above them. */
export function PostStep({
  route,
  progress,
  apply,
  onPost,
  busy = false,
  videoControl,
  sheetHidden,
}: {
  route: Route
  progress: DraftProgress
  apply: (fn: (r: Route) => Route, opts?: CommitOptions) => void
  /** Missing outside the social app, where there is nowhere to post. */
  onPost?: () => void
  /** A video is being saved, and the post would miss it. */
  busy?: boolean
  /** The place for choosing a video. */
  videoControl?: ReactNode
  sheetHidden: boolean
}) {
  const hasPhoto = Boolean(route.image.dataUrl)
  const note = onPost ? missingFor(progress, hasPhoto) : null
  return (
    <>
      {(note || videoControl) && (
        <div role="group" aria-label="Before you post" hidden={sheetHidden} className="studio-panel gap-2 px-4 py-2.5 text-sm text-stone-300">
          {videoControl}
          {note && <p>{note}</p>}
        </div>
      )}
      <StepBar label="Post controls">
        <input
          type="text"
          aria-label="Name"
          placeholder="Name"
          className={inputClass}
          value={route.name}
          maxLength={120}
          onChange={(e) => apply((r) => setMeta(r, { name: e.target.value }), { coalesceKey: 'meta:name' })}
        />
        <input
          type="text"
          aria-label="Grade"
          placeholder="V3"
          className={inputClass}
          value={route.grade}
          maxLength={20}
          onChange={(e) => apply((r) => setMeta(r, { grade: e.target.value }), { coalesceKey: 'meta:grade' })}
        />
        {onPost && (
          <BarButton primary label="Post this climb" disabled={!hasPhoto || busy} onClick={onPost}>
            Post
          </BarButton>
        )}
      </StepBar>
    </>
  )
}
