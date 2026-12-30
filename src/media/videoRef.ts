/** Points to a video in the media database. Climbs and posts store this, never the video itself. Defined with the route format. */
export { VideoRefSchema as videoRefSchema, type VideoRef } from '../model/schema'

/**
 * The ID of the video that a stored route refers to, or null if it has none.
 * Reads the text instead of parsing the route, because a route that this version
 * cannot open still needs its video. Throws if the answer is not certain.
 */
export function videoIdInRoute(json: unknown): string | null {
  const route: unknown = typeof json === 'string' ? JSON.parse(json) : null
  if (typeof route !== 'object' || route === null) throw new Error('A stored climb cannot be read.')
  const { video } = route as { video?: { id?: unknown } | null }
  if (video === undefined || video === null) return null
  if (typeof video.id !== 'string') throw new Error('A stored climb has a video that cannot be read.')
  return video.id
}
