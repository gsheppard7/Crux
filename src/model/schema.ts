import { z } from 'zod'
import { ClimbSessionSchema } from './session'

/**
 * Route file format, version 3. See docs/route-schema.md for the full
 * description of every field and of the coordinate systems.
 *
 * Bump ROUTE_SCHEMA_VERSION on any breaking change and add a migration step
 * in serialize.ts.
 */
export const ROUTE_SCHEMA_VERSION = 3 as const
export const ROUTE_FORMAT = 'crux.route' as const

export const HOLD_TYPES = [
  'jug',
  'crimp',
  'edge',
  'sloper',
  'pinch',
  'pocket',
  'undercling',
  'sidepull',
  'volume',
  'foot-chip',
  'unknown',
] as const

export const HOLD_SOURCES = ['manual', 'sample', 'model'] as const
export const FOOT_RULES = ['open', 'route-only'] as const
/** `climber` means the user sized a climber figure on the photo, and their height sets the scale. */
export const SCALE_SOURCES = ['default', 'wall-width', 'reference-hold', 'floor-height', 'climber'] as const
export const STUDIO_STEPS = ['holds', 'size', 'beta', 'post'] as const

/**
 * What a limb can do on one spot of a hold. Cones are planning priors, not
 * measured friction.
 */
export const PATCH_ROLES = ['hand', 'foot-edge', 'smear', 'heel', 'toe'] as const

export const ContactPatchSchema = z.object({
  id: z.string().min(1),
  role: z.enum(PATCH_ROLES),
  /** Meters from the hold center, wall frame. */
  dx: z.number().finite(),
  dy: z.number().finite(),
  dz: z.number().finite(),
  /** Unit normal. +z points out of the wall, toward the climber. */
  nx: z.number().finite(),
  ny: z.number().finite(),
  nz: z.number().finite(),
  /** Half-angle of the usable force cone, in degrees. An estimate. */
  coneDeg: z.number().finite().min(0).max(180),
  widthM: z.number().finite().min(0).max(2),
})

const unit = z.number().finite().min(0).max(1)

