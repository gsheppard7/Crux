import 'fake-indexeddb/auto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createEmptyRoute, createHold, addHold, newRouteFromPhoto, setSession } from '../model/route'
import { DEFAULT_CLIMBER } from '../climber/profile'
import { emptySession, sessionFromParts } from '../model/session'
import { DEFAULT_AVATAR_COLOR } from '../ui/avatarTheme'
import type { Hold, Route, Studio, VideoRef } from '../model/schema'
import { serializeRoute } from '../model/serialize'
import { duplicateRoute, planStamp } from '../planner/stamp'
import version1Climb from '../../fixtures/minimal-route.crux.json?raw'
import { failNextWrite } from '../test/storage'
import { imageSignature, photoSignature } from '../model/photo'
import {
  deleteClimb,
  draftProgress,
  isDraft,
  listClimbs,
  listRoutesForPhoto,
  loadClimb,
  loadClimbPhoto,
  onLibraryChange,
  saveClimb,
  savedVideoIds,
  type ClimbMeta,
  type DraftProgress,
} from './library'

/** Minimal valid 1×1 PNG as a data URL. */
const TINY_PNG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='
/** Another photo with the same encoded length. */
const OTHER_PNG = TINY_PNG.replace('mP8z8BQ', 'mNk+M9Q')

/** A save that must be written, not overtaken. */
async function mustSave(route: Route) {
  const meta = await saveClimb(route)
  if (!meta) throw new Error('The save was overtaken.')
  return meta
}

function minimalRoute(id = 'r_lib_1') {
  let route = createEmptyRoute({
    id,
    name: 'Library Test',
    now: '2026-03-01T00:00:00.000Z',
    image: { name: 'tiny.png', width: 1, height: 1, dataUrl: TINY_PNG },
  })
  route = { ...route, grade: 'V2', wall: { ...route.wall, angleDeg: 15 } }
  route = addHold(route, createHold({ id: 'h1', u: 0.4, v: 0.6, label: '1' }))
  return route
}

/** Open the database directly. Without a version, as it is now. */
function openRaw(version?: number, upgrade?: (db: IDBDatabase) => void): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open('crux', version)
    open.onupgradeneeded = () => upgrade?.(open.result)
    open.onerror = () => reject(open.error)
    open.onsuccess = () => resolve(open.result)
  })
}

/** The library as the first version of the app left it, with each photo inside its climb. */
async function createVersion1(climbs: { id: string; json: string; meta?: ClimbMeta }[]) {
  const db = await openRaw(1, (created) => {
    created.createObjectStore('climbs', { keyPath: 'id' })
    created.createObjectStore('climbData')
  })
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(['climbs', 'climbData'], 'readwrite')
    for (const { id, json, meta } of climbs) {
      if (meta) tx.objectStore('climbs').put(meta)
      tx.objectStore('climbData').put(json, id)
    }
    tx.onabort = () => reject(tx.error)
    tx.oncomplete = () => resolve()
  })
  db.close()
}

/** A route as version 1 of the library and version 2 of the route format stored it. */
function version1Row(route: Route) {
  const meta: ClimbMeta = {
    id: route.id,
    name: route.name,
    grade: route.grade,
    updatedAt: '2026-11-15T00:00:00.000Z',
    holdCount: route.holds.length,
    angleDeg: route.wall.angleDeg,
    thumbDataUrl: 'data:image/jpeg;base64,THUMB',
    imageSignature: imageSignature(route.image),
    editedAt: 5,
  }
  return { id: route.id, json: JSON.stringify({ ...JSON.parse(serializeRoute(route)), schemaVersion: 2 }), meta }
}

/** What is really stored: the signatures of the photos, and the text of each climb. */
async function stored() {
  const db = await openRaw()
  try {
    return await new Promise<{ photos: IDBValidKey[]; climbs: string[] }>((resolve, reject) => {
      const tx = db.transaction(['photos', 'climbData'], 'readonly')
      const photos = tx.objectStore('photos').getAllKeys()
      const climbs: IDBRequest<string[]> = tx.objectStore('climbData').getAll()
      tx.onabort = () => reject(tx.error)
      tx.oncomplete = () => resolve({ photos: photos.result, climbs: climbs.result })
    })
  } finally {
    db.close()
  }
}

beforeEach(async () => {
  await new Promise<void>((resolve, reject) => {
    const req = indexedDB.deleteDatabase('crux')
    req.onsuccess = () => resolve()
    req.onerror = () => reject(req.error ?? new Error('deleteDatabase failed'))
    req.onblocked = () => resolve()
  })
})

