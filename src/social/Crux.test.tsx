import 'fake-indexeddb/auto'
import { useImperativeHandle, type Ref } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type { PostActions, StudioHandle } from '../App'
import { DEFAULT_CLIMBER } from '../climber/profile'
import { downloadText } from '../lib/imageFile'
import { deleteClimb, saveClimb } from '../lib/library'
import { createEmptyRoute, createHold, setSession } from '../model/route'
import type { Route } from '../model/schema'
import type { VideoRef } from '../media/videoRef'
import { deleteVideo, loadVideo, saveVideo, VideoError } from '../media/videoStore'
import { planStamp } from '../planner/stamp'
import { failNextWrite, storedPosts } from '../test/storage'
import { Crux } from './Crux'
import { localBoard } from './store'
import type { Activity, Post, Profile } from './posts'

/** Has its own tests. */
vi.mock('../media/videoStore', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../media/videoStore')>()),
  saveVideo: vi.fn(),
  loadVideo: vi.fn(),
  deleteVideo: vi.fn(),
}))

vi.mock('../lib/imageFile', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/imageFile')>()),
  downloadText: vi.fn(),
}))

/** What the studio was told about the climb being posted, and asked to open. */
const climb = { saveVideo: vi.fn(), markPosted: vi.fn() } satisfies PostActions
const openClimb = vi.fn(async (_id: string) => {})

/** Stands in for the editor, which has its own tests. App.flow.test.tsx has the two together. */
vi.mock('../App', () => ({
  default: function StudioStandIn({
    active,
    onPost,
    ref,
  }: {
    active?: boolean
    onPost?: (route: Route, actions: PostActions) => void
    ref?: Ref<StudioHandle>
  }) {
    useImperativeHandle(ref, () => ({ openClimb }), [])
    return (
      <div data-testid="studio" data-active={String(active)}>
        <input aria-label="Draft note" />
        <div role="toolbar">
          <span>Tools</span>
        </div>
        <div data-testid="editor-canvas">
          <span>Canvas</span>
        </div>
        <p>Studio panel</p>
        <button onClick={() => onPost?.(plannedRoute(), climb)}>Post</button>
      </div>
    )
  },
}))

const PHOTO = 'data:image/png;base64,eA=='

function plannedRoute(): Route {
  const route: Route = {
    ...createEmptyRoute({ image: { name: 'wall.jpg', width: 1000, height: 1000, dataUrl: PHOTO }, name: 'Wall photo 1' }),
    holds: [createHold({ id: 'a', label: '1', u: 0.1, v: 0.9 }), createHold({ id: 'b', label: '2', u: 0.25, v: 0.75 })],
  }
  const contacts = { LH: 'a', RH: 'b', LF: null, RF: null }
  const steps = [
    { title: 'Start on 1', limb: 'LH', contacts },
    { title: 'Right hand to 2', limb: 'RH', contacts },
  ]
  return setSession(route, {
    climber: DEFAULT_CLIMBER,
    avatarColor: '#ffffff',
    plan: { ok: true, warnings: [], betas: [{ steps }] },
    betaIndex: 0,
    stamp: planStamp(route, DEFAULT_CLIMBER),
  })
}

const ada: Profile = { id: 'user_ada', name: 'Ada', bio: 'Slab fan' }
const bo: Profile = { id: 'user_bo', name: 'Bo', bio: '' }
const arete: Post = {
  id: 'post_1',
  author: ada,
  created: 1_700_000_000_000,
  title: 'Blue arete',
  grade: 'V4',
  place: 'North Gym',
  caption: 'Third try',
  beta: 'Stay low',
  moves: [
    { title: 'Start on 1', target: 'a' },
    { title: 'Right hand to 2', target: 'b' },
  ],
  photo: PHOTO,
  holds: [
    { id: 'a', label: '1', u: 0.1, v: 0.9 },
    { id: 'b', label: '2', u: 0.25, v: 0.75 },
  ],
}

