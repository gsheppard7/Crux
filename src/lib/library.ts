import { videoIdInRoute } from '../media/videoRef'
import { photoSignature, withStoredPhoto } from '../model/photo'
import type { Route, RouteImage, StudioStep } from '../model/schema'
import { parseRouteJson, serializeRoute, type ParseResult } from '../model/serialize'
import { betasFromSession } from '../model/session'
import { planStamp } from '../planner/stamp'

const DB_NAME = 'crux'
/**
 * Version 2 keeps each photo once, in `photos`, and climbs refer to it by
 * signature. Version 1 climbs hold their own photo. They still open, and move
 * over when they are next saved.
 */
const DB_VERSION = 2
/** List rows (`ClimbMeta`), by climb ID. */
const CLIMBS_STORE = 'climbs'
/** Route JSON, by climb ID. */
const CLIMB_DATA_STORE = 'climbData'
/** `RouteImage` records, by signature. */
const PHOTOS_STORE = 'photos'
const BY_PHOTO = 'imageSignature'
const THUMB_WIDTH = 240
/** jsdom never fires Image load/error for data URLs; keep the race short in tests. */
const DECODE_MS = import.meta.env.MODE === 'test' ? 50 : 4000
/** How long an upgrade waits for another tab to let go of the old version. */
const BLOCKED_MS = import.meta.env.MODE === 'test' ? 300 : 4000

/** What is done on the way from a photo to a post. */
export interface DraftProgress {
  /** There are holds in the route. */
  holds: boolean
  /** The wall scale is set. */
  size: boolean
  /** There is a beta, and it still fits the route. */
  beta: boolean
  video: boolean
  /** Everything a post needs. A video is optional. */
  ready: boolean
}

export function draftProgress(route: Route): DraftProgress {
  const { session, studio, wall } = route
  const holds = route.holds.some((h) => h.inRoute)
  const size = studio?.sizeSet === true || wall.scaleSource !== 'default'
  const beta = session !== null && betasFromSession(session).length > 0 && session.stamp === planStamp(route, session.climber)
  return { holds, size, beta, video: Boolean(route.video), ready: holds && size && beta && Boolean(route.image.dataUrl) }
}

export interface ClimbMeta {
  id: string
  name: string
  grade: string
  updatedAt: string
  holdCount: number
  angleDeg: number
  thumbDataUrl: string | null
  /** The photo, as in `photoSignature`. Routes of one photo share it. */
  imageSignature: string
  /** The fields from here on are missing on climbs last saved before they existed. */
  createdAt?: string
  /** The studio step to resume at. Missing if the climb has no studio data. */
  step?: StudioStep
  postId?: string | null
  progress?: DraftProgress
  /** Edit stamp of the saved version. Missing on climbs saved before stamps existed. */
  editedAt?: number
  /**
   * On a climb made to keep a draft's edits: the edit stamp of the newest draft
   * version written to it. Later saves keep it, so it still shows which edits
   * the climb started from after the user has changed it.
   */
  draftRevision?: number
}

/** Unfinished work: started in the studio and not posted. Climbs from before the studio are not drafts. */
export const isDraft = (climb: ClimbMeta): boolean => climb.step !== undefined && !climb.postId

let lastEditStamp = 0

/**
 * Time of an edit in ms, always later than every stamp seen so far. Compares a
 * draft with the saved copy by when the content changed. Write times cannot do
 * that, because a slow save can finish after a newer draft.
 */
export function nextEditStamp(): number {
  lastEditStamp = Math.max(Date.now(), lastEditStamp + 1)
  return lastEditStamp
}

/** Read a stored stamp. 0, older than any edit, if there is none. */
export function readEditStamp(value: unknown): number {
  if (!Number.isSafeInteger(value) || (value as number) < 0) return 0
  lastEditStamp = Math.max(lastEditStamp, value as number)
  return value as number
}

export interface SaveOptions {
  /** When this version was edited, from `nextEditStamp`. */
  editedAt?: number
  /**
   * False skips making a missing thumbnail, so the write starts sooner. Use it
   * when the app is being hidden. A later save fills the thumbnail in.
   */
  thumbnail?: boolean
  /** Update a climb that is already saved, but do not add a new one. */
  onlyExisting?: boolean
  /** The draft version this save keeps. See `ClimbMeta.draftRevision`. */
  draftRevision?: number
}

function decodeImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    const fail = () => reject(new Error('Could not decode image for thumbnail.'))
    const timer = window.setTimeout(fail, DECODE_MS)
    img.onload = () => {
      window.clearTimeout(timer)
      resolve(img)
    }
    img.onerror = () => {
      window.clearTimeout(timer)
      fail()
    }
    img.src = src
  })
}