afterEach(() => vi.restoreAllMocks())

describe('climb library', () => {
  it('save / list / load / delete round-trips a route', async () => {
    expect(await listClimbs()).toEqual([])

    const route = minimalRoute()
    const meta = await mustSave(route)
    expect(meta.id).toBe(route.id)
    expect(meta.name).toBe('Library Test')
    expect(meta.grade).toBe('V2')
    expect(meta.holdCount).toBe(1)
    expect(meta.angleDeg).toBe(15)
    expect(meta.imageSignature).toBe(imageSignature(route.image))
    expect(meta.updatedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/)

    const listed = await listClimbs()
    expect(listed).toHaveLength(1)
    expect(listed[0].id).toBe(route.id)

    const loaded = await loadClimb(route.id)
    expect(loaded.id).toBe(route.id)
    expect(loaded.name).toBe('Library Test')
    expect(loaded.holds).toHaveLength(1)
    expect(loaded.holds[0].id).toBe('h1')
    expect(loaded.image.dataUrl).toBe(TINY_PNG)
    expect(loaded.wall.angleDeg).toBe(15)

    await deleteClimb(route.id)
    expect(await listClimbs()).toEqual([])
    await expect(loadClimb(route.id)).rejects.toThrow(/not found/i)
  })

  it('persists session (climber, avatar color, beta plan) with the route', async () => {
    const plan = {
      ok: true as const,
      betas: [],
      warnings: [],
      stats: { expanded: 0, ms: 0 },
    }
    const route = setSession(
      minimalRoute('r_session'),
      sessionFromParts(DEFAULT_CLIMBER, DEFAULT_AVATAR_COLOR, plan, 0, 'stamp-1'),
    )
    await saveClimb(route)
    const loaded = await loadClimb(route.id)
    expect(loaded.session?.climber.name).toBe(DEFAULT_CLIMBER.name)
    expect(loaded.session?.avatarColor).toBe(DEFAULT_AVATAR_COLOR)
    expect(loaded.session?.stamp).toBe('stamp-1')
    expect(loaded.session?.plan).toMatchObject({ ok: true })
  })

  it('lists climbs newest-first and reuses thumbs when the image is unchanged', async () => {
    const older = minimalRoute('r_old')
    const newer = minimalRoute('r_new')
    newer.name = 'Newer climb'

    const first = await mustSave(older)
    await new Promise((r) => setTimeout(r, 5))
    await saveClimb(newer)

    const listed = await listClimbs()
    expect(listed.map((c) => c.id)).toEqual(['r_new', 'r_old'])

    const again = await mustSave({ ...older, name: 'Renamed', grade: 'V3' })
    expect(again.imageSignature).toBe(first.imageSignature)
    expect(again.thumbDataUrl).toBe(first.thumbDataUrl)
    expect(again.name).toBe('Renamed')
    expect(again.grade).toBe('V3')
  })

  it('returns holds with exactly the normalized coordinates that were saved', async () => {
    const outline = [
      { u: 0.1234567890123, v: 0.2 },
      { u: 1 / 3, v: 0.2 },
      { u: 0.2, v: 2 / 3 },
    ]
    const route = addHold(
      minimalRoute('r_coords'),
      createHold({ id: 'h2', u: 1 / 3, v: 0.9876543210987, radius: 0.0217, outline, source: 'model' }),
    )
    await saveClimb(route)
    expect((await loadClimb(route.id)).holds).toEqual(route.holds)
  })

  it('keeps the stored photo when the same climb is saved without one', async () => {
    const route = minimalRoute('r_keep_photo')
    await saveClimb(route)
    await saveClimb({ ...route, name: 'Edited', image: { ...route.image, dataUrl: null } })
    const loaded = await loadClimb(route.id)
    expect(loaded.name).toBe('Edited')
    expect(loaded.image.dataUrl).toBe(TINY_PNG)
    expect(await loadClimbPhoto(route.id)).toEqual(route.image)
  })

  it('does not put an old photo under a route made on a different one', async () => {
    const route = minimalRoute('r_other_photo')
    await saveClimb(route)
    await saveClimb({ ...route, image: { name: 'other.png', width: 2, height: 3, dataUrl: null } })
    expect((await loadClimb(route.id)).image).toEqual({ name: 'other.png', width: 2, height: 3, dataUrl: null })
    expect(await loadClimbPhoto(route.id)).toBeNull()
  })

  it('tells photos apart when name, size and encoded length all match', () => {
    const { image } = minimalRoute()
    expect(OTHER_PNG).toHaveLength(TINY_PNG.length)
    expect(imageSignature({ ...image, dataUrl: OTHER_PNG })).not.toBe(imageSignature(image))
    expect(imageSignature({ ...image })).toBe(imageSignature(image))
  })

  it.each([
    ['of another encoded length', `${TINY_PNG}AAAA`],
    ['of the same encoded length', OTHER_PNG],
  ])('does not restore a same-named photo when the holds were placed on one %s', async (_name, dataUrl) => {
    const route = minimalRoute('r_replaced')
    await saveClimb(route)
    const signature = imageSignature({ ...route.image, dataUrl })
    await saveClimb({ ...route, name: 'Newer holds', image: { ...route.image, dataUrl: null, signature } })
    const loaded = await loadClimb(route.id)
    expect(loaded.name).toBe('Newer holds')
    expect(loaded.image.dataUrl).toBeNull()
    // Still known after reopening, so a photo saved later is not taken for it either.
    expect(loaded.image.signature).toBe(signature)
  })

  it('opens a climb stored in the version 1 format with unchanged coordinates', async () => {
    await createVersion1([{ id: 'fixture-minimal', json: version1Climb }])
    const place = ({ id, u, v, radius }: Pick<Hold, 'id' | 'u' | 'v' | 'radius'>) => ({ id, u, v, radius })
    const stored = JSON.parse(version1Climb) as { holds: Hold[] }

    const loaded = await loadClimb('fixture-minimal')
    expect(loaded.holds.map(place)).toEqual(stored.holds.map(place))
    await saveClimb(loaded)
    expect((await loadClimb('fixture-minimal')).holds).toEqual(loaded.holds)
  })

  it('does not let a save still in progress bring back a deleted climb', async () => {
    const route = minimalRoute('r_deleted')
    await saveClimb(route, { thumbnail: false })
    const slow = saveClimb({ ...route, name: 'Late' })
    await deleteClimb(route.id)
    await slow
    expect(await listClimbs()).toEqual([])
    await expect(loadClimb(route.id)).rejects.toThrow(/not found/i)
  })

  it('does not let a slow older save replace a newer one', async () => {
    const route = minimalRoute('r_order')
    // The first save waits for a thumbnail; the second, as on hide, does not.
    const slow = saveClimb({ ...route, name: 'Older' })
    const quick = saveClimb({ ...route, name: 'Newer' }, { thumbnail: false })
    expect(await quick).toMatchObject({ name: 'Newer' })
    expect(await slow).toBeNull() // Nothing was written, so it must not claim success.
    expect((await loadClimb(route.id)).name).toBe('Newer')
  })

  it('still writes an older save when the newer one failed', async () => {
    const route = minimalRoute('r_newer_failed')
    failNextWrite('Storage is full')
    const slow = saveClimb({ ...route, name: 'Older' })
    const quick = saveClimb({ ...route, name: 'Newer' }, { thumbnail: false })
    await expect(quick).rejects.toThrow('Storage is full')
    expect(await slow).toMatchObject({ name: 'Older' })
    expect((await loadClimb(route.id)).name).toBe('Older')
  })
})