const click = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }))
const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } })
const dock = () => screen.findByRole('navigation', { name: 'Main' })
const currentTab = () => screen.getByRole('navigation', { name: 'Main' }).querySelector('[aria-current=page]')?.textContent
const enter = async (name: RegExp) => {
  fireEvent.click(await screen.findByRole('button', { name }))
  await dock()
}
const seed = () =>
  localBoard([
    { table: 'profiles', value: ada },
    { table: 'profiles', value: bo },
    { table: 'posts', value: arete },
  ])

/** Built by hand, because jsdom may not accept plain objects as touches. */
function touch(el: Element, kind: 'touchstart' | 'touchend', x: number, y: number) {
  const event = new Event(kind, { bubbles: true, cancelable: true })
  const points = [{ clientX: x, clientY: y }]
  Object.defineProperty(event, 'touches', { value: kind === 'touchstart' ? points : [] })
  Object.defineProperty(event, 'changedTouches', { value: points })
  fireEvent(el, event)
}
function swipe(el: Element, dx: number, dy = 0) {
  touch(el, 'touchstart', 200, 300)
  touch(el, 'touchend', 200 + dx, 300 + dy)
}

beforeEach(async () => {
  vi.mocked(downloadText).mockReset()
  for (const mock of [climb.saveVideo, climb.markPosted, openClimb]) mock.mockClear()
  await new Promise<void>((resolve, reject) => {
    const request = indexedDB.deleteDatabase('crux-community')
    request.onsuccess = () => resolve()
    request.onerror = () => reject(request.error)
  })
})
afterEach(() => {
  for (const name of ['share', 'canShare']) Reflect.deleteProperty(navigator, name)
})

describe('profiles', () => {
  it('creates, enters and switches profiles without implying an online account', async () => {
    const first = render(<Crux />)
    await screen.findByLabelText('Your climber name')
    expect(first.container.textContent).toMatch(/stay on this device/)
    expect(first.container.textContent).not.toMatch(/cloud|sync|sign in/i)
    type('Your climber name', ' Ada ')
    click('Create profile')
    await dock()

    click('Profile')
    expect(screen.getByRole('heading', { level: 2, name: 'Ada' })).toBeInTheDocument()
    click('Switch profile')
    click('Add profile')
    type('New profile name', 'Bo')
    click('Create profile')
    await dock()
    click('Profile')
    expect(screen.getByRole('heading', { level: 2, name: 'Bo' })).toBeInTheDocument()
    first.unmount()

    render(<Crux />)
    await enter(/^Ada/)
    click('Profile')
    expect(screen.getByRole('heading', { level: 2, name: 'Ada' })).toBeInTheDocument()
  })

  it('edits the name and bio', async () => {
    await seed()
    render(<Crux />)
    await enter(/^Bo/)
    click('Profile')
    click('Edit profile')
    type('Display name', 'Bodhi')
    type('Bio', 'Roof season')
    click('Save profile')
    expect(await screen.findByRole('heading', { level: 2, name: 'Bodhi' })).toBeInTheDocument()
    expect(screen.getByText('Roof season')).toBeInTheDocument()
    expect((await localBoard()).profiles).toContainEqual({ ...bo, name: 'Bodhi', bio: 'Roof season' })
  })
})

