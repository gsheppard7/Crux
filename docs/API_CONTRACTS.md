# Contracts

## Detection (shared)

Source of truth: `src/contracts/detection.ts`, which also holds the Zod schemas. `runDetector` in `src/integration/` validates every result against them. Change it only in a dedicated commit agreed by both agents.

```ts
interface HoldDetector {
  id: string
  detect(image: ImageData, request: DetectRequest): Promise<DetectionResult>
}

interface DetectRequest {
  /** null = find every color and propose routes. */
  color: ColorName | { rgb: { r: number; g: number; b: number }; tolerance?: number } | null
  sensitivity?: number              // 0 to 1
  includeOtherColors?: boolean
  metersPerPixel?: number | null    // original image pixels
  wallAngleDeg?: number
}

interface DetectionResult {
  detectorId: string
  holds: DetectedHold[]
  routes: RouteProposal[]           // best first
  wall: WallEstimate
  warnings: string[]
  ms: number
}

interface DetectedHold {
  id: string                        // unique within this result
  center: { u: number; v: number }
  radius: number                    // fraction of image width
  outline: { u: number; v: number }[] | null
  color: string | null              // #rrggbb
  score: number                     // 0 to 1: is this a hold?
  types: { type: HoldType; p: number }[]        // most likely first, never empty
  facing: { deg: number; confidence: number } | null
  usage: { hand: boolean; foot: boolean }
}

interface RouteProposal {
  id: string
  color: string | null
  holdIds: string[]
  startIds: string[]
  finishIds: string[]
  confidence: number
}

interface WallEstimate {
  floorV: number | null
  angleDeg: { value: number; confidence: number } | null
  metersPerPixel: { value: number; confidence: number } | null
  homography: number[] | null       // 9 values, row-major: image to frontal wall
}
```

### Rules

- `u` and `v` are normalized to the original image, origin top-left. `facing.deg` is clockwise from up: 0 is a normal down-pull.
- `startIds` and `finishIds` must be in `holdIds`, and `holdIds` must exist in `holds`.
- Use `null` when there is no evidence. Do not invent a value.
- `score` and `types[0].p` are separate: a detector can be sure it sees a hold and unsure of its type.
- A failed detection returns an empty result with a warning. Throw only for a programming or loading error.

### From detection to route

`src/integration/detectionToHolds.ts` (Claude) turns a result and a chosen proposal into `Hold[]` with new IDs, `source: 'model'`, default depth, and default difficulty. Detectors do not set those.

## Planner

```ts
planBeta(route: Route, profile: ClimberProfile, options?: PlanOptions): PlanResult
```

- Types: `src/planner/types.ts`. Same input gives the same output unless the time limit is reached.
- On failure it returns a reason, diagnostics, and the furthest partial beta. It does not throw for an unsolvable route.
- C-006 adds an asynchronous client around this function without changing it.

## Playback

```ts
skeletonAt(beta: Beta, ctx: PlannerContext, time: number): { skeleton: Skeleton; step: BetaStep; t: number }
```

`floor(time)` is the step; the fraction is progress through its motion. Joints are wall-local meters. Every renderer, 2D or 3D, uses this function.

## Saved routes

See [route-schema.md](route-schema.md).
