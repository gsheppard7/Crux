import { useEffect, useState } from 'react'
import type { Route, RouteImage } from '../model/schema'
import { classicalDetector } from './classicalDetector'
import { detectionToHolds, type DetectedRoute } from './detectionToHolds'
import { loadImageData, runDetector } from './runDetector'
import type { DetectionSource } from '../components/DetectPanel'

export function usePhotoScan(route: Route, revision: number,
  commit: (holds: DetectedRoute['holds'], floor: number | null, replace: boolean, meta: DetectedRoute & {source: DetectionSource})=>void
) {
  // Only an explicit new photo starts a scan. Undo, draft restore and reattaching
  // an image to existing annotations must never recreate discarded holds.
  const [request, scan] = useState<RouteImage | null>(null)
  const [notice, setNotice] = useState('')
  const photo = route.image.dataUrl
  const id = route.id
  const wall = route.wall
  const empty = !route.holds.length
  useEffect(()=>{
    if(!request || !photo || request.dataUrl !== photo || !empty) return
    let cancelled = false
    async function start(data: string) {
      try {
        const pixels = await loadImageData(data)
        if(cancelled) return
        const result = await runDetector(classicalDetector,pixels,{
          color:null, sensitivity:0.55,includeOtherColors:false,
          metersPerPixel:wall.metersPerPixel,wallAngleDeg:wall.angleDeg
        })
        if(cancelled) return
        const best = result.routes.reduce((idx,r,i)=> r.confidence > result.routes[idx].confidence ? i : idx,0)
        const found = detectionToHolds(result,best,false)
        if(!found.holds.length) setNotice('No route found. Tap Edit to choose a color or add holds.')
        else {
          commit(found.holds,result.wall.floorV,true,{...found, source:{routeId:id,photo:data,revision}})
          setNotice(result.routes.length > 1 ? 'Best match selected. Tap Edit to change routes.' : '')
        }
      } catch {
        if(!cancelled) setNotice('Couldn’t scan this photo. Tap Edit to retry or label holds.')
      } finally {
        if(!cancelled) scan(null)
      }
    }
    const timer = window.setTimeout(()=>void start(photo),50)
    return ()=>{cancelled=true;window.clearTimeout(timer)}
  },[request,photo,id,revision,empty,wall,commit])
  return {scan:(image:RouteImage|null)=>{setNotice('');scan(image)},notice: request && photo === request.dataUrl && empty ? 'Finding holds…' : notice}
}
