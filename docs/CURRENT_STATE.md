# Current state

Audited 2026-12-24 at commit `d3f8aa1` (branch `realism`). **Measured** means it was run. **Read** means it was found in the code but not executed. Later progress is recorded in [TASKS.md](../TASKS.md).

## Since the audit

Added 2026-12-26 from reading the code at `cd3bebe`, and updated the same way on 2026-12-31. The rest of this page is the original audit and is not updated. On `77add65` (Repair 3, 2026-12-31), `npm run check` passed with 1068 tests in 52 files, and the unsigned simulator build succeeded. The app has not been started in a simulator or on an iPhone. The commit that records this changes documents only and cannot contain its own check result. Results, changed files and risks are in [TASKS.md](../TASKS.md#real-beta-and-replay-mission-2026-12-31).

| Area | Now in the code | Still missing |
|---|---|---|
| Animation (C-005) | Hips shift, then a limb lets go, reaches in a curve, lands and settles, at a pace that fits the move. The largest joint move per frame fell from 102.0–113.3 to 4.8–6.4 cm on V1, and from 145.2–164.9 to 6.6–6.8 cm on V4 | Comparison with real climbers |
| Planner (C-010) | Support before a release, hold and foot quality, tiredness in each hand, confidence and doubts. Weight and age are no longer used or asked for. 20 of 20 fixtures are solved, with and without the new model. The lowest support at a release rose on V1 (-0.48 to 0.27) but fell on V4 (-0.36 to -0.78) | The cause of the V4 drop; planning time on a phone; comparison with real climbers |
| Phone UI (C-007) | Four-step studio, drafts, several routes per photo, pinch zoom, larger touch areas, safe areas | Screenshots and a real phone test |
| Posts | Photo and video pages. Anyone can step through the posted beta with the climber drawn on the photo. A replay of a sample beta takes 46,188 to 64,005 bytes | A real phone test |
| Detection (C-008, G-005) | Color is optional; overlapping holds can each be chosen; uncertain holds are checked one by one | Timing a typical correction. Real-photo figures are in [TASKS.md](../TASKS.md) |
| 3D view (C-012) | Retired on 2026-12-28. The route and beta view is 2D only | The unused `@react-three/drei` and `@react-three/fiber` packages are still installed. `three` is used by one test |
| iPhone app | Unsigned Swift host with bundled web files. It builds for the simulator | Running it in a simulator, device tests, App Store work. See [IOS.md](IOS.md) |

Interactive beta planning now has a module worker client (`src/planner/planner.worker.ts`, `src/planner/planClient.ts`) with cancel, newest-request-wins, stale-result rejection, and main-thread fallback (C-006, written, not yet run). `npm run check`, `solvePose` profiling, the 100 ms main-thread target, and the 60-hold < 4 s target are not yet run or measured.

## Summary

Crux is a sound prototype of about 10,000 lines. It needs no rewrite. It is not ready to publish: recommended beta is often wrong, detection has never been measured on a real photo, and the commit does not pass its own build.

## Stack

React 19, TypeScript 6, Vite 8, Tailwind 4, Three.js with React Three Fiber (for the 3D view, since retired), Zod 4, Vitest 5. Client-only. Climbs are stored in IndexedDB, drafts in `localStorage`. There are no computer vision models or datasets.

## Features

| Area | State |
|---|---|
| Route editor, undo, import/export, local library | Working |
| Climber profile | Working UI; weight and age have no effect |
| Beta planner | Partial: beam search over hand and foot contacts, 7 stances, deadpoints, 3 strategies. Results unreliable |
| Biomechanics | Partial: pelvis position and lean, reach, high-step limit, heuristic loads, barn-door check. No fatigue or inside flags |
| Animation | Partial: 2D stick figure on the photo. The 3D view of the time, since retired, showed no climber |
| Hold detection | Partial: classical color segmentation. The user must pick the color |
| Hold classification | Weak: shape rules with fixed confidence |
| Route identification | Color match only. Start and finish guessed by height |
| Wall geometry | Manual angle and scale; floor line detected; no perspective correction |
| Phone UI | Poor |
| Deployment | None: no CI, hosting, PWA manifest, error reporting, or license file |

## Main problems

| # | Problem | Evidence | Task |
|---|---|---|---|
| 1 | Search stops two levels after its first goal, so it returns poor beta. The V1 sample is "At your limit" for a V5 climber | Measured: effort 1.16 at cost 20.7; 0.42 at cost 14.2 when allowed to continue | C-002 |
| 2 | More reach or flexibility can make a climb impossible | Measured: V4 sample fails with +15 cm wingspan or flexibility 1. Cause not traced | C-004 |
| 3 | The avatar's hand teleports between holds | Measured: 1.27 m in one 1/20-move sample | C-005 |
| 4 | The drawn body disagrees with the plan | Measured: overstretched limb in 78 of 141 frames | C-005 |
| 5 | Detection accuracy is unknown | Read: tests use synthetic ellipses only | G-001 |
| 6 | Re-detecting with no matches can leave a draft that will not reload | Measured | C-003 |
| 7 | `npm run build` fails | Measured: `segment.ts:402`, `EditorCanvas.tsx:153` | C-001 |
| 8 | Planning freezes the page | Measured: 1.7 s on samples, 7.3 s with 30 holds, 8.0 s (the limit) with 60 | C-006 |
| 9 | "Re-run" notice misses most edits | Measured: moving or retyping a hold, changing finger strength or wingspan | C-003 |
| 10 | Moves to a volume's side are titled "hold" | Measured | C-003 |
| 11 | Running a plan adds an undo step | Read | C-003 |
| 12 | No toe hooks; heel hooks only on volumes | Read | C-011 |
| 13 | The classifier never produces `pocket` | Read | G-006 |
| 14 | At 390 px the toolbar takes about 220 px, controls overlap, and playback is below the photo | Measured (screenshot) | C-007 |
| 15 | No pinch-zoom on touch screens | Read | C-007 |

## Tests

100 tests passed in 13.5 s. Coverage of coordinates, serialization, history, and the editor is good. Planner tests check that a plan exists and is legal, not that it is sensible, which is why problems 1 and 2 went unnoticed.

## Bundle

Main script 460 kB (147 kB gzipped). At the audit, the 3D view was a separate 948 kB chunk (252 kB gzipped), loaded on demand. That view is now retired.

## Reusable as is

`src/model/*`, `src/lib/library.ts`, `src/lib/imageFile.ts`, `src/planner/patches.ts`, `twoBoneIk` in `src/avatar/skeleton.ts`, `src/components/form.tsx`.
