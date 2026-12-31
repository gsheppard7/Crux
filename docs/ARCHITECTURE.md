# Architecture

## Data flow

```
photo ─► imageFile (resize, strip EXIF) ─► detectClient ─► HoldDetector (worker) ─► DetectionResult
                                                              │ integration/
                                                              ▼
                 editor (user corrections) ◄──────────────► Route (saved, versioned)
                                                              │
ClimberProfile ───────────────────────────────► buildContext ─┤
                                                              ▼
          candidates ─► pose ─► loads ─► ranking ─► Beta[] ─► skeletonAt(time) ─► 2D overlay on the photo

Route (a draft until posted) + video reference ─► Composer ─► Post: page 1 beta photo with replay, page 2 video
```

A post holds a recording of the chosen beta, not the plan. It plays the same after the climb is edited or deleted, and for another climber. See [API_CONTRACTS.md](API_CONTRACTS.md#replay-in-a-post).

A tap is matched against every hold under it (`src/components/holdHits.ts`), not only the one painted on top. If it can mean several, `HoldChooser` asks, and nothing changes until one is chosen.

A tap on a missed hold adds a circle at once. `segmentTap` then asks the same client for the hold's shape. If there is none, or it takes more than 2 seconds, the circle stays.

## Modules

| Concern | Location | Owner |
|---|---|---|
| Detection contract | `src/contracts/` | Shared |
| Computer vision | `src/detect/` | Gemini; Codex for the 2026-12-30 mission |
| Detection to route holds | `src/integration/` | Claude |
| Detection worker, and its fallback to the main thread | `src/integration/detectWorker.ts`, `detectClient.ts` | Claude |
| Holds, routes, coordinates, saved format | `src/model/` | Claude |
| Wall geometry | `src/model/coords.ts` (`wallFrame`) | Claude |
| Climber profile and body dimensions | `src/climber/profile.ts` | Claude |
| Hold contact patches | `src/planner/patches.ts` | Claude |
| Grip and foot capacity | `src/planner/grip.ts` | Claude |
| Pose solving and loads | `src/planner/body.ts` | Claude |
| Search and ranking | `src/planner/search.ts` | Claude |
| Planner worker, and its fallback to the main thread | `src/planner/planner.worker.ts`, `planClient.ts` | Claude (C-006: Mr. Meeseeks / Gemini for this mission only) |
| Explanations | `src/planner/explain.ts` | Claude |
| Skeleton, pace and playback | `src/avatar/skeleton.ts`, `src/avatar/timing.ts`, `src/state/usePlayback.ts` | Claude |
| Replay in posts | `src/social/replay.ts`, `src/social/PostReplay.tsx` | Claude |
| Which hold a tap or key means | `src/components/holdHits.ts`, `src/components/HoldChooser.tsx` | Claude |
| Open route, undo, draft autosave | `src/state/useRouteEditor.ts` | Claude |
| Climb library, drafts, photos stored once | `src/lib/library.ts` | Claude |
| Videos: picking, storing, playing, cleanup | `src/media/` | Claude |
| Studio: canvas and the steps Holds, Size, Beta, Post | `src/App.tsx`, `src/studio/`, `src/components/` | Claude |
| Feed, profiles, drafts on the profile, composer, posts | `src/social/` | Claude |

## Decisions

1. **Client-only until proven insufficient.** Detection and planning run in the browser. This keeps photos on the device and hosting simple. Add a backend only if a useful detector cannot run on a phone.
2. **Detection sits behind a contract.** The UI and planner never import detector internals; the UI gets its color helpers from `src/integration/holdColor.ts`. See [API_CONTRACTS.md](API_CONTRACTS.md).
3. **`planBeta(route, profile)` stays the planner's entry point** while its stages are separated (C-011).
4. **Heavy work leaves the main thread.** Detection and tap segmentation run in a module worker, which keeps the pixels of the last photo, so each photo is decoded once. Beta planning also runs in a module worker (`src/planner/planner.worker.ts`, via `src/planner/planClient.ts`), receiving the route without `image.dataUrl` or `session`. If either worker cannot start or fails, the same code runs on the main thread.
5. **Phone web app first, then iPhone.** One web codebase serves both. The iPhone app is a small Swift host that bundles the web build; see [IOS.md](IOS.md).
6. **Saved routes stay portable.** Format changes follow [route-schema.md](route-schema.md).
7. **The route and beta view is 2D only.** The climber is drawn over the photo by `AvatarOverlay`. The skeleton keeps its depth values, which the planner and drawing need. The 3D wall preview is retired (C-012).
8. **A video is deleted only when nothing refers to it.** Saved climbs, open and parked routes, undo steps and posts are all checked. If any of them cannot be read, nothing is deleted.

## Planner in brief

A search node is four contacts (two hands, two feet) plus a body pose. Each step moves one limb, or swaps both feet. For each move the planner solves a pose, estimates load on each hand as a share of bodyweight, and compares it with that climber's capacity on that hold. **Effort** is load divided by capacity; 1.0 means the estimated limit. Cost combines effort, move type, stance, and style. It also counts support before a release, how well holds suit the hand or foot, and tiredness in each hand.

All capacities, cones, and costs are hand-set estimates. See [MOVEMENT_EVIDENCE.md](MOVEMENT_EVIDENCE.md).

## Limits

- One photo cannot show hold depth, texture, or true wall angle. User correction is part of the product.
- The wall is treated as one flat panel, photographed from the front.
- No result has been compared with real climbs. Effort and feasibility must stay labeled as estimates.
