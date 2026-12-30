import { useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { VideoPicker } from './VideoPicker'
import type { VideoRef } from './videoRef'
import { deleteVideo, loadVideo, saveVideo, VideoError } from './videoStore'

vi.mock('./videoStore', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./videoStore')>()),
  saveVideo: vi.fn(),
  loadVideo: vi.fn(),
  deleteVideo: vi.fn(),
}))

const ref = (id: string): VideoRef => ({ id, name: `${id}.mov`, type: 'video/quicktime', size: 24 * 1024 * 1024, durationS: 72, width: 1080, height: 1920 })
const file = new File(['x'], 'send.mov', { type: 'video/quicktime' })

/** Holds the video, as the composer does. */
function Host({ initial = null, onChange }: { initial?: VideoRef | null; onChange?: (video: VideoRef | null) => void }) {
  const [video, setVideo] = useState(initial)
  return (
    <VideoPicker
      video={video}
      onChange={(next) => {
        setVideo(next)
        onChange?.(next)
      }}
    />
  )
}

const choose = (label = 'Video file') => fireEvent.change(screen.getByLabelText(label), { target: { files: [file] } })

beforeEach(() => {
  vi.mocked(saveVideo).mockReset().mockResolvedValue(ref('second'))
  vi.mocked(loadVideo).mockReset().mockResolvedValue({ blob: new Blob(['v']), poster: new Blob(['p']) })
  vi.mocked(deleteVideo).mockReset().mockResolvedValue(undefined)
  vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:poster')
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
})
afterEach(() => {
  vi.restoreAllMocks()
})

describe('VideoPicker', () => {
  it('offers the library and the camera with inputs iOS supports', () => {
    render(<Host />)
    expect(screen.getByLabelText('Video file')).toHaveAttribute('accept', 'video/*')
    expect(screen.getByLabelText('Video file')).not.toHaveAttribute('capture')
    expect(screen.getByLabelText('Video recording')).toHaveAttribute('accept', 'video/*')
    expect(screen.getByLabelText('Video recording')).toHaveAttribute('capture', 'environment')

    const click = vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(() => {})
    fireEvent.click(screen.getByRole('button', { name: 'Choose video' }))
    expect(click.mock.contexts).toEqual([screen.getByLabelText('Video file')])
    fireEvent.click(screen.getByRole('button', { name: 'Record video' }))
    expect(click.mock.contexts[1]).toBe(screen.getByLabelText('Video recording'))
  })

  it.each(['Video file', 'Video recording'])('is busy while saving from "%s", then shows the poster and details', async (label) => {
    let finish = (_video: VideoRef) => {}
    vi.mocked(saveVideo).mockReturnValue(new Promise((resolve) => (finish = resolve)))
    const view = render(<Host />)
    choose(label)
    expect(saveVideo).toHaveBeenCalledWith(file)
    expect(screen.getByRole('status')).toHaveTextContent('Saving video…')
    expect(screen.getByRole('button', { name: 'Choose video' })).toBeDisabled()

    await act(async () => finish(ref('second')))
    expect(await screen.findByAltText('Video thumbnail')).toHaveAttribute('src', 'blob:poster')
    expect(screen.getByText('1:12 · 24 MB')).toBeInTheDocument()
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
    view.unmount()
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:poster')
  })

  it('replaces and removes without deleting a video something else may use', async () => {
    const onChange = vi.fn()
    render(<Host initial={ref('first')} onChange={onChange} />)
    expect(screen.getByRole('button', { name: 'Replace' })).toBeInTheDocument()
    choose()
    await waitFor(() => expect(onChange).toHaveBeenCalledWith(ref('second')))
    expect(await screen.findByText('second.mov')).toBeInTheDocument()
    await waitFor(() => expect(screen.getByRole('button', { name: 'Remove' })).toBeEnabled())
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }))
    expect(onChange).toHaveBeenLastCalledWith(null)
    expect(screen.getByRole('button', { name: 'Choose video' })).toBeInTheDocument()
    expect(deleteVideo).not.toHaveBeenCalled()
  })

  it.each([
    ['too-large', /larger than 500 MB/],
    ['unsupported', /cannot be played as a video/],
    ['storage-full', /not enough free storage/],
  ] as const)('explains a %s failure and keeps the earlier video', async (code, message) => {
    const onChange = vi.fn()
    vi.mocked(saveVideo).mockRejectedValue(new VideoError(code))
    render(<Host initial={ref('first')} onChange={onChange} />)
    choose()
    expect(await screen.findByRole('alert')).toHaveTextContent(message)
    expect(screen.getByText('first.mov')).toBeInTheDocument()
    expect(onChange).not.toHaveBeenCalled()
  })

  it('shows a placeholder without a poster, and says when the video is gone', async () => {
    vi.mocked(loadVideo).mockResolvedValue({ blob: new Blob(['v']), poster: null })
    const view = render(<Host initial={ref('first')} />)
    await act(async () => {})
    expect(screen.queryByAltText('Video thumbnail')).not.toBeInTheDocument()
    expect(screen.getByText('first.mov')).toBeInTheDocument()
    view.unmount()

    vi.mocked(loadVideo).mockResolvedValue(null)
    render(<Host initial={ref('first')} />)
    expect(await screen.findByText(/no longer on this device/)).toBeInTheDocument()
  })

  it('deletes a video that finishes saving after the picker has closed', async () => {
    let finish = (_video: VideoRef) => {}
    vi.mocked(saveVideo).mockReturnValue(new Promise((resolve) => (finish = resolve)))
    const onChange = vi.fn()
    const view = render(<Host onChange={onChange} />)
    choose()
    view.unmount()
    finish(ref('second'))
    await waitFor(() => expect(deleteVideo).toHaveBeenCalledWith('second'))
    expect(onChange).not.toHaveBeenCalled()
  })
})