async function makeThumb(dataUrl: string): Promise<string | null> {
  try {
    const img = await decodeImage(dataUrl)
    const w0 = img.naturalWidth || img.width
    const h0 = img.naturalHeight || img.height
    if (!w0 || !h0) return null
    const width = Math.min(THUMB_WIDTH, w0)
    const height = Math.max(1, Math.round((h0 * width) / w0))
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const ctx = canvas.getContext('2d')
    if (!ctx) return null
    ctx.drawImage(img, 0, 0, width, height)
    return canvas.toDataURL('image/jpeg', 0.72)
  } catch {
    return null
  }
}

/**
 * Open the library, upgrading it if needed. The upgrade only adds a store and
 * an index, so if it is blocked or fails, the climbs are as they were.
 */
function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION)
    let blockedTimer: number | undefined
    let gaveUp = false
    req.onupgradeneeded = () => {
      const db = req.result
      const climbs = db.objectStoreNames.contains(CLIMBS_STORE)
        ? req.transaction!.objectStore(CLIMBS_STORE)
        : db.createObjectStore(CLIMBS_STORE, { keyPath: 'id' })
      if (!climbs.indexNames.contains(BY_PHOTO)) climbs.createIndex(BY_PHOTO, 'imageSignature')
      for (const name of [CLIMB_DATA_STORE, PHOTOS_STORE]) {
        if (!db.objectStoreNames.contains(name)) db.createObjectStore(name)
      }
    }
    // Another tab has the old version open. The request goes on by itself once that tab lets go.
    req.onblocked = () => {
      blockedTimer = window.setTimeout(() => {
        gaveUp = true
        reject(new Error('Crux is open in another tab or window. Close it, then try again.'))
      }, BLOCKED_MS)
    }
    req.onsuccess = () => {
      window.clearTimeout(blockedTimer)
      const db = req.result
      if (gaveUp) {
        db.close()
        return
      }
      // Do not block a later upgrade in the same way.
      db.onversionchange = () => db.close()
      resolve(db)
    }
    req.onerror = () => {
      window.clearTimeout(blockedTimer)
      reject(req.error ?? new Error('Failed to open IndexedDB'))
    }
  })
}

function idbReq<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error ?? new Error('IndexedDB request failed'))
  })
}

/** Rejects once everything the transaction did has been undone. A failed request aborts it too, and only then is `tx.error` set. */
function txDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve()
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'))
  })
}

/** Delete a photo if no climb uses it. Call this after the change to the climb that did, in the same transaction. */
function dropUnusedPhoto(tx: IDBTransaction, signature: string) {
  const users = tx.objectStore(CLIMBS_STORE).index(BY_PHOTO).count(signature)
  users.onsuccess = () => {
    if (users.result === 0) tx.objectStore(PHOTOS_STORE).delete(signature)
  }
}

async function getMeta(db: IDBDatabase, id: string): Promise<ClimbMeta | undefined> {
  return idbReq(db.transaction(CLIMBS_STORE, 'readonly').objectStore(CLIMBS_STORE).get(id))
}

const listeners = new Set<() => void>()

/** Run `fn` after a climb is saved or deleted, by any part of the app. Returns a function that stops it. */
export function onLibraryChange(fn: () => void): () => void {
  listeners.add(fn)
  return () => void listeners.delete(fn)
}
const libraryChanged = () => {
  for (const fn of [...listeners]) fn()
}

/** The IDs of the videos that saved climbs refer to. Rejects if any climb cannot be read, so that no video is taken for unused by mistake. */
export async function savedVideoIds(): Promise<string[]> {
  const db = await openDb()
  try {
    const tx = db.transaction([CLIMBS_STORE, CLIMB_DATA_STORE], 'readonly')
    const [ids, dataIds, climbs] = await Promise.all([
      idbReq(tx.objectStore(CLIMBS_STORE).getAllKeys()),
      idbReq(tx.objectStore(CLIMB_DATA_STORE).getAllKeys()),
      idbReq<unknown[]>(tx.objectStore(CLIMB_DATA_STORE).getAll()),
    ])
    const readable = new Set(dataIds)
    if (ids.some((id) => !readable.has(id))) throw new Error('A saved climb has no data.')
    return climbs.flatMap((json) => videoIdInRoute(json) ?? [])
  } finally {
    db.close()
  }
}

