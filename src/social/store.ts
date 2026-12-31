import type { z } from 'zod'
import { activitySchema, emptyBoard, profileSchema, storedPostSchema, type Board, type Change } from './posts'

const DB_NAME = 'crux-community'
/** Raise this and extend `onupgradeneeded` if a stored record changes shape. */
const DB_VERSION = 1
const TABLES = Object.keys(emptyBoard) as (keyof Board)[]

/** An `insert` found a record with the same ID, which can be one that `localBoard` leaves out. Nothing was changed. */
export class RecordExistsError extends Error {
  constructor() {
    super('A record with this ID is already stored.')
    this.name = 'RecordExistsError'
  }
}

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
        let exists = false
        for (const { table, value, remove, insert } of changes) {
          const store = tx.objectStore(table)
          if (remove) store.delete(value.id)
          else if (insert) {
            // The failed request aborts the transaction, which takes back every other change too.
            const added = store.add(value)
            added.onerror = () => {
              exists ||= added.error?.name === 'ConstraintError'
            }
          } else store.put(value)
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
          reject(exists ? new RecordExistsError() : tx.error)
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
