import { z } from 'zod'
import { createId } from '../model/route'
import { videoRefSchema, type VideoRef } from '../media/videoRef'
import type { Route } from '../model/schema'
import { betasFromSession, hasReadableMoves, isPlanResult } from '../model/session'
import { buildContext } from '../planner/context'
import { planStamp } from '../planner/stamp'
import { LIMBS } from '../planner/types'
import { downloadText } from '../lib/imageFile'
import { captureReplay, contactHold, replaySchema } from './replay'

/*
 * Social records. They are plain JSON linked by ID, with no storage details, so
 * a backend could serve the same shapes. Local storage is in store.ts.
 */

export const profileSchema = z.object({
  id: z.string().min(1).max(100),
  name: z.string().trim().min(1).max(40),
  bio: z.string().max(150),
})
export type Profile = z.infer<typeof profileSchema>

export const postSchema = z.object({
  id: z.string().min(1).max(100),
  /** The author when posted. A local profile with the same ID has the current name and bio. */
  author: profileSchema,
  created: z.number(),
  title: z.string().trim().min(1).max(120),
  grade: z.string().max(20),
  place: z.string().max(100),
  caption: z.string().max(1500),
  /** The climber's own words. `moves` holds the planned steps. */
  beta: z.string().max(2000),
  moves: z.array(z.object({ title: z.string().max(500), target: z.string().nullable() })).max(500),
  photo: z.string().startsWith('data:image/'),
  /** Normalized image coordinates, as in the route format. */
  holds: z
    .array(z.object({ id: z.string(), label: z.string(), u: z.number().min(0).max(1), v: z.number().min(0).max(1) }))
    .max(2000),
  /** The real climb, stored on this device only. Missing on posts made before videos existed. */
  video: videoRefSchema.nullable().optional(),
  /** The climber's movement. Missing on older posts and posts without a current plan. A bad one is dropped, not the post. */
  replay: replaySchema.optional().catch(undefined),
})
export type Post = z.infer<typeof postSchema>

/** For reading from storage. A post that lost its photo or video still has its text and steps. */
export const storedPostSchema = postSchema.extend({
  photo: postSchema.shape.photo.catch(''),
  video: postSchema.shape.video.catch(null),
})

export const activitySchema = z.object({
  id: z.string().min(1),
  user: z.string(),
  kind: z.enum(['like', 'save', 'follow', 'comment']),
  /** A profile ID for a follow, otherwise a post ID. */
  target: z.string(),
  text: z.string(),
  created: z.number(),
})
export type Activity = z.infer<typeof activitySchema>

export type Board = { profiles: Profile[]; posts: Post[]; activity: Activity[] }
export const emptyBoard: Board = { profiles: [], posts: [], activity: [] }
/** `insert` never replaces a record: if one with this ID is stored, readable or not, none of the changes are made. */
export type Change = { [K in keyof Board]: { table: K; value: Board[K][number]; remove?: boolean; insert?: boolean } }[keyof Board]

/** A post of the route as it is now, with its selected beta if that plan is still current. */
export function snapshot(route: Route, author: Profile, video: VideoRef | null = null): Post {
  const s = route.session
  const current = s && s.stamp === planStamp(route, s.climber) ? s : null
  const betas = betasFromSession(current)
  // The studio shows the last beta if the index is too high.
  const chosen = current && betas[Math.min(current.betaIndex, betas.length - 1)]
  // A damaged plan is left out, and the climb can still be posted.
  const plan = chosen && hasReadableMoves(chosen) ? chosen : null
  // A failed plan can have steps, but they do not reach the top, so there is no climb to replay.
  const complete = current !== null && isPlanResult(current.plan) && current.plan.ok
  const replay = plan && complete ? captureReplay(plan, buildContext(route, current.climber), current.avatarColor) : null
  // With open feet, a beta can use holds that are not in the route.
  const used = new Set(plan?.steps.flatMap((step) => LIMBS.map((limb) => contactHold(step.contacts[limb]))))
  return {
    id: createId('post'),
    author,
    created: Date.now(),
    title: route.name,
    grade: route.grade,
    place: '',
    caption: '',
    beta: '',
    photo: route.image.dataUrl ?? '',
    holds: route.holds.filter((h) => h.inRoute || used.has(h.id)).map(({ id, u, v, label }) => ({ id, u, v, label })),
    moves: plan?.steps.map((step) => ({ title: step.title, target: step.limb && contactHold(step.contacts[step.limb]) })) ?? [],
    video,
    ...(replay && { replay }),
  }
}

/** Like, save or follow, or undo it. The ID is fixed, so a fast double tap cannot add it twice. */
export function toggle(board: Board, user: string, kind: Exclude<Activity['kind'], 'comment'>, target: string): Change {
  const existing = board.activity.find((a) => a.user === user && a.kind === kind && a.target === target)
  return {
    table: 'activity',
    remove: !!existing,
    value: existing ?? { id: `${kind}:${user}:${target}`, user, kind, target, text: '', created: Date.now() },
  }
}

/** Parsing drops the video on both export and import, because its ID means nothing on another device. */
export const shareSchema = z.object({ format: z.literal('crux-post-1'), post: postSchema.omit({ video: true }) })

const summary = (post: Post) =>
  [
    [post.title, post.grade, post.place].filter(Boolean).join(' · '),
    post.caption,
    post.beta,
    post.moves.map((m, i) => `${i + 1}. ${m.title}`).join('\n'),
    'Beta is a suggestion. Reach and grip vary.',
  ]
    .filter(Boolean)
    .join('\n\n')

export type ShareResult = 'shared' | 'cancelled' | 'downloaded' | 'copied' | 'failed'

/** Send a post file with the share sheet. Without one, download the file, or copy the details if that fails. */
export async function share(post: Post): Promise<ShareResult> {
  try {
    const json = JSON.stringify(shareSchema.parse({ format: 'crux-post-1', post }))
    const file = new File([json], 'climb.crux-post.json', { type: 'application/json' })
    if (navigator.share && navigator.canShare?.({ files: [file] })) {
      try {
        await navigator.share({ title: post.title, files: [file] })
        return 'shared'
      } catch (e) {
        if ((e as Error | null)?.name === 'AbortError') return 'cancelled'
      }
    }
    downloadText(file.name, json)
    return 'downloaded'
  } catch {
    try {
      await navigator.clipboard.writeText(summary(post))
      return 'copied'
    } catch {
      return 'failed'
    }
  }
}
