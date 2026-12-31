import { vi } from 'vitest'

/**
 * Run `fn` just before each IndexedDB write, with the number of that write from
 * 1. The write fails if `fn` throws. Undo with `vi.restoreAllMocks()`.
 */
export function beforeEachWrite(fn: (count: number) => void) {
  const transaction = IDBDatabase.prototype.transaction
  let count = 0
  return vi.spyOn(IDBDatabase.prototype, 'transaction').mockImplementation(function (
    this: IDBDatabase,
    names: string | Iterable<string>,
    mode?: IDBTransactionMode,
  ) {
    if (mode === 'readwrite') fn(++count)
    return transaction.call(this, names as string[], mode)
  })
}

/** Every post exactly as it is stored, including those that the feed cannot read. */
export const storedPosts = () =>
  new Promise<unknown[]>((resolve, reject) => {
    const request = indexedDB.open('crux-community')
    request.onerror = () => reject(request.error)
    request.onsuccess = () => {
      const all = request.result.transaction('posts').objectStore('posts').getAll()
      all.onerror = () => reject(all.error)
      all.onsuccess = () => {
        request.result.close()
        resolve(all.result)
      }
    }
  })

/** Make the next IndexedDB write fail. Reads and later writes work. Undo with `vi.restoreAllMocks()`. */
export function failNextWrite(message: string) {
  beforeEachWrite((count) => {
    if (count === 1) throw new Error(message)
  })
}
