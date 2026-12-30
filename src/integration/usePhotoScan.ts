import { useCallback, useEffect, useState } from 'react'
import type { Route, RouteImage } from '../model/schema'
import { classicalDetector } from './classicalDetector'
import { detectionToHolds, type DetectedRoute } from './detectionToHolds'
import { loadImageData, runDetector } from './runDetector'
import type { DetectionSource } from '../components/DetectPanel'

/** `choices` means holds were found, but on more than one possible route. */
export type ScanStatus = 'idle' | 'scanning' | 'found' | 'choices' | 'none' | 'failed'

type Commit = (
  holds: DetectedRoute['holds'],
  floor: number | null,
  replace: boolean,
  meta: DetectedRoute & { source: DetectionSource },
) => void

/**
 * Finds holds on a newly chosen photo. Only `scan` starts this. Undo, draft
 * restore and reattaching a photo to existing holds do not call it, so they can
 * never bring back holds the user discarded.
 */
export function usePhotoScan(route: Route, revision: number, commit: Commit) {
  /** `revision` is null until the photo is on the climb, because putting it there can change the revision. */
  const [request, setRequest] = useState<{ image: RouteImage; routeId: string; revision: number | null } | null>(null)
  const [outcome, setOutcome] = useState<{ routeId: string; photo: string; status: ScanStatus } | null>(null)
  const photo = route.image.dataUrl
  const id = route.id
  // Values, not the wall object, so an edit that leaves them the same does not restart the scan.
  const { metersPerPixel, angleDeg } = route.wall
  const empty = route.holds.length === 0

  const scanning =
    request !== null &&
    photo !== null &&
    request.routeId === id &&
    request.image.dataUrl === photo &&
    (request.revision === null || request.revision === revision) &&
    empty
  // Drop a request as soon as it no longer fits, so that undo, redo and later edits cannot start it again.
  if (request && !scanning) setRequest(null)
  else if (request && request.revision === null) setRequest({ ...request, revision })

  useEffect(() => {
    if (!scanning || !request || !photo) return
    let cancelled = false
    const finish = (status: ScanStatus) => {
      setOutcome({ routeId: id, photo, status })
      setRequest(null)
    }
    const start = async () => {
      try {
        const pixels = await loadImageData(photo)
        if (cancelled) return
        const result = await runDetector(classicalDetector, pixels, {
          color: null,
          sensitivity: 0.55,
          // Kept off-route, so choosing another color later needs no new detection.
          includeOtherColors: true,
          metersPerPixel,
          wallAngleDeg: angleDeg,
        })
        if (cancelled) return
        const best = result.routes.reduce((top, r, i) => (r.confidence > result.routes[top].confidence ? i : top), 0)
        const found = result.routes.length > 0 ? detectionToHolds(result, best, true) : null
        if (!found?.holds.length) {
          finish('none')
          return
        }
        commit(found.holds, result.wall.floorV, true, { ...found, source: { routeId: id, photo, revision } })
        finish(result.routes.length > 1 ? 'choices' : 'found')
      } catch {
        if (!cancelled) finish('failed')
      }
    }
    // Lets the photo appear before detection keeps the main thread busy.
    const timer = window.setTimeout(() => void start(), 50)
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [scanning, request, photo, id, revision, metersPerPixel, angleDeg, commit])

  /** Call this together with the edit that puts `image` on the climb `routeId`. */
  const scan = useCallback((image: RouteImage, routeId: string) => {
    setOutcome(null)
    setRequest({ image, routeId, revision: null })
  }, [])

  let status: ScanStatus = 'idle'
  if (scanning) status = 'scanning'
  else if (outcome && outcome.routeId === id && outcome.photo === photo) {
    // Adding holds by hand settles a failed scan, and undoing a detection withdraws its result.
    const foundHolds = outcome.status === 'found' || outcome.status === 'choices'
    if (foundHolds !== empty) status = outcome.status
  }
  return { scan, status }
}
