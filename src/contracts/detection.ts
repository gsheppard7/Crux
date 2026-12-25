import { z } from 'zod'
import { HOLD_TYPES } from '../model/schema'

/**
 * Boundary between computer vision and the rest of the app. Shared by both
 * agents: see docs/API_CONTRACTS.md before changing anything here.
 */
export const COLOR_NAMES = [
  'red',
  'orange',
  'yellow',
  'green',
  'teal',
  'blue',
  'purple',
  'pink',
  'black',
  'white',
  'gray',
  'brown',
] as const
export type ColorName = (typeof COLOR_NAMES)[number]

const unit = z.number().finite().min(0).max(1)
const point = z.object({ u: unit, v: unit })
const hexColor = z.string().regex(/^#[0-9a-f]{6}$/i)
const estimate = z.object({ value: z.number().finite(), confidence: unit })

export const DetectedHoldSchema = z.object({
  /** Unique within one result. Not a route hold id. */
  id: z.string().min(1),
  center: point,
  /** Fraction of image width. */
  radius: z.number().finite().gt(0).max(0.5),
  outline: z.array(point).min(3).max(48).nullable(),
  color: hexColor.nullable(),
  /** How sure the detector is that this is a hold, separate from its type. */
  score: unit,
  /** Most likely first. */
  types: z.array(z.object({ type: z.enum(HOLD_TYPES), p: unit })).min(1),
  /** Degrees clockwise from up. Null when there is no evidence. */
  facing: z.object({ deg: z.number().finite().min(0).lt(360), confidence: unit }).nullable(),
  usage: z.object({ hand: z.boolean(), foot: z.boolean() }),
})

export const RouteProposalSchema = z.object({
  id: z.string().min(1),
  color: hexColor.nullable(),
  holdIds: z.array(z.string()),
  startIds: z.array(z.string()),
  finishIds: z.array(z.string()),
  confidence: unit,
})

export const WallEstimateSchema = z.object({
  /** Normalized image row of the floor or mat line. */
  floorV: unit.nullable(),
  angleDeg: estimate.nullable(),
  metersPerPixel: estimate.nullable(),
  /** 3×3, row-major: image pixels to a frontal view of the wall. */
  homography: z.array(z.number().finite()).length(9).nullable(),
})

export const DetectionResultSchema = z
  .object({
    detectorId: z.string().min(1),
    holds: z.array(DetectedHoldSchema),
    /** Best proposal first. */
    routes: z.array(RouteProposalSchema),
    wall: WallEstimateSchema,
    warnings: z.array(z.string()),
    ms: z.number().finite().min(0),
  })
  .superRefine((result, ctx) => {
    const ids = new Set(result.holds.map((h) => h.id))
    if (ids.size !== result.holds.length) ctx.addIssue({ code: 'custom', path: ['holds'], message: 'Duplicate hold ids.' })
    result.routes.forEach((route, i) => {
      const members = new Set(route.holdIds)
      if (route.holdIds.some((id) => !ids.has(id))) {
        ctx.addIssue({ code: 'custom', path: ['routes', i, 'holdIds'], message: 'References a hold that is not in the result.' })
      }
      if ([...route.startIds, ...route.finishIds].some((id) => !members.has(id))) {
        ctx.addIssue({ code: 'custom', path: ['routes', i], message: 'Start and finish holds must belong to the route.' })
      }
    })
  })

export type DetectedHold = z.infer<typeof DetectedHoldSchema>
export type RouteProposal = z.infer<typeof RouteProposalSchema>
export type WallEstimate = z.infer<typeof WallEstimateSchema>
export type DetectionResult = z.infer<typeof DetectionResultSchema>

export interface DetectRequest {
  /** Null asks the detector to find every color and propose routes. */
  color: ColorName | { rgb: { r: number; g: number; b: number }; tolerance?: number } | null
  /** 0–1. Higher finds more holds and more noise. */
  sensitivity?: number
  /** Also return holds outside the requested color. */
  includeOtherColors?: boolean
  /** Scale of the original image, if known. */
  metersPerPixel?: number | null
  wallAngleDeg?: number
}

export interface HoldDetector {
  readonly id: string
  detect(image: ImageData, request: DetectRequest): Promise<DetectionResult>
}
