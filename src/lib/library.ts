import type { Route, RouteImage } from '../model/schema'
import { parseRouteJson, serializeRoute } from '../model/serialize'

const DB_NAME = 'crux'
const DB_VERSION = 1
const CLIMBS_STORE = 'climbs'
const CLIMB_DATA_STORE = 'climbData'
const THUMB_WIDTH = 240
/** jsdom never fires Image load/error for data URLs; keep the race short in tests. */
const DECODE_MS = import.meta.env.MODE === 'test' ? 50 : 4000

export interface ClimbMeta {
  id: string
  name: string
  grade: string
  updatedAt: string
  holdCount: number
  angleDeg: number
  thumbDataUrl: string | null
  imageSignature: string
}

export interface SaveOptions {
  /**
   * False skips making a missing thumbnail, so the write starts sooner. Use it
   * when the app is being hidden. A later save fills the thumbnail in.
   */
  thumbnail?: boolean
}

/** 53-bit content hash (cyrb53). Synchronous, because a draft is saved while the app is being hidden. */
function contentHash(text: string): string {
  let a = 0xdeadbeef
  let b = 0x41c6ce57
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i)
    a = Math.imul(a ^ c, 2654435761)
    b = Math.imul(b ^ c, 1597334677)
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909)
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909)
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36)
}

/** The last photo hashed. Autosave asks about the same one after every edit. */
let lastHashed = { dataUrl: '', hash: contentHash('') }

/** Identifies a photo by its content. Name, size and encoded length can all match on different photos. */
export function imageSignature(image: RouteImage): string {
  const dataUrl = image.dataUrl ?? ''
  if (lastHashed.dataUrl !== dataUrl) lastHashed = { dataUrl, hash: contentHash(dataUrl) }
  return `${image.name}|${image.width}|${image.height}|${dataUrl.length}|${lastHashed.hash}`
}

/** Same file name and pixel size. Names repeat on phones, so this is necessary, not proof. */
export function couldBeSamePhoto(a: RouteImage, b: RouteImage): boolean {
  return a.name === b.name && a.width === b.width && a.height === b.height
}

/** Which photo a draft stored without its photo was made on. */
const DRAFT_PHOTO_KEY = 'crux:draft-photo:v1'

const photoKeyValue = (routeId: string, image: RouteImage) => `${routeId}|${imageSignature(image)}`

/** Remember which photo the draft left out, so an older one is never put under newer holds. */
export function rememberOmittedPhoto(routeId: string, image: RouteImage) {
  try {
    localStorage.removeItem(DRAFT_PHOTO_KEY)
    localStorage.setItem(DRAFT_PHOTO_KEY, photoKeyValue(routeId, image))
  } catch {
    // Recovery then relies on the file name and pixel size alone.
  }
}

export function forgetOmittedPhoto() {
  try {
    localStorage.removeItem(DRAFT_PHOTO_KEY)
  } catch {
    // Without storage there is nothing to forget.
  }
}

/**
 * Whether a stored photo may fill in for a missing one. False when the name or
 * size differs, or when the draft is known to have been made on another photo.
 */
export function canRestorePhoto(routeId: string, missing: RouteImage, stored: RouteImage): boolean {
  if (!couldBeSamePhoto(missing, stored)) return false
  try {
    const expected = localStorage.getItem(DRAFT_PHOTO_KEY)
    return !expected?.startsWith(`${routeId}|`) || expected === photoKeyValue(routeId, stored)
  } catch {
    return true
  }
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

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION)
    req.onupgradeneeded = () => {
      const db = req.result
      if (!db.objectStoreNames.contains(CLIMBS_STORE)) {
        db.createObjectStore(CLIMBS_STORE, { keyPath: 'id' })
      }
      if (!db.objectStoreNames.contains(CLIMB_DATA_STORE)) {
        db.createObjectStore(CLIMB_DATA_STORE)
      }
    }
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error ?? new Error('Failed to open IndexedDB'))
  })
}

