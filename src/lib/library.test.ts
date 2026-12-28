import 'fake-indexeddb/auto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createEmptyRoute, createHold, addHold, setSession } from '../model/route'
import { DEFAULT_CLIMBER } from '../climber/profile'
import { sessionFromParts } from '../model/session'
import { DEFAULT_AVATAR_COLOR } from '../ui/avatarTheme'
import type { Hold, Route } from '../model/schema'
import version1Climb from '../../fixtures/minimal-route.crux.json?raw'
import { failNextWrite } from '../test/storage'
import { imageSignature } from '../model/photo'
import { deleteClimb, listClimbs, loadClimb, loadClimbPhoto, saveClimb } from './library'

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
    await listClimbs() // Creates the stores.
    await new Promise<void>((resolve, reject) => {
      const open = indexedDB.open('crux', 1)
      open.onerror = () => reject(open.error)
      open.onsuccess = () => {
        const db = open.result
        const tx = db.transaction('climbData', 'readwrite')
        tx.objectStore('climbData').put(version1Climb, 'fixture-minimal')
        tx.onerror = () => reject(tx.error)
        tx.oncomplete = () => {
          db.close()
          resolve()
        }
      }
    })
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
