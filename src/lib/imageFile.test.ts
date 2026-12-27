import { afterEach, describe, expect, it, vi } from 'vitest'
import { downloadText, EXPORT_URL_LIFETIME_MS, readImageFile } from './imageFile'

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('readImageFile', () => {
  it('tries to decode a file without a type, and still refuses other types', async () => {
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:test')
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
    class BrokenImage {
      onerror: (() => void) | null = null
      set src(_url: string) {
        queueMicrotask(() => this.onerror?.())
      }
    }
    vi.stubGlobal('Image', BrokenImage)

    await expect(readImageFile(new File(['x'], 'IMG_1'))).rejects.toThrow(/could not decode/)
    await expect(readImageFile(new File(['x'], 'a.txt', { type: 'text/plain' }))).rejects.toThrow(/is not an image/)
  })

  it('imports a photo without a type, scaled down and re-encoded', async () => {
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:test')
    const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
    class LargePhoto {
      onload: (() => void) | null = null
      naturalWidth = 4800
      naturalHeight = 3600
      set src(_url: string) {
        queueMicrotask(() => this.onload?.())
      }
    }
    vi.stubGlobal('Image', LargePhoto)
    const drawImage = vi.fn()
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage } as never)
    vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue('data:image/jpeg;base64,AAAA')

    expect(await readImageFile(new File(['x'], 'IMG_1'))).toEqual({
      name: 'IMG_1',
      width: 2400,
      height: 1800,
      dataUrl: 'data:image/jpeg;base64,AAAA',
    })
    expect(drawImage).toHaveBeenCalledWith(expect.any(LargePhoto), 0, 0, 2400, 1800)
    expect(revoke).toHaveBeenCalledWith('blob:test')
  })
})

describe('downloadText', () => {
  it('keeps the export readable long enough for a slow reader, then releases it', () => {
    vi.useFakeTimers()
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:test')
    const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})

    downloadText('route.crux.json', '{}')
    // A fixed minimum, so shortening the constant fails this test.
    vi.advanceTimersByTime(30_000)
    expect(revoke).not.toHaveBeenCalled()
    vi.advanceTimersByTime(EXPORT_URL_LIFETIME_MS - 30_000)
    expect(revoke).toHaveBeenCalledWith('blob:test')
  })
})
