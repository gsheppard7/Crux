import { DetectionResultSchema, type DetectionResult, type DetectRequest, type HoldDetector } from '../contracts/detection'
import { formatZodIssues } from '../model/serialize'

/** Run a detector and check its output, so a faulty one cannot corrupt a route. */
export async function runDetector(detector: HoldDetector, image: ImageData, request: DetectRequest): Promise<DetectionResult> {
  const parsed = DetectionResultSchema.safeParse(await detector.detect(image, request))
  if (!parsed.success) throw new Error(`Detector "${detector.id}" returned an invalid result: ${formatZodIssues(parsed.error).join('; ')}`)
  return parsed.data
}

/** Decode a photo to pixels at its stored size. */
export async function loadImageData(src: string): Promise<ImageData> {
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image()
    el.onload = () => resolve(el)
    el.onerror = () => reject(new Error('Could not decode the route photo.'))
    el.src = src
  })
  const canvas = document.createElement('canvas')
  canvas.width = img.naturalWidth || img.width
  canvas.height = img.naturalHeight || img.height
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) throw new Error('2D canvas context unavailable')
  ctx.drawImage(img, 0, 0)
  return ctx.getImageData(0, 0, canvas.width, canvas.height)
}
