import type { z } from 'zod'
import { activitySchema, emptyBoard, profileSchema, storedPostSchema, type Board, type Change } from './posts'

const DB_NAME = 'crux-community'
/** Raise this and extend `onupgradeneeded` if a stored record changes shape. */
const DB_VERSION = 1
const TABLES = Object.keys(emptyBoard) as (keyof Board)[]

/** Apply the changes in one transaction, then read every record back as it is stored. */
function readRecords(changes: Change[]): Promise<Record<keyof Board, unknown[]>> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION)
    request.onupgradeneeded = () => {
      const db = request.result
      for (const table of TABLES) {
        if (!db.objectStoreNames.contains(table)) db.createObjectStore(table, { keyPath: 'id' })
      }
    }
    request.onerror = () => reject(request.error)
    request.onsuccess = () => {
      const db = request.result
      try {
        const tx = db.transaction(TABLES, changes.length ? 'readwrite' : 'readonly')
        for (const { table, value, remove } of changes) {
          const store = tx.objectStore(table)
          if (remove) store.delete(value.id)
          else store.put(value)
        }
        const profiles = tx.objectStore('profiles').getAll()
        const posts = tx.objectStore('posts').getAll()
        const activity = tx.objectStore('activity').getAll()
        tx.oncomplete = () => {
          db.close()
          resolve({ profiles: profiles.result, posts: posts.result, activity: activity.result })
        }
        tx.onabort = () => {
          db.close()
          reject(tx.error)
        }
      } catch (e) {
        db.close()
        reject(e)
      }
    }
  })
}

function readable<T>(records: unknown[], schema: z.ZodType<T>): T[] {
  return records.flatMap((record) => {
    const parsed = schema.safeParse(record)
    return parsed.success ? [parsed.data] : []
  })
}

/**
 * Apply the changes, then read the board. Posts are immutable snapshots, so a
 * reaction never rewrites a wall photo. A record that cannot be read is left
 * out, but stays in storage as it is.
 */
export async function localBoard(changes: Change[] = []): Promise<Board> {
  const { profiles, posts, activity } = await readRecords(changes)
  return {
    profiles: readable(profiles, profileSchema),
    posts: readable(posts, storedPostSchema).sort((a, b) => b.created - a.created),
    activity: readable(activity, activitySchema).sort((a, b) => a.created - b.created),
  }
}

/**
 * The videos of all stored posts, including posts that `localBoard` leaves out,
 * because those still need theirs. Throws if the answer is not certain.
 */
export async function postVideoIds(): Promise<string[]> {
  const { posts } = await readRecords([])
  return posts.flatMap((post) => {
    const { video } = post as { video?: { id?: unknown } | null }
    if (video === undefined || video === null) return []
    if (typeof video.id !== 'string') throw new Error('A stored post has a video that cannot be read.')
    return [video.id]
  })
}
