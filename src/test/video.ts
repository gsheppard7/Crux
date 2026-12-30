import { vi } from 'vitest'

const nativeClone = globalThis.structuredClone

/**
 * Node cannot clone jsdom's Blobs, which fake-indexeddb asks it to. Blobs never
 * change, so sharing them is equivalent. Use it with
 * `vi.stubGlobal('structuredClone', cloneSharingBlobs)`.
 */
export function cloneSharingBlobs(value: unknown): unknown {
  if (value instanceof Blob) return value
  if (value && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype) {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, cloneSharingBlobs(item)]))
  }
  return nativeClone(value)
}

export const POSTER = new Blob(['poster'], { type: 'image/jpeg' })

/** jsdom does not decode media, so answer as a browser would. Undo with `vi.restoreAllMocks()`. */
export function stubVideoDecoder({ loads = true, seeks = true, width = 1080 } = {}) {
  const create = document.createElement.bind(document)
  vi.spyOn(document, 'createElement').mockImplementation(((tag: string, options?: ElementCreationOptions) => {
    const el = create(tag, options)
    if (tag !== 'video') return el
    const fire = (type: string) => queueMicrotask(() => el.dispatchEvent(new Event(type)))
    Object.defineProperties(el, {
      load: { value: () => {} },
      src: { set: () => fire(loads ? 'loadedmetadata' : 'error') },
      currentTime: { set: () => seeks && fire('seeked') },
      duration: { value: 12.5 },
      videoWidth: { value: width },
      videoHeight: { value: width && 1920 },
      readyState: { value: 4 },
    })
    return el
  }) as typeof document.createElement)
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage: vi.fn() } as never)
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((done) => done(POSTER))
}