export async function listClimbs(): Promise<ClimbMeta[]> {
  const db = await openDb()
  try {
    const rows = await idbReq<ClimbMeta[]>(db.transaction(CLIMBS_STORE, 'readonly').objectStore(CLIMBS_STORE).getAll())
    return rows.sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : a.updatedAt > b.updatedAt ? -1 : 0))
  } finally {
    db.close()
  }
}

/** The saved routes of one photo, in the order they were made. For the photo of an open route, pass its `photoSignature`. */
export async function listRoutesForPhoto(signature: string): Promise<ClimbMeta[]> {
  // Climbs without a photo have nothing in common.
  if (!signature) return []
  const db = await openDb()
  try {
    const store = db.transaction(CLIMBS_STORE, 'readonly').objectStore(CLIMBS_STORE)
    const rows = await idbReq<ClimbMeta[]>(store.index(BY_PHOTO).getAll(signature))
    const made = (c: ClimbMeta) => c.createdAt ?? ''
    return rows.sort((a, b) => (made(a) < made(b) ? -1 : made(a) > made(b) ? 1 : 0))
  } finally {
    db.close()
  }
}

/**
 * Read a climb and put its photo back, or undefined if it is not stored. Both
 * reads share a transaction, so a save in between cannot replace the photo.
 */
async function readClimb(db: IDBDatabase, id: string): Promise<ParseResult | undefined> {
  const tx = db.transaction([CLIMB_DATA_STORE, PHOTOS_STORE], 'readonly')
  const done = txDone(tx)
  let parsed: ParseResult | undefined
  const data: IDBRequest<string | undefined> = tx.objectStore(CLIMB_DATA_STORE).get(id)
  data.onsuccess = () => {
    if (typeof data.result !== 'string') return
    const climb = parseRouteJson(data.result)
    parsed = climb
    if (!climb.ok) return
    const { dataUrl, signature } = climb.route.image
    if (dataUrl || !signature) return
    const photo: IDBRequest<RouteImage | undefined> = tx.objectStore(PHOTOS_STORE).get(signature)
    photo.onsuccess = () => {
      if (photo.result) parsed = { ...climb, route: { ...climb.route, image: photo.result } }
    }
  }
  await done
  return parsed
}

/** The photo stored with a climb, or null if there is none or it cannot be read. */
async function getPhoto(db: IDBDatabase, id: string): Promise<RouteImage | null> {
  const parsed = await readClimb(db, id)
  return parsed?.ok && parsed.route.image.dataUrl ? parsed.route.image : null
}

async function getPhotoBySignature(db: IDBDatabase, signature: string | undefined): Promise<RouteImage | null> {
  if (!signature) return null
  const photo = await idbReq<RouteImage | undefined>(db.transaction(PHOTOS_STORE, 'readonly').objectStore(PHOTOS_STORE).get(signature))
  return photo ?? null
}

/**
 * The photo with this signature, or else the one stored with the climb. The
 * first also finds the photo of a route that is not in the library yet, if
 * another route of the same photo is.
 */
export async function loadClimbPhoto(id: string, signature?: string): Promise<RouteImage | null> {
  const db = await openDb()
  try {
    return (await getPhotoBySignature(db, signature)) ?? (await getPhoto(db, id))
  } finally {
    db.close()
  }
}

let saveCount = 0
/** Newest save per climb that has reached its write, so a slower, older one cannot replace it. */
const lastWrite = new Map<string, number>()

/** Claim the newest write for a climb. Call the result if the write fails, so it no longer blocks older saves. */
function claimWrite(id: string, order: number): () => void {
  const previous = lastWrite.get(id)
  lastWrite.set(id, order)
  return () => {
    if (lastWrite.get(id) !== order) return
    if (previous === undefined) lastWrite.delete(id)
    else lastWrite.set(id, previous)
  }
}

/**
 * Save a climb with its photo. A route whose photo is missing (a draft stored
 * without it) keeps the photo already in the library, unless its holds are
 * known to have been placed on a different one.
 *
 * Resolves to null when a newer save or a delete got there first, so nothing
 * was written. That is not a success: the newer write may still fail. Also null
 * when `onlyExisting` is set and the climb is not in the library.
 */
