import { emptyBoard, type Board, type Change } from './posts'

const DB_NAME = 'crux-community'
/** Raise this and extend `onupgradeneeded` if a stored record changes shape. */
const DB_VERSION = 1
const TABLES = Object.keys(emptyBoard) as (keyof Board)[]

/**
 * Apply the changes in one transaction, then read everything back. Posts are
 * immutable snapshots, so a reaction never rewrites a wall photo.
 */
export function localBoard(changes: Change[] = []): Promise<Board> {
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
          resolve({
            profiles: profiles.result,
            posts: posts.result.sort((a, b) => b.created - a.created),
            activity: activity.result.sort((a, b) => a.created - b.created),
          })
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