describe('upgrading a library whose climbs hold their own photos', () => {
  it('opens them unchanged, and moves the photo over when the climb is saved', async () => {
    const route = minimalRoute('r_v1')
    await createVersion1([version1Row(route), version1Row({ ...minimalRoute('r_v1_other'), name: 'Other' })])

    expect((await listClimbs()).map((c) => [c.id, c.thumbDataUrl, isDraft(c)])).toEqual([
      ['r_v1', 'data:image/jpeg;base64,THUMB', false],
      ['r_v1_other', 'data:image/jpeg;base64,THUMB', false],
    ])
    const opened = await loadClimb(route.id)
    expect(opened).toMatchObject({ schemaVersion: 3, name: route.name, holds: route.holds, image: route.image, wall: route.wall })
    expect(await loadClimbPhoto(route.id)).toEqual(route.image)
    expect((await stored()).photos).toEqual([])

    // The thumbnail is kept too.
    expect(await mustSave({ ...opened, name: 'Saved again' })).toMatchObject({ thumbDataUrl: 'data:image/jpeg;base64,THUMB' })
    const after = await stored()
    expect(after.photos).toEqual([imageSignature(route.image)])
    expect(after.climbs.filter((text) => text.includes(TINY_PNG))).toHaveLength(1)
    expect(await loadClimb(route.id)).toMatchObject({ name: 'Saved again', holds: route.holds, image: route.image })
    expect((await loadClimb('r_v1_other')).image.dataUrl).toBe(TINY_PNG)
  })

  it('keeps the photo of a climb that has not moved over when another route of it is deleted', async () => {
    const route = minimalRoute('r_v1')
    await createVersion1([version1Row(route)])
    await saveClimb({ ...route, id: 'r_second' })
    await deleteClimb('r_second')
    expect((await loadClimb(route.id)).image.dataUrl).toBe(TINY_PNG)
  })

  it('says so when another tab blocks the upgrade, loses nothing, and works once that tab is closed', async () => {
    const route = minimalRoute('r_blocked')
    await createVersion1([version1Row(route)])
    const otherTab = await openRaw(1)
    await expect(listClimbs()).rejects.toThrow(/another tab/)
    otherTab.close()
    expect((await listClimbs()).map((c) => c.id)).toEqual([route.id])
    expect((await loadClimb(route.id)).image.dataUrl).toBe(TINY_PNG)
  })

  it('waits for another tab that closes in time', async () => {
    await createVersion1([version1Row(minimalRoute('r_waits'))])
    const otherTab = await openRaw(1)
    const listing = listClimbs()
    setTimeout(() => otherTab.close(), 50)
    expect(await listing).toHaveLength(1)
  })
})