export async function saveClimb(route: Route, opts: SaveOptions = {}): Promise<ClimbMeta | null> {
  const order = ++saveCount
  const db = await openDb()
  try {
    const prior = await getMeta(db, route.id)
    if (opts.onlyExisting && !prior) return null
    let image = route.image
    if (!image.dataUrl) {
      const stored = (await getPhotoBySignature(db, image.signature)) ?? (prior && (await getPhoto(db, route.id)))
      if (stored) image = withStoredPhoto(image, stored)
    }
    const sig = photoSignature(image)
    let thumbDataUrl = prior?.imageSignature === sig ? prior.thumbDataUrl : null
    if (!thumbDataUrl && image.dataUrl && opts.thumbnail !== false) {
      thumbDataUrl = await makeThumb(image.dataUrl)
    }

    const updatedAt = new Date().toISOString()
    const json = serializeRoute({ ...route, image }, { now: updatedAt, embedImage: false, keepLocal: true })
    const meta: ClimbMeta = {
      id: route.id,
      name: route.name,
      grade: route.grade,
      updatedAt,
      holdCount: route.holds.length,
      angleDeg: route.wall.angleDeg,
      thumbDataUrl,
      imageSignature: sig,
      createdAt: route.createdAt,
      step: route.studio?.step,
      postId: route.studio?.postId ?? null,
      progress: draftProgress({ ...route, image }),
      editedAt: opts.editedAt,
      draftRevision: opts.draftRevision ?? prior?.draftRevision,
    }

    if ((lastWrite.get(route.id) ?? 0) > order) return null
    const release = claimWrite(route.id, order)
    try {
      // One transaction, so a climb is never stored without its photo, and a failed write leaves the old version of both.
      const tx = db.transaction([CLIMBS_STORE, CLIMB_DATA_STORE, PHOTOS_STORE], 'readwrite')
      const done = txDone(tx)
      const climbs = tx.objectStore(CLIMBS_STORE)
      const photos = tx.objectStore(PHOTOS_STORE)
      if (image.dataUrl) {
        const { name, width, height, dataUrl } = image
        const known = photos.count(sig)
        known.onsuccess = () => {
          if (known.result === 0) photos.put({ name, width, height, dataUrl } satisfies RouteImage, sig)
        }
      }
      // Read again here, because another save may have finished since `prior` was read.
      const replaced: IDBRequest<ClimbMeta | undefined> = climbs.get(route.id)
      climbs.put(meta)
      tx.objectStore(CLIMB_DATA_STORE).put(json, route.id)
      replaced.onsuccess = () => {
        const old = replaced.result?.imageSignature
        if (old && old !== sig) dropUnusedPhoto(tx, old)
      }
      await done
    } catch (e) {
      release()
      throw e
    }
    libraryChanged()
    return meta
  } finally {
    db.close()
  }
}

async function getClimb(db: IDBDatabase, id: string): Promise<Route> {
  const parsed = await readClimb(db, id)
  if (!parsed) throw new Error(`Climb “${id}” was not found in the library.`)
  if (!parsed.ok) throw new Error(parsed.errors.join(' '))
  return parsed.route
}

export async function loadClimb(id: string): Promise<Route> {
  const db = await openDb()
  try {
    // Edits made from here on must count as newer than the saved copy, even if the clock was set back.
    readEditStamp((await getMeta(db, id))?.editedAt)
    return await getClimb(db, id)
  } finally {
    db.close()
  }
}

/** When the saved copy of a climb was edited, or undefined if the climb is not in the library. */
export async function savedEditStamp(id: string): Promise<number | undefined> {
  const db = await openDb()
  try {
    const meta = await getMeta(db, id)
    return meta && readEditStamp(meta.editedAt)
  } finally {
    db.close()
  }
}

/** The saved copy of a climb if it was edited after `editedAt`, otherwise null. */
export async function loadNewerClimb(id: string, editedAt: number): Promise<Route | null> {
  const db = await openDb()
  try {
    if (readEditStamp((await getMeta(db, id))?.editedAt) <= editedAt) return null
    return await getClimb(db, id)
  } finally {
    db.close()
  }
}

/** Delete a climb, and its photo if no other climb uses it. */
export async function deleteClimb(id: string): Promise<void> {
  const db = await openDb()
  try {
    // A save still making its thumbnail must not bring the climb back.
    const release = claimWrite(id, ++saveCount)
    try {
      const tx = db.transaction([CLIMBS_STORE, CLIMB_DATA_STORE, PHOTOS_STORE], 'readwrite')
      const done = txDone(tx)
      const climbs = tx.objectStore(CLIMBS_STORE)
      const deleted: IDBRequest<ClimbMeta | undefined> = climbs.get(id)
      climbs.delete(id)
      tx.objectStore(CLIMB_DATA_STORE).delete(id)
      deleted.onsuccess = () => {
        if (deleted.result?.imageSignature) dropUnusedPhoto(tx, deleted.result.imageSignature)
      }
      await done
    } catch (e) {
      release()
      throw e
    }
    libraryChanged()
  } finally {
    db.close()
  }
}
