# Architecture

## Data flow

```
photo ─► imageFile (resize, strip EXIF) ─► HoldDetector ─► DetectionResult
                                                              │ integration/
                                                              ▼
                 editor (user corrections) ◄──────────────► Route (saved, versioned)
                                                              │
ClimberProfile ───────────────────────────────► buildContext ─┤
                                                              ▼
          candidates ─► pose ─► loads ─► ranking ─► Beta[] ─► skeletonAt(time) ─► 2D overlay on the photo
```

## Modules

| Concern | Location | Owner |
|---|---|---|
| Detection contract | `src/contracts/` | Shared |
| Computer vision | `src/detect/` | Gemini |
| Detection to route holds | `src/integration/` | Claude |
| Holds, routes, coordinates, saved format | `src/model/` | Claude |
| Wall geometry | `src/model/coords.ts` (`wallFrame`) | Claude |
| Climber profile and body dimensions | `src/climber/profile.ts` | Claude |
| Hold contact patches | `src/planner/patches.ts` | Claude |
| Grip and foot capacity | `src/planner/grip.ts` | Claude |
| Pose solving and loads | `src/planner/body.ts` | Claude |
| Search and ranking | `src/planner/search.ts` | Claude |
| Explanations | `src/planner/explain.ts` | Claude |
| Skeleton and playback | `src/avatar/skeleton.ts`, `src/state/usePlayback.ts` | Claude |
| Climb library | `src/lib/library.ts` | Claude |
| UI | `src/App.tsx`, `src/components/` | Claude |

## Decisions

1. **Client-only until proven insufficient.** Detection and planning run in the browser. This keeps photos on the device and hosting simple. Add a backend only if a useful detector cannot run on a phone.
2. **Detection sits behind a contract.** The UI and planner never import detector internals; the UI gets its color helpers from `src/integration/holdColor.ts`. See [API_CONTRACTS.md](API_CONTRACTS.md).
3. **`planBeta(route, profile)` stays the planner's entry point** while its stages are separated (C-011).
4. **Heavy work leaves the main thread.** Planner first (C-006), then the learned detector (G-004).
5. **Phone web app first, then iPhone.** One web codebase serves both. The iPhone app is a small Swift host that bundles the web build; see [IOS.md](IOS.md).
6. **Saved routes stay portable.** Format changes follow [route-schema.md](route-schema.md).
7. **The route and beta view is 2D only.** The climber is drawn over the photo by `AvatarOverlay`. The skeleton keeps its depth values, which the planner and drawing need. The 3D wall preview is retired (C-012).

## Planner in brief

A search node is four contacts (two hands, two feet) plus a body pose. Each step moves one limb, or swaps both feet. For each move the planner solves a pose, estimates load on each hand as a share of bodyweight, and compares it with that climber's capacity on that hold. **Effort** is load divided by capacity; 1.0 means the estimated limit. Cost combines effort, move type, stance, and style.

All capacities, cones, and costs are hand-set estimates.

## Limits

- One photo cannot show hold depth, texture, or true wall angle. User correction is part of the product.
- The wall is treated as one flat panel, photographed from the front.
- No result has been compared with real climbs. Effort and feasibility must stay labeled as estimates.
