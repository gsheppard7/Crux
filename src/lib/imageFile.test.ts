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
})

describe('downloadText', () => {
  it('keeps the export readable long enough for a slow reader, then releases it', () => {
    vi.useFakeTimers()
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:test')
    const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})

    downloadText('route.crux.json', '{}')
    vi.advanceTimersByTime(EXPORT_URL_LIFETIME_MS - 1)
    expect(revoke).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(revoke).toHaveBeenCalledWith('blob:test')
  })
})
