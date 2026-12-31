import 'fake-indexeddb/auto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_CLIMBER } from '../climber/profile'
import { downloadText } from '../lib/imageFile'
import { createEmptyRoute, createHold, setSession } from '../model/route'
import type { Route } from '../model/schema'
import { planStamp } from '../planner/stamp'
import type { VideoRef } from '../media/videoRef'
import { emptyBoard, postSchema, share, shareSchema, snapshot, toggle, type Activity, type Post, type Profile } from './posts'
import { storedPosts } from '../test/storage'
import { localBoard, RecordExistsError } from './store'

vi.mock('../lib/imageFile', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/imageFile')>()),
  downloadText: vi.fn(),
}))

const ada: Profile = { id: 'user_ada', name: 'Ada', bio: '' }
const post: Post = {
  id: 'post_1',
  author: ada,
  created: 5,
  title: 'Blue arete',
  grade: 'V4',
  place: 'North Gym',
  caption: 'Third try',
  beta: 'Stay low',
  moves: [{ title: 'Right hand to 2', target: 'b' }],
  photo: 'data:image/png;base64,eA==',
  holds: [{ id: 'b', label: '2', u: 0.25, v: 0.75 }],
}
const video: VideoRef = { id: 'video_1', name: 'send.mov', type: 'video/quicktime', size: 5, durationS: null, width: null, height: null }

const stubNavigator = (name: 'share' | 'canShare' | 'clipboard', value: unknown) => Object.defineProperty(navigator, name, { configurable: true, value })

beforeEach(async () => {
  vi.mocked(downloadText).mockReset()
  await new Promise<void>((resolve, reject) => {
    const request = indexedDB.deleteDatabase('crux-community')
    request.onsuccess = () => resolve()
    request.onerror = () => reject(request.error)
  })
})
afterEach(() => {
  for (const name of ['share', 'canShare', 'clipboard']) Reflect.deleteProperty(navigator, name)
})

describe('snapshot', () => {
  const planned = (): Route => {
    const route: Route = {
      ...createEmptyRoute({ image: { name: 'wall.jpg', width: 1000, height: 1000, dataUrl: post.photo }, name: 'Blue arete' }),
      holds: [createHold({ id: 'a', label: '1', u: 0.1, v: 0.9 }), createHold({ id: 'b', label: '2', u: 0.25, v: 0.75 }), createHold({ id: 'x', u: 0.5, v: 0.5, inRoute: false })],
    }
    const contacts = { LH: 'a', RH: 'b', LF: { kind: 'hold', id: 'a' }, RF: { kind: 'smear', x: 0, y: 0 } }
    const steps = [
      { title: 'Start', limb: null, contacts },
      { title: 'Right hand to 2', limb: 'RH', contacts },
      { title: 'Left foot to 1', limb: 'LF', contacts },
      { title: 'Smear right foot', limb: 'RF', contacts },
    ]
    return setSession(route, {
      climber: DEFAULT_CLIMBER,
      avatarColor: '#ffffff',
      plan: { ok: true, warnings: [], betas: [{ steps }] },
      betaIndex: 0,
      stamp: planStamp(route, DEFAULT_CLIMBER),
    })
  }

  it('keeps the photo, normalized route holds and current planned steps', () => {
    const result = snapshot(planned(), ada)
    expect(result.photo).toBe(post.photo)
    expect(result.holds).toEqual([
      { id: 'a', label: '1', u: 0.1, v: 0.9 },
      { id: 'b', label: '2', u: 0.25, v: 0.75 },
    ])
    expect(result.moves.map((m) => m.target)).toEqual([null, 'b', 'a', null])
  })

  it('leaves out a plan made before the holds changed', () => {
    const route = planned()
    expect(snapshot({ ...route, holds: route.holds.slice(1) }, ada).moves).toEqual([])
  })

  it.each([
    ['no list of betas', { ok: true, warnings: [] }],
    ['a step without contacts', { ok: true, warnings: [], betas: [{ steps: [{ title: 'Start', limb: 'LH' }] }] }],
    ['steps that are not a list', { ok: true, warnings: [], betas: [{ steps: { 0: 'Start' } }] }],
    ['a beta that is null', { ok: true, warnings: [], betas: [null] }],
    ['a hand on an object', { ok: true, warnings: [], betas: [{ steps: [{ title: 'Start', limb: null, contacts: { LH: {}, RH: 'b', LF: null, RF: null } }] }] }],
    ['a foothold without an ID', { ok: true, warnings: [], betas: [{ steps: [{ title: 'Start', limb: 'LF', contacts: { LH: 'a', RH: 'b', LF: { kind: 'hold' }, RF: null } }] }] }],
    ['a title that is not text', { ok: true, warnings: [], betas: [{ steps: [{ title: {}, limb: null, contacts: { LH: 'a', RH: 'b', LF: null, RF: null } }] }] }],
  ])('posts the climb without its beta when the saved plan has %s', (_name, plan) => {
    const route = planned()
    const result = snapshot({ ...route, session: { ...route.session!, plan } }, ada)
    expect(result).toMatchObject({ title: 'Blue arete', photo: post.photo, moves: [] })
    expect(result.holds).toHaveLength(2)
  })

  it('takes an optional video', () => {
    expect(snapshot(planned(), ada, video).video).toEqual(video)
    expect(snapshot(planned(), ada).video).toBeNull()
  })
})

describe('post format', () => {
  it('opens posts from before videos, and posts with or without one', () => {
    for (const value of [post, { ...post, video: null }, { ...post, video }]) expect(postSchema.parse(value)).toEqual(value)
    expect(shareSchema.parse({ format: 'crux-post-1', post }).post).toEqual(post)
  })

  it('leaves the video out of post files', () => {
    expect(shareSchema.parse({ format: 'crux-post-1', post: { ...post, video } }).post).toEqual(post)
  })
})

