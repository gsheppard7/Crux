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

Optional fields. Plans saved before stamp version `v3` have none of them, so readers must allow for that. All values are estimates.

| Field | Meaning |
|---|---|
| `BetaStep.prep.pose` | Hips just before the limb lets go, with all of the previous step's contacts kept |
| `BetaStep.prep.support` | What the remaining contacts can spare: 1 is plenty, 0 is the limit, below 0 is not enough |
| `BetaStep.prep.shiftM` | How far the hips move to get there, in meters |
| `BetaStep.fatigue` | `{ LH, RH }` after the step, from 0 (fresh) to 1 (spent) |
| `BetaStep.effort` | Worst hand effort of the step, with tiredness counted |
| `Beta.crux` | Why the hardest step is hard, in words |
| `Beta.confidence` | `low` or `fair`. Never better, because the inputs are estimates |
| `Beta.doubts` | What the beta depends on that the model cannot judge well |

`prep` is also missing on the start, and when no legal pose reaches every old contact.

A saved plan is stored without a schema. `playablePlan(session)` in `src/model/session.ts` returns it only if the studio can show it. Otherwise the climb opens without a beta.

## Playback

```ts
skeletonAt(beta: Beta, ctx: PlannerContext, time: number): { skeleton: Skeleton; step: BetaStep; t: number }
```

`floor(time)` is the step; the fraction is progress through its motion. Joints are wall-local meters. The studio draws from this function, and a post records its replay from it.

`moveDurations(beta, ctx)` in `src/avatar/timing.ts` gives the seconds of each step: 1 for the start, 0.8 to 3.5 for a move.

## Replay in a post

`Post.replay` in `src/social/replay.ts` holds the climber's movement, so that a post plays without its climb, its climber or the planner. It is optional and part of the `crux-post-1` file.

| Field | Value |
|---|---|
| `version` | `1` |
| `avatarColor` | `#rrggbb` |
| `image` | `{ width, height }` of the photo in pixels |
| `steps[].limb` | The moving limb (`LH`, `RH`, `LF`, `RF`), or `null` |
| `steps[].limbs` | For each limb: `state` (`moving`, `planted` or `free`) and `hold` (an ID or `null`) |
| `steps[].note` | Text of the step, at most 500 characters |
| `steps[].duration` | Seconds, 0.1 to 30. Optional; missing means 1 |
| `steps[].t` | Times of the frames within the step, integers from 0 to 1024 |
| `steps[].uv` | 15 joints × (u, v) for each frame, in 1/10,000 of the photo, from -20,000 to 30,000 |
| `steps[].stretch` | Optional. For each frame, a bit for each overstretched limb, in the order LH, RH, LF, RF |

- Limits: 120 steps, 300 frames in a step, 3,000 frames in all, and 400,000 bytes.
- Frames are kept where the movement bends, to within 0.15% of the photo's longer side. If that does not fit the limits, 0.3% and 0.6% are tried. If those do not fit either, the post has no replay.
- Only a current plan that reaches the finish is recorded.
- A bad replay is dropped and the post is kept. Older posts without one still show their steps as text.

## Saved routes

See [route-schema.md](route-schema.md).