describe('several routes of one photo', () => {
  const first = () => minimalRoute('r_first')
  const signature = imageSignature(first().image)

  it('stores the photo once, and deletes it with the last route that uses it', async () => {
    const second = { ...newRouteFromPhoto(first(), '2026-04-01T00:00:00.000Z'), name: 'Second' }
    const copy = duplicateRoute(first(), '2026-05-01T00:00:00.000Z')
    for (const r of [copy, second, first()]) await mustSave(r)
    expect((await stored()).photos).toEqual([signature])
    expect((await stored()).climbs.join()).not.toContain('data:image')
    // In the order they were made, whichever was saved last.
    expect((await listRoutesForPhoto(signature)).map((c) => c.id)).toEqual(['r_first', second.id, copy.id])

    await deleteClimb('r_first')
    await deleteClimb(copy.id)
    expect((await stored()).photos).toEqual([signature])
    expect((await loadClimb(second.id)).image).toEqual(first().image)

    await deleteClimb(second.id)
    expect(await stored()).toEqual({ photos: [], climbs: [] })
  })

  it('keeps another photo apart, and drops a replaced one only when no route uses it', async () => {
    const other = { ...first().image, dataUrl: OTHER_PNG }
    await saveClimb(first())
    await saveClimb({ ...first(), id: 'r_second' })
    await saveClimb({ ...first(), image: other })
    expect((await stored()).photos).toHaveLength(2)
    expect((await loadClimb('r_second')).image.dataUrl).toBe(TINY_PNG)
    expect((await listRoutesForPhoto(signature)).map((c) => c.id)).toEqual(['r_second'])

    await saveClimb({ ...first(), id: 'r_second', image: other })
    expect((await stored()).photos).toEqual([imageSignature(other)])
    expect((await loadClimb('r_first')).image.dataUrl).toBe(OTHER_PNG)
  })

  it('finds the photo of a new route that lost it before its first save', async () => {
    await saveClimb(first())
    const route = newRouteFromPhoto(first())
    const image = { ...route.image, dataUrl: null, signature }
    expect(photoSignature(image)).toBe(signature)
    expect(await loadClimbPhoto(route.id, signature)).toEqual(first().image)
    expect(await loadClimbPhoto(route.id)).toBeNull()
    await saveClimb({ ...route, image })
    expect((await loadClimb(route.id)).image).toEqual(first().image)
  })

  it('does not group climbs without a photo', async () => {
    for (const id of ['a', 'b']) await saveClimb({ ...minimalRoute(id), image: { name: '', width: 1, height: 1, dataUrl: null } })
    expect(await listRoutesForPhoto('')).toEqual([])
  })
})

describe('a write that fails halfway', () => {
  it('leaves the old climb and its photo readable, and stores no part of the new one', async () => {
    const route = minimalRoute('r_aborted')
    await saveClimb(route)
    const before = await stored()
    const { put } = IDBObjectStore.prototype
    const spy = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (this: IDBObjectStore, value: unknown, key?: IDBValidKey) {
      const request = put.call(this, value, key)
      if (this.name === 'climbData') this.transaction.abort()
      return request
    })
    const next = { ...route, name: 'Never stored', image: { ...route.image, dataUrl: OTHER_PNG } }
    await expect(saveClimb(next)).rejects.toThrow()
    spy.mockRestore()

    expect(await stored()).toEqual(before)
    expect((await listClimbs()).map((c) => c.name)).toEqual([route.name])
    expect(await loadClimb(route.id)).toMatchObject({ name: route.name, image: route.image })
    // A retry works.
    await mustSave(next)
    expect(await loadClimb(route.id)).toMatchObject({ name: 'Never stored', image: { dataUrl: OTHER_PNG } })
  })
})

