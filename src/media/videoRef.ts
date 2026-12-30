import { z } from 'zod'

/** Points to a video in the media database. Drafts and posts store this, never the video itself. */
export const videoRefSchema = z.object({
  id: z.string().min(1).max(100),
  name: z.string().max(255),
  type: z.string().max(100),
  /** Bytes. */
  size: z.number().nonnegative(),
  /** Null when the browser could not tell. The same goes for the width and height, in pixels. */
  durationS: z.number().nonnegative().nullable(),
  width: z.number().positive().nullable(),
  height: z.number().positive().nullable(),
})
export type VideoRef = z.infer<typeof videoRefSchema>
