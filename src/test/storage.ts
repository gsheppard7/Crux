import { vi } from 'vitest'

/** Make the next IndexedDB write fail. Reads and later writes work. Undo with `vi.restoreAllMocks()`. */
export function failNextWrite(message: string) {
  const transaction = IDBDatabase.prototype.transaction
  let failed = false
  vi.spyOn(IDBDatabase.prototype, 'transaction').mockImplementation(function (
    this: IDBDatabase,
    names: string | Iterable<string>,
    mode?: IDBTransactionMode,
  ) {
    if (mode === 'readwrite' && !failed) {
      failed = true
      throw new Error(message)
    }
    return transaction.call(this, names as string[], mode)
  })
}
