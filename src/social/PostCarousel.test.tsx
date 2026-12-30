import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen } from '@testing-library/react'
import type { VideoRef } from '../media/videoRef'
import { loadVideo } from '../media/videoStore'
import { PostCarousel } from './PostCarousel'
import type { Post } from './posts'

vi.mock('../media/videoStore', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../media/videoStore')>()),
  loadVideo: vi.fn(),
}))

const video: VideoRef = { id: 'video_1', name: 'send.mov', type: 'video/quicktime', size: 5, durationS: 12, width: 1080, height: 1920 }
const post: Post = {
  id: 'post_1',
  author: { id: 'user_ada', name: 'Ada', bio: '' },
  created: 5,
  title: 'Blue arete',
  grade: 'V4',
  place: '',
  caption: '',
  beta: '',
  moves: [],
  photo: 'data:image/png;base64,eA==',
  holds: [
    { id: 'a', label: '1', u: 0.1, v: 0.9 },
    { id: 'b', label: '2', u: 0.25, v: 0.75 },
  ],
}

/** jsdom has no media playback, so keep the paused state here. */
let paused = true
/** Reports how much of the video is on screen. */
let see: (ratio: number) => void = () => {}

const dot = (name: string) => screen.getByRole('button', { name })
const player = () => screen.findByLabelText<HTMLVideoElement>('Video of Blue arete')
const pages = () => screen.getByRole('group', { name: 'Pages' })

/** Scroll as a finger would. jsdom has no layout, so the page width is set here. */
function swipeTo(page: number) {
  const el = pages()
  Object.defineProperty(el, 'clientWidth', { configurable: true, value: 300 })
  fireEvent.touchStart(el)
  el.scrollLeft = page * 300
  fireEvent.scroll(el)
}

beforeEach(() => {
  paused = true
  vi.mocked(loadVideo).mockReset().mockResolvedValue({ blob: new Blob(['v']), poster: new Blob(['p']) })
  let count = 0
  vi.spyOn(URL, 'createObjectURL').mockImplementation(() => `blob:${++count}`)
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
  vi.spyOn(HTMLMediaElement.prototype, 'paused', 'get').mockImplementation(() => paused)
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(async function (this: HTMLMediaElement) {
    paused = false
    fireEvent.play(this)
  })
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(function (this: HTMLMediaElement) {
    paused = true
    fireEvent.pause(this)
  })
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      constructor(callback: (entries: { intersectionRatio: number }[]) => void) {
        see = (intersectionRatio) => callback([{ intersectionRatio }])
      }
      observe() {}
      disconnect() {}
    },
  )
})
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('without a video', () => {
  it.each([undefined, null])('shows only the photo (%s)', (none) => {
    render(<PostCarousel post={{ ...post, video: none }} alt="Wall" labels target="b" />)
    expect(screen.getByAltText('Wall')).toHaveAttribute('src', post.photo)
    expect(document.querySelector('.marker.hot')).toHaveTextContent('2')
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
    expect(document.querySelector('.carousel')).toBeNull()
  })
})

describe('with a video', () => {
  it('has the beta on page 1 and an inline, muted video on page 2', async () => {
    render(<PostCarousel post={{ ...post, video }} alt="Wall" labels target="b" />)
    expect(screen.getByAltText('Wall')).toBeInTheDocument()
    expect(document.querySelector('.marker.hot')).toHaveTextContent('2')
    const el = await player()
    expect(el).toHaveAttribute('src', 'blob:1')
    expect(el).toHaveAttribute('poster', 'blob:2')
    expect(el).toHaveAttribute('playsinline')
    expect(el.muted).toBe(true)
    expect(dot('Beta photo')).toHaveAttribute('aria-current', 'true')
    expect(dot('Climb video')).not.toHaveAttribute('aria-current')
  })

  it('changes page by swipe, dot and arrow key', async () => {
    render(<PostCarousel post={{ ...post, video }} alt="Wall" />)
    await player()
    swipeTo(1)
    expect(dot('Climb video')).toHaveAttribute('aria-current', 'true')
    swipeTo(0)
    expect(dot('Beta photo')).toHaveAttribute('aria-current', 'true')

    fireEvent.click(dot('Climb video'))
    expect(dot('Climb video')).toHaveAttribute('aria-current', 'true')
    expect(pages().scrollLeft).toBe(300)
    fireEvent.keyDown(pages(), { key: 'ArrowLeft' })
    expect(dot('Beta photo')).toHaveAttribute('aria-current', 'true')
    expect(pages().scrollLeft).toBe(0)
    fireEvent.keyDown(pages(), { key: 'ArrowRight' })
    expect(dot('Climb video')).toHaveAttribute('aria-current', 'true')
  })

  it('returns to the photo when the beta steps are opened', async () => {
    const view = render(<PostCarousel post={{ ...post, video }} alt="Wall" />)
    await player()
    swipeTo(1)
    view.rerender(<PostCarousel post={{ ...post, video }} alt="Wall" labels />)
    expect(pages().scrollLeft).toBe(0)
  })

  it('plays, pauses and turns the sound on', async () => {
    render(<PostCarousel post={{ ...post, video }} alt="Wall" />)
    const el = await player()
    fireEvent.click(dot('Play video'))
    expect(paused).toBe(false)
    fireEvent.click(dot('Turn sound on'))
    expect(el.muted).toBe(false)
    fireEvent.click(dot('Turn sound off'))
    expect(el.muted).toBe(true)
    fireEvent.click(dot('Pause video'))
    expect(paused).toBe(true)
    expect(dot('Play video')).toBeInTheDocument()
  })

  it('pauses when its page or its card leaves the screen', async () => {
    render(<PostCarousel post={{ ...post, video }} alt="Wall" />)
    await player()
    swipeTo(1)
    fireEvent.click(dot('Play video'))
    swipeTo(0)
    expect(paused).toBe(true)

    swipeTo(1)
    fireEvent.click(dot('Play video'))
    act(() => see(0.8))
    expect(paused).toBe(false)
    act(() => see(0.1))
    expect(paused).toBe(true)
  })

  it('releases its object URLs on unmount', async () => {
    const view = render(<PostCarousel post={{ ...post, video }} alt="Wall" />)
    await player()
    expect(URL.revokeObjectURL).not.toHaveBeenCalled()
    view.unmount()
    expect(vi.mocked(URL.revokeObjectURL).mock.calls).toEqual([['blob:1'], ['blob:2']])
  })

  it('says when the video is missing or cannot be played, and keeps the photo', async () => {
    vi.mocked(loadVideo).mockResolvedValue(null)
    const view = render(<PostCarousel post={{ ...post, video }} alt="Wall" />)
    expect(await screen.findByText('This video is no longer on this device.')).toBeInTheDocument()
    expect(screen.getByAltText('Wall')).toBeInTheDocument()
    view.unmount()

    vi.mocked(loadVideo).mockResolvedValue({ blob: new Blob(['v']), poster: null })
    render(<PostCarousel post={{ ...post, video }} alt="Wall" />)
    fireEvent.error(await player())
    expect(screen.getByText('This video cannot be played.')).toBeInTheDocument()
  })
})