describe('drafts', () => {
  const video: VideoRef = { id: 'v1', name: 'send.mov', type: 'video/quicktime', size: 10, durationS: 3, width: 1080, height: 1920 }
  const studio: Studio = { step: 'beta', sizeSet: false, figure: { u: 0.3, v: 0.9 }, postId: null }
  const withBeta = (r: Route): Route => ({
    ...r,
    session: { ...emptySession(DEFAULT_CLIMBER), plan: { ok: true, betas: [{}], warnings: [] }, stamp: planStamp(r, DEFAULT_CLIMBER) },
  })
  const sized = (r: Route): Route => ({ ...r, studio: { ...studio, sizeSet: true } })
  const none = { holds: false, size: false, beta: false, video: false, ready: false }

  it.each<[string, (r: Route) => Route, Partial<DraftProgress>]>([
    ['a photo only', (r) => ({ ...r, holds: [] }), {}],
    ['holds, but none in the route', (r) => ({ ...r, holds: r.holds.map((h) => ({ ...h, inRoute: false })) }), {}],
    ['holds in the route', (r) => r, { holds: true }],
    ['the climber sized', sized, { holds: true, size: true }],
    ['a scale set another way', (r) => ({ ...r, wall: { ...r.wall, scaleSource: 'wall-width' } }), { holds: true, size: true }],
    ['a beta but no size', withBeta, { holds: true, beta: true }],
    ['a beta made before the last edit', (r) => ({ ...withBeta(sized(r)), footRule: 'route-only' }), { holds: true, size: true }],
    ['only a video', (r) => ({ ...r, holds: [], video }), { video: true }],
    ['everything but a video', (r) => withBeta(sized(r)), { holds: true, size: true, beta: true, ready: true }],
    ['everything', (r) => ({ ...withBeta(sized(r)), video }), { holds: true, size: true, beta: true, video: true, ready: true }],
    [
      'everything but the photo',
      (r) => withBeta(sized({ ...r, image: { ...r.image, dataUrl: null } })),
      { holds: true, size: true, beta: true },
    ],
  ])('knows the progress with %s', (_name, change, expected) => {
    expect(draftProgress(change(minimalRoute()))).toEqual({ ...none, ...expected })
  })

  it('lists a climb as a draft with its step and progress until it is posted, and reopens it at the same place', async () => {
    const draft: Route = { ...minimalRoute('r_draft'), studio, video }
    const meta = await mustSave(draft)
    expect(isDraft(meta)).toBe(true)
    expect((await listClimbs())[0]).toMatchObject({ step: 'beta', postId: null, progress: { ...none, holds: true, video: true } })
    expect(await loadClimb('r_draft')).toMatchObject({ studio, video })

    const posted = await mustSave({ ...draft, studio: { ...studio, step: 'post', postId: 'post_1' } })
    expect(posted).toMatchObject({ step: 'post', postId: 'post_1' })
    expect(isDraft(posted)).toBe(false)
  })

  it('does not take a climb without studio data for a draft', async () => {
    expect(isDraft(await mustSave(minimalRoute()))).toBe(false)
  })

  it('lists the videos of saved climbs, and refuses when a climb cannot be read', async () => {
    await saveClimb({ ...minimalRoute('r_video'), video })
    await saveClimb(minimalRoute('r_silent'))
    expect(await savedVideoIds()).toEqual(['v1'])

    const db = await openRaw()
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction('climbData', 'readwrite')
      tx.objectStore('climbData').put('{ damaged', 'r_silent')
      tx.onabort = () => reject(tx.error)
      tx.oncomplete = () => resolve()
    })
    db.close()
    await expect(savedVideoIds()).rejects.toThrow()
  })

  it('tells listeners about each save and delete that was written, until they stop', async () => {
    const listener = vi.fn()
    const stop = onLibraryChange(listener)
    try {
      await saveClimb(minimalRoute())
      expect(listener).toHaveBeenCalledTimes(1)
      failNextWrite('Storage is full')
      await expect(saveClimb(minimalRoute())).rejects.toThrow('Storage is full')
      expect(listener).toHaveBeenCalledTimes(1)
      await deleteClimb(minimalRoute().id)
      expect(listener).toHaveBeenCalledTimes(2)
    } finally {
      stop()
    }
    await saveClimb(minimalRoute())
    expect(listener).toHaveBeenCalledTimes(2)
  })
})