function idbReq<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error ?? new Error('IndexedDB request failed'))
  })
}

function txDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB transaction failed'))
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'))
  })
}

async function getMeta(db: IDBDatabase, id: string): Promise<ClimbMeta | undefined> {
  return idbReq(db.transaction(CLIMBS_STORE, 'readonly').objectStore(CLIMBS_STORE).get(id))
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

/** The photo stored with a climb, or null if there is none or it cannot be read. */
async function getPhoto(db: IDBDatabase, id: string): Promise<RouteImage | null> {
  const json = await idbReq<string | undefined>(
    db.transaction(CLIMB_DATA_STORE, 'readonly').objectStore(CLIMB_DATA_STORE).get(id),
  )
  if (typeof json !== 'string') return null
  const parsed = parseRouteJson(json)
  return parsed.ok && parsed.route.image.dataUrl ? parsed.route.image : null
}

export async function loadClimbPhoto(id: string): Promise<RouteImage | null> {
  const db = await openDb()
  try {
    return await getPhoto(db, id)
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
 * was written. That is not a success: the newer write may still fail.
 */
export async function saveClimb(route: Route, opts: SaveOptions = {}): Promise<ClimbMeta | null> {
  const order = ++saveCount
  const db = await openDb()
  try {
    const prior = await getMeta(db, route.id)
    let image = route.image
    if (prior && !image.dataUrl) {
      const stored = await getPhoto(db, route.id)
      if (stored && canRestorePhoto(route.id, image, stored)) image = stored
    }
    const sig = imageSignature(image)
    let thumbDataUrl = prior?.imageSignature === sig ? prior.thumbDataUrl : null
    if (!thumbDataUrl && image.dataUrl && opts.thumbnail !== false) {
      thumbDataUrl = await makeThumb(image.dataUrl)
    }

    const updatedAt = new Date().toISOString()
    const json = serializeRoute({ ...route, image }, { now: updatedAt })
    const meta: ClimbMeta = {
      id: route.id,
      name: route.name,
      grade: route.grade,
      updatedAt,
      holdCount: route.holds.length,
      angleDeg: route.wall.angleDeg,
      thumbDataUrl,
      imageSignature: sig,
    }

    if ((lastWrite.get(route.id) ?? 0) > order) return null
    const release = claimWrite(route.id, order)
    try {
      const tx = db.transaction([CLIMBS_STORE, CLIMB_DATA_STORE], 'readwrite')
      tx.objectStore(CLIMBS_STORE).put(meta)
      tx.objectStore(CLIMB_DATA_STORE).put(json, route.id)
      await txDone(tx)
    } catch (e) {
      release()
      throw e
    }
    return meta
  } finally {
    db.close()
  }
}

export async function loadClimb(id: string): Promise<Route> {
  const db = await openDb()
  try {
    const json = await idbReq<string | undefined>(
      db.transaction(CLIMB_DATA_STORE, 'readonly').objectStore(CLIMB_DATA_STORE).get(id),
    )
    if (typeof json !== 'string') throw new Error(`Climb “${id}” was not found in the library.`)
    const parsed = parseRouteJson(json)
    if (!parsed.ok) throw new Error(parsed.errors.join(' '))
    return parsed.route
  } finally {
    db.close()
  }
}

export async function deleteClimb(id: string): Promise<void> {
  const db = await openDb()
  try {
    // A save still making its thumbnail must not bring the climb back.
    const release = claimWrite(id, ++saveCount)
    try {
      const tx = db.transaction([CLIMBS_STORE, CLIMB_DATA_STORE], 'readwrite')
      tx.objectStore(CLIMBS_STORE).delete(id)
      tx.objectStore(CLIMB_DATA_STORE).delete(id)
      await txDone(tx)
    } catch (e) {
      release()
      throw e
    }
  } finally {
    db.close()
  }
}