describe('navigation', () => {
  beforeEach(async () => {
    await seed()
    render(<Crux />)
    await enter(/^Ada/)
  })

  it('moves by tab, sets the transition direction, and keeps the editor mounted', () => {
    type('Draft note', 'keep me')
    for (const name of ['Climb', 'Saved', 'Profile', 'Feed']) {
      click(name)
      expect(currentTab()).toBe(name)
      expect(screen.getByTestId('studio').dataset.active).toBe(String(name === 'Climb'))
      if (name === 'Profile') expect(screen.getByRole('main').dataset.direction).toBe('forward')
    }
    expect(screen.getByRole('main').dataset.direction).toBe('back')
    expect(screen.getByLabelText('Draft note')).toHaveValue('keep me')
  })

  it('moves by swipe, one tab at a time, and stops at the ends', () => {
    swipe(screen.getByRole('heading', { level: 1 }), 120)
    expect(currentTab()).toBe('Feed')
    swipe(screen.getByRole('heading', { level: 1 }), -120)
    expect(currentTab()).toBe('Climb')
    swipe(screen.getByText('Studio panel'), -120)
    expect(currentTab()).toBe('Saved')
    swipe(screen.getByRole('heading', { level: 1 }), 120)
    expect(currentTab()).toBe('Climb')
  })

  it('ignores short and mostly vertical drags', () => {
    const heading = screen.getByRole('heading', { level: 1 })
    swipe(heading, -40)
    swipe(heading, -120, 100)
    expect(currentTab()).toBe('Feed')
  })

  it('leaves swipes to inputs, toolbars, the canvas, scrollers and dialogs', () => {
    swipe(screen.getByRole('button', { name: 'Bo' }), -120)
    expect(currentTab()).toBe('Feed')

    click('Climb')
    for (const el of [screen.getByLabelText('Draft note'), screen.getByText('Tools'), screen.getByText('Canvas')]) swipe(el, -120)
    expect(currentTab()).toBe('Climb')

    const panel = screen.getByText('Studio panel')
    panel.style.overflowX = 'auto'
    Object.defineProperty(panel, 'scrollWidth', { configurable: true, value: 500 })
    swipe(panel, -120)
    expect(currentTab()).toBe('Climb')

    click('Post')
    const dialog = screen.getByRole('dialog', { name: 'New post' })
    swipe(dialog, -120)
    swipe(dialog.parentElement!, -120)
    expect(currentTab()).toBe('Climb')
  })

  it('puts each page in one scroll container', () => {
    for (const name of ['Feed', 'Saved', 'Profile']) {
      click(name)
      const scrollers = document.querySelectorAll('.crux .scroller')
      expect(scrollers).toHaveLength(1)
      expect(scrollers[0]).toContainElement(screen.getByRole('heading', { level: 1, name }))
      expect(scrollers[0]).toContainElement(screen.getByText(/^Stored on this device/))
      expect(scrollers[0]).not.toContainElement(screen.getByRole('navigation', { name: 'Main' }))
    }
  })

  it('returns to where a page was scrolled', () => {
    const feed = screen.getByRole('main')
    feed.scrollTop = 240
    fireEvent.scroll(feed)
    click('Saved')
    expect(screen.getByRole('main').scrollTop).toBe(0)
    click('Feed')
    expect(screen.getByRole('main').scrollTop).toBe(240)
    click('Feed')
    expect(screen.getByRole('main').scrollTop).toBe(0)
  })
})

it('opens a draft in the studio from your own profile only', async () => {
  await seed()
  const studio = { step: 'size' as const, sizeSet: false, figure: null, postId: null }
  await saveClimb({ ...plannedRoute(), id: 'draft', name: 'Pink line', studio }, { thumbnail: false })
  render(<Crux />)
  await enter(/^Bo/)
  click('Ada')
  expect(screen.getByRole('region', { name: 'Ada’s profile' })).toBeInTheDocument()
  expect(screen.queryByRole('region', { name: 'Drafts' })).not.toBeInTheDocument()
  click('Back')
  click('Profile')
  const drafts = await screen.findByRole('region', { name: 'Drafts' })
  fireEvent.click(within(drafts).getByRole('button', { name: 'Open draft Pink line' }))
  await waitFor(() => expect(currentTab()).toBe('Climb'))
  expect(openClimb.mock.calls).toEqual([['draft']])
  await deleteClimb('draft')
})

it('puts the welcome page in a scroll container', async () => {
  render(<Crux />)
  expect((await screen.findByLabelText('Your climber name')).closest('.welcome > .scroller')).not.toBeNull()
})