export const HoldSchema = z.object({
  id: z.string().min(1),
  /** Short user-facing label, e.g. "7" or "LH start". */
  label: z.string().max(40).default(''),
  /** Normalized image x in [0,1], left → right. */
  u: unit,
  /** Normalized image y in [0,1], top → bottom. */
  v: unit,
  /** Radius as a fraction of the image width. */
  radius: z.number().finite().gt(0).max(0.5),
  type: z.enum(HOLD_TYPES),
  /**
   * Direction the usable surface faces, in degrees clockwise from "up" in the
   * wall plane. 0 = faces up (down-pull), 90 = faces right, 180 = faces down
   * (undercling), 270 = faces left. null = unknown / omnidirectional.
   */
  facingDeg: z.number().finite().min(0).lt(360).nullable(),
  /** Member of the current problem (vs. other holds on the wall). */
  inRoute: z.boolean(),
  allowHand: z.boolean(),
  allowFoot: z.boolean(),
  /** Subjective grip difficulty 1 (easy) – 5 (hard); null = unknown. */
  difficulty: z.number().int().min(1).max(5).nullable(),
  /** Estimated protrusion from the wall surface in cm; null = unknown. */
  depthCm: z.number().finite().min(0).max(200).nullable(),
  /** Confidence in this annotation, 0–1. Manual annotations default to 1. */
  confidence: unit,
  source: z.enum(HOLD_SOURCES),
  note: z.string().max(500).default(''),
  /** Observed hold color as #rrggbb (set by auto-detection), or null. */
  color: z
    .string()
    .regex(/^#[0-9a-f]{6}$/i)
    .nullable()
    .default(null),
  /**
   * Detected silhouette in normalized image coords, around the centroid.
   * Null for manual holds, which stay circles of `radius`.
   */
  outline: z
    .array(z.object({ u: unit, v: unit }))
    .min(3)
    .max(48)
    .nullable()
    .default(null),
  /**
   * Optional contact spots. Null means the planner derives them from type,
   * facing, radius, and depth. Cones and normals are estimates.
   */
  patches: z.array(ContactPatchSchema).nullable().default(null),
  /** True on a hold that detection found and the user then corrected, which makes its `source` manual. */
  detected: z.boolean().optional(),
  /**
   * True on a hold carried into another route of the same photo, until the user
   * changes it there. A color choice may still set whether it is in the route.
   */
  undecided: z.boolean().optional(),
})

export const RouteImageSchema = z.object({
  name: z.string(),
  /** Pixel dimensions of the image the normalized coordinates refer to. */
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  /** Embedded image as a data: URL, or null if the file was exported without it. */
  dataUrl: z.string().startsWith('data:image/').nullable(),
  /** Which photo is missing, when `dataUrl` is null and it is known. See photo.ts. */
  signature: z.string().optional(),
})

export const WallSchema = z.object({
  /** 0 = vertical, positive = overhanging, negative = slab. 90 = roof. */
  angleDeg: z.number().finite().min(-45).max(90),
  /** Real-world meters per image pixel, assuming a frontal photo of a planar wall. */
  metersPerPixel: z.number().finite().positive(),
  scaleSource: z.enum(SCALE_SOURCES),
  /**
   * Normalized image row where the wall meets the floor / top of the mats.
   * Wall-local y = 0 there. null = the photo's bottom edge is the floor.
   */
  floorV: unit.nullable().default(null),
})

/** The user's video of the climb. The video itself is a Blob stored under `id`, never part of the route. */
export const VideoRefSchema = z.object({
  id: z.string().min(1),
  name: z.string(),
  type: z.string(),
  /** Bytes. */
  size: z.number().finite().min(0),
  durationS: z.number().finite().min(0).nullable(),
  /** Pixels. */
  width: z.number().finite().min(0).nullable(),
  height: z.number().finite().min(0).nullable(),
})

/** Clamped instead of rejected, so a figure dragged past the edge cannot make a draft unreadable. */
const clampedUnit = z
  .number()
  .finite()
  .transform((n) => Math.min(1, Math.max(0, n)))

/** Where the climb is in the studio. A climb with this and no `postId` is a draft. */
export const StudioSchema = z.object({
  step: z.enum(STUDIO_STEPS),
  /** The user has set or accepted the wall scale. */
  sizeSet: z.boolean(),
  /** Where the climber figure stands on the photo. */
  figure: z.object({ u: clampedUnit, v: clampedUnit }).nullable(),
  /** The post made from this climb. */
  postId: z.string().nullable(),
})

/** A detected hold the user deleted. Detection does not add one here again. */
export const DismissedSpotSchema = z.object({
  u: unit,
  v: unit,
  /** As `Hold.radius`. */
  radius: z.number().finite().gt(0).max(0.5),
})

export const RouteSchema = z.object({
  format: z.literal(ROUTE_FORMAT),
  schemaVersion: z.literal(ROUTE_SCHEMA_VERSION),
  id: z.string().min(1),
  name: z.string().max(120),
  grade: z.string().max(20).default(''),
  notes: z.string().max(5000).default(''),
  createdAt: z.string(),
  updatedAt: z.string(),
  image: RouteImageSchema,
  wall: WallSchema,
  footRule: z.enum(FOOT_RULES),
  holds: z.array(HoldSchema),
  startHoldIds: z.array(z.string()),
  finishHoldIds: z.array(z.string()),
  /** True once the user has changed the start holds, even to none. Detection then does not choose others. */
  startEdited: z.boolean().optional(),
  finishEdited: z.boolean().optional(),
  dismissed: z.array(DismissedSpotSchema).optional(),
  /** Kept on this device only. Exported files leave out `video` and `studio`. */
  video: VideoRefSchema.nullable().optional(),
  studio: StudioSchema.optional(),
  /** Saved climber, avatar color, and beta plan for this problem. */
  session: ClimbSessionSchema.nullable().default(null),
})

export type Hold = z.infer<typeof HoldSchema>
export type HoldType = (typeof HOLD_TYPES)[number]
export type PatchRole = (typeof PATCH_ROLES)[number]
export type ContactPatch = z.infer<typeof ContactPatchSchema>
export type RouteImage = z.infer<typeof RouteImageSchema>
export type Wall = z.infer<typeof WallSchema>
export type VideoRef = z.infer<typeof VideoRefSchema>
export type Studio = z.infer<typeof StudioSchema>
export type StudioStep = (typeof STUDIO_STEPS)[number]
export type DismissedSpot = z.infer<typeof DismissedSpotSchema>
export type FootRule = (typeof FOOT_RULES)[number]
export type Route = z.infer<typeof RouteSchema>
