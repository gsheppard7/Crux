import type { RouteImage } from './schema'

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

/** The signature of a missing photo that no stored photo may stand in for. */
export const NO_MATCH = ''

/**
 * Which photo this is, whether or not it is loaded: the key of the library's
 * photo store, and what routes of one photo share. Empty if there is no photo
 * or it is not known which one is missing.
 */
export const photoSignature = (image: RouteImage): string => (image.dataUrl ? imageSignature(image) : (image.signature ?? NO_MATCH))

/** Whether a stored photo could still fill this image in. */
export const awaitsPhoto = (image: RouteImage): boolean => !image.dataUrl && image.signature !== NO_MATCH

/** The image as it is written. Leaving the photo out records which photo it was. */
export function imageForSave(image: RouteImage, embed: boolean): RouteImage {
  const { signature, ...rest } = image
  if (image.dataUrl && embed) return rest
  return { ...rest, dataUrl: null, signature: image.dataUrl ? imageSignature(image) : signature }
}

/**
 * Fill in a missing photo from a stored one, if it is the photo the holds were
 * placed on. Otherwise returns `image` itself. Images from before signatures
 * were kept have only the name and size to compare.
 */
export function withStoredPhoto(image: RouteImage, stored: RouteImage): RouteImage {
  if (!awaitsPhoto(image) || !stored.dataUrl) return image
  if (image.name !== stored.name || image.width !== stored.width || image.height !== stored.height) return image
  return image.signature === undefined || image.signature === imageSignature(stored) ? stored : image
}