describe('posts', () => {
  it('publishes a climb with its photo, grade, place, caption and beta', async () => {
    await seed()
    const first = render(<Crux />)
    await enter(/^Bo/)
    click('Climb')
    click('Post')
    const dialog = screen.getByRole('dialog', { name: 'New post' })
    expect(within(dialog).getByAltText('Climb preview')).toHaveAttribute('src', PHOTO)
    expect(within(dialog).getByText('Right hand to 2')).toBeInTheDocument()
    type('Climb name', 'Roof line')
    type('Difficulty', 'V6')
    type('Gym or location', 'South Gym')
    type('Caption', 'Finally')
    type('Intended beta', 'Heel early')
    click('Post climb')
    await screen.findByRole('article', { name: 'Roof line' })
    expect(currentTab()).toBe('Feed')
    first.unmount()

    render(<Crux />)
    await enter(/^Bo/)
    const card = screen.getByRole('article', { name: 'Roof line' })
    expect(within(card).getByAltText('Wall photo of Roof line')).toHaveAttribute('src', PHOTO)
    for (const text of ['V6', 'South Gym', 'Finally']) expect(within(card).getByText(text)).toBeInTheDocument()
    expect(card.querySelector('.carousel')).toBeNull()

    const markers = () => [...card.querySelectorAll<HTMLElement>('.marker')]
    expect(markers().map((m) => [m.style.left, m.style.top])).toEqual([
      ['10%', '90%'],
      ['25%', '75%'],
    ])
    fireEvent.click(within(card).getByRole('button', { name: 'View beta' }))
    expect(within(card).getByText('Heel early')).toBeInTheDocument()
    expect(within(card).getByText(/Beta is a suggestion/)).toBeInTheDocument()
    expect(within(card).getByText('Step 1 of 2')).toBeInTheDocument()
    expect(card.querySelector('.marker.hot')).toHaveTextContent('1')
    fireEvent.click(within(card).getByRole('button', { name: 'Next step' }))
    expect(within(card).getByText('Right hand to 2')).toBeInTheDocument()
    expect(card.querySelector('.marker.hot')).toHaveTextContent('2')
    expect(within(card).getByRole('button', { name: 'Next step' })).toBeDisabled()
  })

  it('keeps likes, comments and saves after a remount, and undoes likes and saves', async () => {
    await seed()
    const first = render(<Crux />)
    await enter(/^Bo/)
    click('Like (0)')
    await screen.findByRole('button', { name: 'Like (1)' })
    click('Save post')
    await waitFor(() => expect(screen.getByRole('button', { name: 'Save post' })).toHaveAttribute('aria-pressed', 'true'))
    click('Comments (0)')
    type('Add a comment', 'Strong!')
    click('Send')
    await screen.findByRole('button', { name: 'Comments (1)' })
    first.unmount()

    render(<Crux />)
    await enter(/^Bo/)
    expect(screen.getByRole('button', { name: 'Like (1)' })).toHaveAttribute('aria-pressed', 'true')
    click('Comments (1)')
    expect(screen.getByText('Strong!')).toBeInTheDocument()

    click('Saved')
    expect(screen.getByRole('article', { name: 'Blue arete' })).toBeInTheDocument()
    click('Like (1)')
    await screen.findByRole('button', { name: 'Like (0)' })
    click('Save post')
    expect(await screen.findByText('Keep a climb for later')).toBeInTheDocument()
    expect(screen.queryByRole('article')).not.toBeInTheDocument()
    expect((await localBoard()).activity.map((a) => a.kind)).toEqual(['comment'])
  })

  it('fills the Following feed from followed profiles, and keeps it after a remount', async () => {
    await seed()
    const first = render(<Crux />)
    await enter(/^Bo/)
    click('Following')
    expect(screen.getByText('Follow a climber')).toBeInTheDocument()
    click('Ada')
    const profile = screen.getByRole('region', { name: 'Ada’s profile' })
    expect(within(profile).getByText('Slab fan')).toBeInTheDocument()
    expect(screen.getByRole('article', { name: 'Blue arete' })).toBeInTheDocument()
    click('Follow')
    await screen.findByRole('button', { name: 'Unfollow' })
    expect(profile.querySelector('.stats')).toHaveTextContent('1 Posts1 Followers0 Following')
    click('Back')
    expect(currentTab()).toBe('Feed')
    first.unmount()

    render(<Crux />)
    await enter(/^Bo/)
    click('Following')
    expect(screen.getByRole('article', { name: 'Blue arete' })).toBeInTheDocument()
    click('Ada')
    click('Unfollow')
    await screen.findByRole('button', { name: 'Follow' })
    expect((await localBoard()).activity).toEqual([])
  })

  it('shares through the share sheet, or downloads the file, and says which', async () => {
    await seed()
    render(<Crux />)
    await enter(/^Bo/)
    click('Share climb')
    expect(await screen.findByText('Post file download started.')).toBeInTheDocument()
    expect(downloadText).toHaveBeenCalledTimes(1)

    const send = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'share', { configurable: true, value: send })
    Object.defineProperty(navigator, 'canShare', { configurable: true, value: () => true })
    click('Share climb')
    expect(await screen.findByText('Climb shared.')).toBeInTheDocument()
    expect(send).toHaveBeenCalledTimes(1)
    expect(downloadText).toHaveBeenCalledTimes(1)
  })
})

