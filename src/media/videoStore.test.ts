import 'fake-indexeddb/auto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { beforeEachWrite } from '../test/storage'
import { cloneSharingBlobs, POSTER, stubVideoDecoder as stubDecoder } from '../test/video'
import { videoRefSchema } from './videoRef'
import { deleteVideo, listVideoIds, loadVideo, MAX_VIDEO_BYTES, saveVideo } from './videoStore'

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

  it('lists what is stored', async () => {
    stubDecoder()
    const [a, b] = [await saveVideo(clip('a')), await saveVideo(clip('b'))]
    expect((await listVideoIds()).sort()).toEqual([a.id, b.id].sort())
    await deleteVideo(a.id)
    expect(await listVideoIds()).toEqual([b.id])
  })
})
