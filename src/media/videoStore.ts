import { createId } from '../model/route'
import type { VideoRef } from './videoRef'

/*
 * Climb videos, stored as Blobs in their own database, so the climb library
 * keeps its version. A video never changes once saved: replacing one saves
 * another under a new ID, so a failure cannot damage the earlier video.
 */

const DB_NAME = 'crux-media'
const DB_VERSION = 1
const STORE = 'videos'

export const MAX_VIDEO_MB = 500
export const MAX_VIDEO_BYTES = MAX_VIDEO_MB * 1024 * 1024

const POSTER_EDGE = 640
/** jsdom never loads media, so do not wait long for it in tests. */
const TEST = import.meta.env.MODE === 'test'
const METADATA_MS = TEST ? 50 : 10_000
const POSTER_MS = TEST ? 50 : 4000
const HAVE_CURRENT_DATA = 2

const MESSAGES = {
  'too-large': `This video is larger than ${MAX_VIDEO_MB} MB. Trim it in Photos, then try again.`,
  unsupported: 'This file cannot be played as a video. Choose an MP4 or MOV video.',
  'storage-full': 'There is not enough free storage for this video. Free up some space, then try again.',
  failed: 'Unable to save this video. Try again.',
}

/** The message can be shown to the user. */
export class VideoError extends Error {
  readonly code: keyof typeof MESSAGES

  constructor(code: keyof typeof MESSAGES) {
    super(MESSAGES[code])
    this.name = 'VideoError'
    this.code = code
  }
}

type VideoRecord = { id: string; blob: Blob; poster: Blob | null }

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION)
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(STORE)) request.result.createObjectStore(STORE, { keyPath: 'id' })
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

/** Run one request, and resolve when its transaction is complete. */
async function run<T>(mode: IDBTransactionMode, use: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await openDb()
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(STORE, mode)
      const request = use(tx.objectStore(STORE))
      tx.oncomplete = () => resolve(request.result)
      tx.onabort = () => reject(tx.error)
    })
  } finally {
    db.close()
  }
}

/** Some pickers give no type. WebKit may not play a blob without one. */
function videoType(file: File): string {
  if (file.type) return file.type
  const extension = /\.(\w+)$/.exec(file.name)?.[1].toLowerCase()
  return extension === 'mov' ? 'video/quicktime' : extension === 'mp4' || extension === 'm4v' ? 'video/mp4' : ''
}

async function hasRoomFor(bytes: number): Promise<boolean> {
  try {
    const estimate: StorageEstimate | undefined = await navigator.storage?.estimate?.()
    return estimate?.quota === undefined || estimate.quota - (estimate.usage ?? 0) >= bytes
  } catch {
    return true // Only an estimate. The write itself reports a full disk.
  }
}

function waitFor(video: HTMLVideoElement, event: string, ms: number): Promise<'done' | 'error' | 'timeout'> {
  return new Promise((resolve) => {
    const finish = (result: 'done' | 'error' | 'timeout') => {
      window.clearTimeout(timer)
      video.removeEventListener(event, onDone)
      video.removeEventListener('error', onError)
      resolve(result)
    }
    const onDone = () => finish('done')
    const onError = () => finish('error')
    const timer = window.setTimeout(() => finish('timeout'), ms)
    video.addEventListener(event, onDone)
    video.addEventListener('error', onError)
  })
}

/** A small JPEG of an early frame, or null if none can be drawn. */
async function grabPoster(video: HTMLVideoElement): Promise<Blob | null> {
  try {
    const seeked = waitFor(video, 'seeked', POSTER_MS)
    // Seeking makes iOS decode a frame without playing.
    video.currentTime = Number.isFinite(video.duration) ? Math.min(0.1, video.duration / 2) : 0.1
    if ((await seeked) !== 'done') return null
    if (video.readyState < HAVE_CURRENT_DATA && (await waitFor(video, 'loadeddata', POSTER_MS)) !== 'done') return null
    const scale = Math.min(1, POSTER_EDGE / Math.max(video.videoWidth, video.videoHeight))
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(video.videoWidth * scale))
    canvas.height = Math.max(1, Math.round(video.videoHeight * scale))
    const context = canvas.getContext('2d')
    if (!context) return null
    context.drawImage(video, 0, 0, canvas.width, canvas.height)
    return await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.8))
  } catch {
    return null
  }
}

/** Decode enough of the video to describe it. Throws if the browser cannot play it. */
async function inspect(blob: Blob) {
  const url = URL.createObjectURL(blob)
  const video = document.createElement('video')
  try {
    video.muted = true
    video.playsInline = true
    video.preload = 'auto'
    const metadata = waitFor(video, 'loadedmetadata', METADATA_MS)
    video.src = url
    video.load()
    const result = await metadata
    if (result === 'error') throw new VideoError('unsupported')
    // A slow answer does not prove the file is bad, so keep it with unknown details.
    if (result === 'timeout') return { durationS: null, width: null, height: null, poster: null }
    const poster = await grabPoster(video)
    // Sound only: there is no picture, or its format is unknown.
    if (!video.videoWidth || !video.videoHeight) throw new VideoError('unsupported')
    return {
      durationS: Number.isFinite(video.duration) ? video.duration : null,
      width: video.videoWidth,
      height: video.videoHeight,
      poster,
    }
  } finally {
    // Frees the decoder. iOS allows only a few at once.
    video.removeAttribute('src')
    video.load()
    URL.revokeObjectURL(url)
  }
}

/** Save a picked or recorded video under a new ID. Rejects with a `VideoError`. */
export async function saveVideo(file: File): Promise<VideoRef> {
  if (file.size > MAX_VIDEO_BYTES) throw new VideoError('too-large')
  const type = videoType(file)
  if (!file.size || (type && !type.startsWith('video/'))) throw new VideoError('unsupported')
  if (!(await hasRoomFor(file.size))) throw new VideoError('storage-full')
  try {
    const blob = file.slice(0, file.size, type)
    const { poster, ...details } = await inspect(blob)
    const id = createId('video')
    const record: VideoRecord = { id, blob, poster }
    await run('readwrite', (store) => store.put(record))
    return { id, name: file.name.slice(0, 255), type: type.slice(0, 100), size: file.size, ...details }
  } catch (e) {
    if (e instanceof VideoError) throw e
    throw new VideoError((e as { name?: unknown } | null)?.name === 'QuotaExceededError' ? 'storage-full' : 'failed')
  }
}

/** Null if the video is not on this device. */
export async function loadVideo(id: string): Promise<{ blob: Blob; poster: Blob | null } | null> {
  const record = await run<VideoRecord | undefined>('readonly', (store) => store.get(id))
  return record ? { blob: record.blob, poster: record.poster } : null
}

/** Only for a video that no draft or post uses. */
export async function deleteVideo(id: string): Promise<void> {
  await run('readwrite', (store) => store.delete(id))
}

/**
 * Delete every video whose ID is not listed. The list must cover all posts, all
 * saved climbs and drafts, and anything open in the editor or composer.
 */
export async function deleteUnusedVideos(usedIds: Iterable<string>): Promise<void> {
  const used = new Set(usedIds)
  await run('readwrite', (store) => {
    const keys = store.getAllKeys()
    keys.onsuccess = () => {
      for (const key of keys.result) if (!used.has(String(key))) store.delete(key)
    }
    return keys
  })
}