describe('climb videos', () => {
  const video: VideoRef = { id: 'video_1', name: 'send.mov', type: 'video/quicktime', size: 5, durationS: 12, width: 1080, height: 1920 }
  const other: VideoRef = { ...video, id: 'video_2', name: 'better.mov' }
  const seedVideo = () => localBoard([{ table: 'posts', value: { ...arete, video } }])
  const choose = () => fireEvent.change(screen.getByLabelText('Video file'), { target: { files: [new File(['x'], 'send.mov', { type: 'video/quicktime' })] } })
  const openComposer = async () => {
    await enter(/^Bo/)
    click('Climb')
    click('Post')
    return screen.getByRole('dialog', { name: 'New post' })
  }

  beforeEach(async () => {
    vi.mocked(saveVideo).mockReset().mockResolvedValue(video)
    vi.mocked(loadVideo).mockReset().mockResolvedValue({ blob: new Blob(['v']), poster: new Blob(['p']) })
    vi.mocked(deleteVideo).mockReset().mockResolvedValue(undefined)
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:test')
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
    await seed()
  })
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('previews and posts a video as the second page, and keeps text typed while it was saving', async () => {
    let finish = (_video: VideoRef) => {}
    vi.mocked(saveVideo).mockReturnValue(new Promise((resolve) => (finish = resolve)))
    const first = render(<Crux />)
    const dialog = await openComposer()
    expect(dialog.querySelector('.carousel')).toBeNull()
    choose()
    expect(screen.getByRole('button', { name: 'Post climb' })).toBeDisabled()
    type('Climb name', 'Roof line')
    finish(video)
    expect(await within(dialog).findByRole('button', { name: 'Climb video' })).toBeInTheDocument()
    expect(within(dialog).getByText(/left out of shared post files/)).toBeInTheDocument()
    await waitFor(() => expect(screen.getByRole('button', { name: 'Post climb' })).toBeEnabled())
    click('Post climb')
    await screen.findByRole('article', { name: 'Roof line' })
    expect(deleteVideo).not.toHaveBeenCalled()
    // The climb keeps the video, and is no longer a draft.
    const [{ id }] = (await localBoard()).posts
    expect(climb.saveVideo.mock.calls).toEqual([[video]])
    expect(climb.markPosted.mock.calls).toEqual([[id]])
    first.unmount()

    render(<Crux />)
    await enter(/^Bo/)
    const card = screen.getByRole('article', { name: 'Roof line' })
    expect(await within(card).findByLabelText('Video of Roof line')).toBeInTheDocument()
    expect((await localBoard()).posts.find((p) => p.title === 'Roof line')?.video).toEqual(video)
  })

  it('keeps everything entered when posting fails, and can try again', async () => {
    render(<Crux />)
    const dialog = await openComposer()
    choose()
    await waitFor(() => expect(screen.getByRole('button', { name: 'Post climb' })).toBeEnabled())
    type('Climb name', 'Roof line')
    type('Caption', 'Finally')
    failNextWrite('Full')
    click('Post climb')
    expect(await screen.findByText(/^Unable to save/)).toBeInTheDocument()
    expect(dialog).toBeInTheDocument()
    expect(screen.getByLabelText('Climb name')).toHaveValue('Roof line')
    expect(screen.getByLabelText('Caption')).toHaveValue('Finally')
    expect(within(dialog).getByText('send.mov')).toBeInTheDocument()
    expect(deleteVideo).not.toHaveBeenCalled()
    expect(climb.markPosted).not.toHaveBeenCalled()

    await waitFor(() => expect(screen.getByRole('button', { name: 'Post climb' })).toBeEnabled())
    click('Post climb')
    expect(await screen.findByRole('article', { name: 'Roof line' })).toBeInTheDocument()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('keeps the earlier video and the text when a replacement fails', async () => {
    render(<Crux />)
    const dialog = await openComposer()
    choose()
    await within(dialog).findByText('send.mov')
    type('Caption', 'Finally')
    vi.mocked(saveVideo).mockRejectedValue(new VideoError('storage-full'))
    await waitFor(() => expect(within(dialog).getByRole('button', { name: 'Replace' })).toBeEnabled())
    choose()
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('not enough free storage')
    expect(within(dialog).getByText('send.mov')).toBeInTheDocument()
    expect(screen.getByLabelText('Caption')).toHaveValue('Finally')
  })

  it('returns each change of the video to the climb, and leaves deleting a replaced one to it', async () => {
    render(<Crux />)
    const dialog = await openComposer()
    choose()
    await within(dialog).findByText('send.mov')
    vi.mocked(saveVideo).mockResolvedValue(other)
    await waitFor(() => expect(within(dialog).getByRole('button', { name: 'Replace' })).toBeEnabled())
    choose()
    await within(dialog).findByText('better.mov')
    await waitFor(() => expect(within(dialog).getByRole('button', { name: 'Remove' })).toBeEnabled())
    fireEvent.click(within(dialog).getByRole('button', { name: 'Remove' }))
    expect(climb.saveVideo.mock.calls).toEqual([[video], [other], [null]])
    click('Close')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(climb.markPosted).not.toHaveBeenCalled()
    expect(deleteVideo).not.toHaveBeenCalled()
  })

  it('leaves a sideways swipe to the two pages of a post', async () => {
    await seedVideo()
    render(<Crux />)
    await enter(/^Bo/)
    swipe(screen.getByAltText('Wall photo of Blue arete'), -120)
    expect(currentTab()).toBe('Feed')
    swipe(await screen.findByLabelText('Video of Blue arete'), -120)
    swipe(screen.getByRole('button', { name: 'Beta photo' }), -120)
    expect(currentTab()).toBe('Feed')
    click('Climb video')
    expect(screen.getByRole('button', { name: 'Climb video' })).toHaveAttribute('aria-current', 'true')
    expect(currentTab()).toBe('Feed')
  })

  it('leaves a sideways drag to the replay controls', async () => {
    const limb = (state: 'moving' | 'planted') => ({ state, hold: 'a' })
    const limbs = { LH: limb('planted'), RH: limb('planted'), LF: limb('planted'), RF: limb('planted') }
    const uv: number[] = Array(30).fill(5000)
    const replay: Post['replay'] = {
      version: 1,
      avatarColor: '#38bdf8',
      image: { width: 1000, height: 1000 },
      steps: [
        { limb: null, limbs, note: 'Start on 1', t: [0], uv },
        { limb: 'RH', limbs: { ...limbs, RH: limb('moving') }, note: 'Right hand to 1', t: [0, 1024], uv: [...uv, ...uv] },
      ],
    }
    await localBoard([{ table: 'posts', value: { ...arete, video, replay } }])
    render(<Crux />)
    await enter(/^Bo/)
    click('View beta')
    for (const el of [screen.getByRole('slider', { name: 'Replay position' }), screen.getByText('Step 1 of 2')]) swipe(el, -120)
    expect(currentTab()).toBe('Feed')
    expect(screen.getByRole('button', { name: 'Beta photo' })).toHaveAttribute('aria-current', 'true')
  })

  it('says that a shared file has no video', async () => {
    await seedVideo()
    render(<Crux />)
    await enter(/^Bo/)
    click('Share climb')
    expect(await screen.findByText('Post file download started. The video is not included.')).toBeInTheDocument()
    expect(vi.mocked(downloadText).mock.calls[0][1]).not.toContain('video_1')
  })

  it('deletes the video with its post, unless a climb still has it', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    await localBoard([
      { table: 'posts', value: { ...arete, video } },
      { table: 'posts', value: { ...arete, id: 'post_2', title: 'Second post', video: other } },
    ])
    await saveClimb({ ...plannedRoute(), id: 'owner', video }, { thumbnail: false })
    render(<Crux />)
    await enter(/^Ada/)
    for (const name of ['Blue arete', 'Second post']) {
      fireEvent.click(within(screen.getByRole('article', { name })).getByRole('button', { name: 'Delete' }))
      await waitFor(() => expect(screen.queryByRole('article', { name })).not.toBeInTheDocument())
    }
    await waitFor(() => expect(deleteVideo).toHaveBeenCalled())
    expect(new Set(vi.mocked(deleteVideo).mock.calls.flat())).toEqual(new Set(['video_2']))
    await deleteClimb('owner')
  })

  it('drops the video reference of an imported post, even a broken one', async () => {
    render(<Crux />)
    await enter(/^Bo/)
    const text = JSON.stringify({ format: 'crux-post-1', post: { ...arete, id: 'post_2', title: 'Imported slab', video: { id: 7 } } })
    fireEvent.change(screen.getByLabelText('Post file'), { target: { files: [new File([text], 'climb.crux-post.json')] } })
    expect(await screen.findByRole('article', { name: 'Imported slab' })).toBeInTheDocument()
    expect((await localBoard()).posts.find((p) => p.id === 'post_2')).not.toHaveProperty('video')
  })
})

describe('existing data', () => {
  it('opens a version 1 database', async () => {
    const save: Activity = { id: 'save_x1', user: bo.id, kind: 'save', target: arete.id, text: '', created: 1 }
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.open('crux-community', 1)
      request.onupgradeneeded = () => ['profiles', 'posts', 'activity'].forEach((k) => request.result.createObjectStore(k, { keyPath: 'id' }))
      request.onerror = () => reject(request.error)
      request.onsuccess = () => {
        const db = request.result
        const tx = db.transaction(['profiles', 'posts', 'activity'], 'readwrite')
        tx.objectStore('profiles').put(bo)
        tx.objectStore('posts').put(arete)
        tx.objectStore('activity').put(save)
        tx.oncomplete = () => {
          db.close()
          resolve()
        }
      }
    })
    render(<Crux />)
    await enter(/^Bo/)
    click('Saved')
    expect(screen.getByRole('article', { name: 'Blue arete' })).toBeInTheDocument()
  })

  it('imports a crux-post-1 file once, without letting it claim a local profile', async () => {
    await localBoard([{ table: 'profiles', value: ada }])
    render(<Crux />)
    await enter(/^Ada/)
    const choose = (text: string) => fireEvent.change(screen.getByLabelText('Post file'), { target: { files: [new File([text], 'climb.crux-post.json')] } })
    const file = JSON.stringify({ format: 'crux-post-1', post: arete })
    choose(file)
    expect(await screen.findByRole('article', { name: 'Blue arete' })).toBeInTheDocument()
    expect((await localBoard()).posts[0].author.id).toBe('import:user_ada')
    choose(file)
    expect(await screen.findByText('This climb is already in your feed.')).toBeInTheDocument()
    choose('{}')
    expect(await screen.findByRole('alert')).toHaveTextContent('Choose a Crux post file')
    expect((await localBoard()).posts).toHaveLength(1)
  })

  it('keeps a stored post that it cannot read when a file has the same ID', async () => {
    const unreadable = { id: arete.id, title: 7, caption: 'from another version' }
    await localBoard([
      { table: 'profiles', value: ada },
      { table: 'posts', value: unreadable as unknown as Post },
    ])
    render(<Crux />)
    await enter(/^Ada/)
    const text = JSON.stringify({ format: 'crux-post-1', post: arete })
    fireEvent.change(screen.getByLabelText('Post file'), { target: { files: [new File([text], 'climb.crux-post.json')] } })
    expect(await screen.findByRole('alert')).toHaveTextContent('already stored on this device. It was not changed.')
    expect(screen.queryByRole('article')).not.toBeInTheDocument()
    expect(await storedPosts()).toEqual([unreadable])
  })

  it('refuses a post whose author ID would be too long to read back, and stores nothing', async () => {
    await localBoard([{ table: 'profiles', value: ada }])
    render(<Crux />)
    await enter(/^Ada/)
    const choose = (authorId: string) => {
      const text = JSON.stringify({ format: 'crux-post-1', post: { ...arete, author: { ...ada, id: authorId } } })
      fireEvent.change(screen.getByLabelText('Post file'), { target: { files: [new File([text], 'climb.crux-post.json')] } })
    }
    choose('a'.repeat(94))
    expect(await screen.findByRole('alert')).toHaveTextContent('the ID of its author is too long')
    expect(await storedPosts()).toEqual([])
    // With the prefix, this one is exactly at the limit of 100.
    choose('a'.repeat(93))
    expect(await screen.findByRole('article', { name: 'Blue arete' })).toBeInTheDocument()
  })

  it('lets anyone on this device delete an imported post, but not the post of another local climber', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    await seed()
    render(<Crux />)
    await enter(/^Bo/)
    const text = JSON.stringify({ format: 'crux-post-1', post: { ...arete, id: 'post_2', title: 'Imported slab' } })
    fireEvent.change(screen.getByLabelText('Post file'), { target: { files: [new File([text], 'climb.crux-post.json')] } })
    const imported = await screen.findByRole('article', { name: 'Imported slab' })
    expect(within(screen.getByRole('article', { name: 'Blue arete' })).queryByRole('button', { name: 'Delete' })).not.toBeInTheDocument()
    fireEvent.click(within(imported).getByRole('button', { name: 'Delete' }))
    await waitFor(() => expect(screen.queryByRole('article', { name: 'Imported slab' })).not.toBeInTheDocument())
    expect((await localBoard()).posts.map((p) => p.id)).toEqual(['post_1'])
    vi.restoreAllMocks()
  })
})

