import 'fake-indexeddb/auto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { beforeEachWrite } from '../test/storage'
import { videoRefSchema } from './videoRef'
import { deleteUnusedVideos, deleteVideo, loadVideo, MAX_VIDEO_BYTES, saveVideo } from './videoStore'

const nativeClone = globalThis.structuredClone

/** Node cannot clone jsdom's Blobs, which fake-indexeddb asks it to. Blobs never change, so sharing them is equivalent. */
function cloneSharingBlobs(value: unknown): unknown {
  if (value instanceof Blob) return value
  if (value && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype) {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, cloneSharingBlobs(item)]))
  }
  return nativeClone(value)
}

const POSTER = new Blob(['poster'], { type: 'image/jpeg' })

/** jsdom does not decode media, so answer as a browser would. */
function stubDecoder({ loads = true, seeks = true, width = 1080 } = {}) {
  const create = document.createElement.bind(document)
  vi.spyOn(document, 'createElement').mockImplementation(((tag: string) => {
    const el = create(tag)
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

function stubEstimate(quota: number, usage: number) {
  Object.defineProperty(navigator, 'storage', { configurable: true, value: { estimate: async () => ({ quota, usage }) } })
}

const clip = (text = 'climb', name = 'send.mov', type = 'video/quicktime') => new File([text], name, { type })

beforeEach(async () => {
  vi.stubGlobal('structuredClone', cloneSharingBlobs)
  vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:test')
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
  await new Promise<void>((resolve, reject) => {
    const request = indexedDB.deleteDatabase('crux-media')
    request.onsuccess = () => resolve()
    request.onerror = () => reject(request.error)
  })
})
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  Reflect.deleteProperty(navigator, 'storage')
})

describe('saving', () => {
  it('stores the video as a Blob with a poster, and describes it', async () => {
    stubDecoder()
    const ref = await saveVideo(clip())
    expect(videoRefSchema.parse(ref)).toEqual(ref)
    expect(ref).toEqual({ id: expect.any(String), name: 'send.mov', type: 'video/quicktime', size: 5, durationS: 12.5, width: 1080, height: 1920 })

    const stored = await loadVideo(ref.id)
    expect(stored?.blob).toBeInstanceOf(Blob)
    expect(stored?.blob.type).toBe('video/quicktime')
    expect(await stored?.blob.text()).toBe('climb')
    expect(stored?.poster).toBe(POSTER)
    expect(localStorage).toHaveLength(0)
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:test')
  })

  it('keeps a video that gives no poster', async () => {
    stubDecoder({ seeks: false })
    const ref = await saveVideo(clip())
    expect(ref.width).toBe(1080)
    expect((await loadVideo(ref.id))?.poster).toBeNull()
  })

  it('works out a missing type from the file name', async () => {
    stubDecoder()
    expect((await saveVideo(clip('x', 'IMG_1.MOV', ''))).type).toBe('video/quicktime')
  })

  it('returns null for a video that is not stored', async () => {
    expect(await loadVideo('video_gone')).toBeNull()
  })
})

describe('failures', () => {
  it('gives each problem its own message and keeps the earlier video', async () => {
    stubDecoder()
    const earlier = await saveVideo(clip('earlier'))

    const large = clip()
    Object.defineProperty(large, 'size', { value: MAX_VIDEO_BYTES + 1 })
    await expect(saveVideo(large)).rejects.toMatchObject({ code: 'too-large', message: expect.stringContaining('larger than 500 MB') })

    await expect(saveVideo(clip('x', 'a.txt', 'text/plain'))).rejects.toMatchObject({
      code: 'unsupported',
      message: expect.stringContaining('cannot be played'),
    })

    stubEstimate(100, 98)
    await expect(saveVideo(clip())).rejects.toMatchObject({ code: 'storage-full', message: expect.stringContaining('not enough free storage') })

    expect(await (await loadVideo(earlier.id))?.blob.text()).toBe('earlier')
  })

  it('refuses a file that does not decode, or has no picture', async () => {
    stubDecoder({ loads: false })
    await expect(saveVideo(clip())).rejects.toMatchObject({ code: 'unsupported' })
    vi.mocked(document.createElement).mockRestore()
    stubDecoder({ width: 0 })
    await expect(saveVideo(clip())).rejects.toMatchObject({ code: 'unsupported' })
  })

  it('tells full storage from other write errors, and keeps the earlier video', async () => {
    stubDecoder()
    const earlier = await saveVideo(clip('earlier'))
    const failure = beforeEachWrite((count) => {
      throw count === 1 ? new DOMException('Full', 'QuotaExceededError') : new Error('Broken')
    })
    await expect(saveVideo(clip())).rejects.toMatchObject({ code: 'storage-full' })
    await expect(saveVideo(clip())).rejects.toMatchObject({ code: 'failed' })
    failure.mockRestore()
    expect(await (await loadVideo(earlier.id))?.blob.text()).toBe('earlier')
  })
})

describe('replacing and removing', () => {
  it('saves a replacement next to the earlier video, which can then be deleted', async () => {
    stubDecoder()
    const first = await saveVideo(clip('first'))
    const second = await saveVideo(clip('second'))
    expect(second.id).not.toBe(first.id)
    await deleteVideo(first.id)
    expect(await loadVideo(first.id)).toBeNull()
    expect(await (await loadVideo(second.id))?.blob.text()).toBe('second')
  })

  it('deletes only the videos that are not in use', async () => {
    stubDecoder()
    const [a, b, c] = [await saveVideo(clip('a')), await saveVideo(clip('b')), await saveVideo(clip('c'))]
    await deleteUnusedVideos([b.id])
    expect(await loadVideo(a.id)).toBeNull()
    expect(await (await loadVideo(b.id))?.blob.text()).toBe('b')
    expect(await loadVideo(c.id)).toBeNull()
  })
})
