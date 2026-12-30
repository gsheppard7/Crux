import { savedVideoIds } from '../lib/library'
import type { Route } from '../model/schema'
import { localBoard } from '../social/store'
import { storedVideoIds } from '../state/useRouteEditor'
import type { VideoRef } from './videoRef'
import { deleteVideo, listVideoIds } from './videoStore'

/*
 * Deletes videos that nothing refers to any more. A climb and its posts share
 * one stored video, so neither can delete it on its own.
 */

/** Videos that something stopped using. Something else may still use them. */
const dropped = new Set<string>()
/** Give the routes that are only in memory: open, in undo and redo, or waiting to be saved. */
const holders = new Set<() => Iterable<Route>>()

/** Call this when a climb or post no longer uses its video. The next cleanup deletes it if nothing else does. */
export function dropVideo(video: VideoRef | null | undefined) {
  if (video) dropped.add(video.id)
}

/** Protect the videos of the routes that `routes` returns. Returns a function that stops it. */
export function protectVideos(routes: () => Iterable<Route>): () => void {
  holders.add(routes)
  return () => void holders.delete(routes)
}

/**
 * Delete the dropped videos that no saved climb, draft, parked climb, open or
 * undo state, or post refers to. If any of those cannot be read, delete nothing
 * and keep the list for the next time.
 *
 * `leftovers` checks every stored video, also those an earlier launch left
 * behind. Another browser tab can have a climb that only it knows about, so use
 * this only where there is one window, and at launch, before a video is added.
 */
export async function cleanUpVideos({ leftovers = false } = {}): Promise<void> {
  try {
    const candidates = new Set([...dropped, ...(leftovers ? await listVideoIds() : [])])
    if (candidates.size === 0) return
    const saved = await savedVideoIds()
    const { posts } = await localBoard()
    // What is only in memory comes last, without a pause before the deletion, so nothing changes in between.
    const used = new Set([...saved, ...posts.flatMap((p) => p.video?.id ?? []), ...storedVideoIds()])
    for (const routes of holders) for (const { video } of routes()) if (video) used.add(video.id)
    await Promise.all(
      [...candidates]
        .filter((id) => !used.has(id))
        .map(async (id) => {
          await deleteVideo(id)
          dropped.delete(id)
        }),
    )
  } catch {
    // Keeping a video that is not needed only costs space.
  }
}