// jsdom has no layout, so these check the source. They do not replace a look at a 390 px screen.
describe('social.css', () => {
  const source = async () => {
    // Read from disk, because Vitest replaces imported CSS with an empty string.
    const fs = await vi.importActual<{ readFileSync: (path: string, encoding: 'utf8') => string }>('node:fs')
    return fs.readFileSync('src/social/social.css', 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
  }
  /** Declarations of every rule with exactly this selector. */
  const rule = (css: string, selector: string) =>
    [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
      .filter(([, s]) => s.trim().replace(/\s+/g, ' ') === selector)
      .map(([, , body]) => body)
      .join('')

  it('has a fixed shell, momentum scrolling, safe areas and room for the tab bar', async () => {
    const css = await source()
    expect(rule(css, '.welcome, .crux')).toMatch(/height: 100dvh;[\s\S]*overflow: hidden/)
    const scroller = rule(css, '.scroller')
    for (const declaration of ['min-height: 0', 'overflow-y: auto', '-webkit-overflow-scrolling: touch', 'overscroll-behavior-y: contain']) {
      expect(scroller).toContain(declaration)
    }
    expect(rule(css, '.studio-space')).toMatch(/min-height: 0;[\s\S]*margin-bottom: var\(--dock-space\)/)
    expect(rule(css, '.stream')).toMatch(/safe-area-inset-top[\s\S]*var\(--dock-space\)/)
    expect(rule(css, '.intro')).toMatch(/safe-area-inset-top[\s\S]*safe-area-inset-bottom/)
    expect(css).toMatch(/--dock-space:[^;]*safe-area-inset-bottom/)
    expect(css).toContain('prefers-reduced-motion: reduce')
  })

  it('leaves editor styling to the editor and loads nothing from other sites', async () => {
    const css = await source()
    expect(css).not.toMatch(/\.(studio-controls|review|inspector)\b/)
    expect(css).not.toMatch(/\.studio(?![\w-])/)
    expect(css).not.toMatch(/https?:|url\(\s*['"]?\/\//)
    for (const token of ['--ink', '--surface', '--accent', '--muted', '--edge', '--color-stone-900', '--color-amber-500']) expect(css).toContain(`${token}:`)
    expect(css).toMatch(/^\.action \{/m)
  })
})
