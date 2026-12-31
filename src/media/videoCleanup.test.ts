import 'fake-indexeddb/auto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { saveClimb } from '../lib/library'
import { createEmptyRoute } from '../model/route'
import type { Route } from '../model/schema'
import type { Post } from '../social/posts'
import { localBoard } from '../social/store'
import { DRAFT_STORAGE_KEY, PARKED_PREFIX, parkClimb } from '../state/useRouteEditor'
import { cloneSharingBlobs, stubVideoDecoder } from '../test/video'
import { cleanUpVideos, dropVideo, protectVideos } from './videoCleanup'
import type { VideoRef } from './videoRef'
import { listVideoIds, saveVideo } from './videoStore'

const climb = (id: string, video: VideoRef | null): Route => ({ ...createEmptyRoute({ id, image: { name: '', width: 100, height: 100, dataUrl: null } }), video })
const post = (video: VideoRef): Post => ({
  id: 'post_1',
  author: { id: 'user_ada', name: 'Ada', bio: '' },
  created: 1,
  title: 'Arete',
  grade: '',
  place: '',
  caption: '',
  beta: '',
  moves: [],
  photo: 'data:image/png;base64,eA==',
  holds: [],
  video,
})
/** Write text to the library that this version cannot read. */
const putClimbData = (id: string, json: unknown) =>
  new Promise<void>((resolve, reject) => {
    const request = indexedDB.open('crux')
    request.onerror = () => reject(request.error)
    request.onsuccess = () => {
      const db = request.result
      const tx = db.transaction('climbData', 'readwrite')
      tx.objectStore('climbData').put(json, id)
      tx.oncomplete = () => {
        db.close()
        resolve()
      }
    }
  })

let video: VideoRef
const release: (() => void)[] = []

beforeEach(async () => {
  vi.stubGlobal('structuredClone', cloneSharingBlobs)
  vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:test')
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
  stubVideoDecoder()
  for (const name of ['crux', 'crux-community', 'crux-media']) {
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.deleteDatabase(name)
      request.onsuccess = () => resolve()
      request.onerror = () => reject(request.error)
    })
  }
  video = await saveVideo(new File(['climb'], 'send.mov', { type: 'video/quicktime' }))
})
afterEach(() => {
  for (const stop of release.splice(0)) stop()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('a dropped video', () => {
  it('is deleted when nothing refers to it, and other videos stay', async () => {
    const other = await saveVideo(new File(['other'], 'other.mov', { type: 'video/quicktime' }))
    await saveClimb(climb('without', null), { thumbnail: false })
    await cleanUpVideos()
    expect(await listVideoIds()).toHaveLength(2)
    dropVideo(video)
    await cleanUpVideos()
    // The other one has no reference either, but it may have been saved a moment ago.
    expect(await listVideoIds()).toEqual([other.id])
  })

  it.each<[string, () => Promise<unknown> | void]>([
    ['a saved climb', () => saveClimb(climb('saved', video), { thumbnail: false })],
    ['the draft', () => localStorage.setItem(DRAFT_STORAGE_KEY, JSON.stringify(climb('draft', video)))],
    ['a parked climb', () => void parkClimb({ route: climb('parked', video), editedAt: 1 })],
    ['a post', () => localBoard([{ table: 'posts', value: post(video) }])],
    ['a post that the feed cannot show', () => localBoard([{ table: 'posts', value: { ...post(video), title: '' } }])],
    ['an open or undo state', () => void release.push(protectVideos(() => [climb('open', null), climb('open', video)]))],
  ])('stays while %s refers to it', async (_name, refer) => {
    await refer()
    dropVideo(video)
    await cleanUpVideos()
    expect(await listVideoIds()).toEqual([video.id])
  })

  it('goes once its last reference is gone, without being dropped again', async () => {
    await saveClimb(climb('saved', video), { thumbnail: false })
    dropVideo(video)
    await cleanUpVideos()
    expect(await listVideoIds()).toEqual([video.id])
    await saveClimb(climb('saved', null), { thumbnail: false })
    await cleanUpVideos()
    expect(await listVideoIds()).toEqual([])
  })
})

describe('when something cannot be read', () => {
  it.each<[string, () => Promise<unknown> | void]>([
    ['a saved climb is damaged', () => putClimbData('saved', '{"video":')],
    ['a saved climb has no text', () => putClimbData('saved', 7)],
    ['a video reference is damaged', () => putClimbData('saved', '{"video":{"id":7}}')],
    ['a post has a damaged video reference', () => localBoard([{ table: 'posts', value: { ...post(video), video: { id: 7 } as unknown as VideoRef } }])],
    ['a parked climb is damaged', () => localStorage.setItem(`${PARKED_PREFIX}x`, 'not json')],
    [
      'the posts cannot be opened',
      () => {
        const open = indexedDB.open.bind(indexedDB)
        vi.spyOn(indexedDB, 'open').mockImplementation((name, version) => {
          if (name === 'crux-community') throw new Error('Broken')
          return open(name, version)
        })
      },
    ],
  ])('deletes nothing if %s', async (_name, damage) => {
    await saveClimb(climb('saved', null), { thumbnail: false })
    await damage()
    dropVideo(video)
    await cleanUpVideos({ leftovers: true })
    expect(await listVideoIds()).toEqual([video.id])
  })
})

it('also deletes what an earlier launch left behind, when asked to', async () => {
  const used = await saveVideo(new File(['used'], 'used.mov', { type: 'video/quicktime' }))
  await saveClimb(climb('saved', used), { thumbnail: false })
  await cleanUpVideos({ leftovers: true })
  expect(await listVideoIds()).toEqual([used.id])
})