describe('local board', () => {
  it('stores records, orders posts newest first, and removes them', async () => {
    await localBoard([
      { table: 'profiles', value: ada },
      { table: 'posts', value: post },
      { table: 'posts', value: { ...post, id: 'post_2', created: 9 } },
    ])
    expect((await localBoard()).posts.map((p) => p.id)).toEqual(['post_2', 'post_1'])
    const board = await localBoard([{ table: 'posts', value: post, remove: true }])
    expect(board.posts.map((p) => p.id)).toEqual(['post_2'])
    expect(board.profiles).toEqual([ada])
  })

  it('shows the good records beside bad ones, and leaves the bad ones as they are', async () => {
    const raw = {
      noTitle: { ...post, id: 'noTitle', title: 7 },
      noHolds: { id: 'noHolds', created: 'yesterday' },
      badReplay: { ...post, id: 'badReplay', replay: { version: 1, steps: 'none' } },
      noPhoto: { ...post, id: 'noPhoto', photo: null, video: { id: 7 } },
    }
    await localBoard([
      { table: 'posts', value: post },
      ...Object.values(raw).map((value) => ({ table: 'posts' as const, value: value as unknown as Post })),
      { table: 'profiles', value: ada },
      { table: 'profiles', value: { id: 'user_x' } as Profile },
      { table: 'activity', value: { id: 'like_x' } as Activity },
    ])
    const board = await localBoard([toggle(emptyBoard, ada.id, 'like', post.id)])
    expect(new Set(board.posts.map((p) => p.id))).toEqual(new Set(['post_1', 'badReplay', 'noPhoto']))
    expect(board.posts.find((p) => p.id === 'badReplay')).toEqual({ ...post, id: 'badReplay' })
    expect(board.posts.find((p) => p.id === 'noPhoto')).toEqual({ ...post, id: 'noPhoto', photo: '', video: null })
    expect(board.profiles).toEqual([ada])
    expect(board.activity).toHaveLength(1)

    const stored = await storedPosts()
    for (const record of Object.values(raw)) expect(stored).toContainEqual(record)
  })

  it('never replaces a record with an insert, readable or not, and takes back the changes made with it', async () => {
    const unreadable = { id: 'broken', created: 'yesterday' }
    await localBoard([
      { table: 'posts', value: post },
      { table: 'posts', value: unreadable as unknown as Post },
    ])
    for (const id of [post.id, 'broken']) {
      const insert = localBoard([
        { table: 'profiles', value: ada },
        { table: 'posts', value: { ...post, id, title: 'Other' }, insert: true },
      ])
      await expect(insert).rejects.toBeInstanceOf(RecordExistsError)
    }
    const stored = await storedPosts()
    expect(stored).toHaveLength(2)
    expect(stored).toContainEqual(post)
    expect(stored).toContainEqual(unreadable)
    expect((await localBoard()).profiles).toEqual([])
    expect((await localBoard([{ table: 'posts', value: { ...post, id: 'free' }, insert: true }])).posts).toHaveLength(2)
  })

  it('adds a reaction once on a fast double tap, and undoes it', async () => {
    const like = () => toggle(emptyBoard, ada.id, 'like', post.id)
    await localBoard([like()])
    const board = await localBoard([like()])
    expect(board.activity).toHaveLength(1)
    expect((await localBoard([toggle(board, ada.id, 'like', post.id)])).activity).toEqual([])
  })

  it('undoes a reaction stored with a random ID by an earlier release', async () => {
    const board = await localBoard([{ table: 'activity', value: { id: 'like_abc', user: ada.id, kind: 'like', target: post.id, text: '', created: 1 } }])
    expect((await localBoard([toggle(board, ada.id, 'like', post.id)])).activity).toEqual([])
  })
})

describe('share', () => {
  it('sends a post file through the share sheet', async () => {
    const send = vi.fn().mockResolvedValue(undefined)
    stubNavigator('share', send)
    stubNavigator('canShare', () => true)
    expect(await share(post)).toBe('shared')
    const [{ files }] = send.mock.calls[0] as [{ files: File[] }]
    expect(shareSchema.parse(JSON.parse(await files[0].text())).post).toEqual(post)
    expect(downloadText).not.toHaveBeenCalled()
  })

  it('does nothing more when the share sheet is cancelled', async () => {
    stubNavigator('share', vi.fn().mockRejectedValue(new DOMException('Cancelled', 'AbortError')))
    stubNavigator('canShare', () => true)
    expect(await share(post)).toBe('cancelled')
    expect(downloadText).not.toHaveBeenCalled()
  })

  it('downloads the file when there is no share sheet or it fails', async () => {
    expect(await share(post)).toBe('downloaded')
    stubNavigator('share', vi.fn().mockRejectedValue(new DOMException('Blocked', 'NotAllowedError')))
    stubNavigator('canShare', () => true)
    expect(await share(post)).toBe('downloaded')
    expect(downloadText).toHaveBeenCalledTimes(2)
  })

  it('copies the details when the download fails, and reports when that fails too', async () => {
    vi.mocked(downloadText).mockImplementation(() => {
      throw new Error('Blocked')
    })
    const writeText = vi.fn().mockResolvedValue(undefined)
    stubNavigator('clipboard', { writeText })
    expect(await share(post)).toBe('copied')
    expect(writeText.mock.calls[0][0]).toContain('1. Right hand to 2')
    stubNavigator('clipboard', undefined)
    expect(await share(post)).toBe('failed')
  })
})
