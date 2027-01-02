# Task board

Single source of truth for status. Details are in the linked task files. Rules are in [AGENTS.md](AGENTS.md).

Statuses: `READY`, `IN_PROGRESS`, `BLOCKED`, `REVIEW`, `DONE`. Complexity is relative: S, M, L.

| ID | Agent | Priority | Status | Depends on | Complexity | Title |
|---|---|---|---|---|---|---|
| C-001 | Claude | P0 | DONE | - | S | Green build, CI, detection contract |
| C-002 | Claude | P0 | DONE | C-001 | M | Search stopping and ranking |
| C-003 | Claude | P0 | DONE | C-001 | M | Data safety and stale-plan fixes |
| C-004 | Claude | P0 | DONE | C-002 | M | More reach or flexibility must not break a climb |
| C-005 | Claude | P1 | IN_PROGRESS | C-002 | M | Continuous limb motion, one body geometry. Written: phases of a move, the same motion in posts. Check passed on `77add65`. Left: watching both samples, comparison with real climbers |
| C-006 | Mr. Meeseeks (Gemini, this mission only) | P1 | REVIEW | C-002 | M | Planner in a Web Worker. Written, not run |
| C-007 | Claude | P1 | IN_PROGRESS | C-003 | L | Mobile-first shell. Written: four-step studio, drafts, several routes per photo, two-page video posts, replay in posts. Check and simulator build passed on `77add65`. Left: screenshots at 390x844, running it in a simulator and on an iPhone |
| C-008 | Claude | P1 | IN_PROGRESS | C-007, G-003 | M | Detection review UI. Written: one-tap corrections with outlines, detection in a worker, a chooser for overlapping holds, stepping through uncertain holds. Check passed on `77add65`. Left: timing a typical correction on a phone |
| C-009 | Claude | P1 | BLOCKED | C-007 | S | PWA and static deploy |
| C-010 | Claude | P2 | REVIEW | C-004 | M | Every profile input matters; fatigue. Written, not merged; check passed on `77add65`. Before and after figures are below |
| C-011 | Claude | P2 | BLOCKED | C-010 | L | Hooks, inside flags, planner stages |
| C-012 | Claude | P2 | REVIEW | - | S | Climber in the 3D view. Retired, not built: the app is now 2D only |
| G-001 | Gemini | P0 | REVIEW | C-001 | M | Evaluation harness and baseline |
| G-002 | Gemini | P0 | DONE | - | S | Dataset, model, and license research |
| G-003 | Codex (from Gemini) | P1 | REVIEW | G-001 | M | Better classical detector, route proposals. Measured below |
| G-004 | Gemini | P1 | BLOCKED | G-001, G-002 | L | In-browser segmentation model |
| G-005 | Gemini | P1 | REVIEW | G-003 | M | Route grouping and start/finish |
| G-006 | Gemini | P2 | BLOCKED | G-004 | L | Hold type and facing classifier |
| G-007 | Gemini | P2 | REVIEW | G-001 | M | Perspective and scale |

## Climb creation mission, 2026-12-30

**Reassignment:** for this mission only, `src/detect/**` and `tools/cv/**` moved from Gemini to Codex (vector). Claude did the rest. Ownership returns to [AGENTS.md](AGENTS.md) afterwards.

Detection on 19 real photos with 1,688 labeled holds, copied from [tools/cv/README.md](tools/cv/README.md):

| | Recall | Precision |
|---|---|---|
| All photos (goal: recall at least 65%, precision at least 50%) | 37.4% → **65.9%** | 50.0% → **52.2%** |
| Held-out gym, 2 photos, 128 labels (goal: higher recall) | 46.1% → **73.4%** | 81.9% → **77.7%** |

- All three goals were met. The margins on all photos are small, that figure includes the gym used for tuning, and precision on the held-out gym fell. 575 holds are still missed and 1,020 reports are wrong.
- Tap correction outlined 49 of 126 difficult misses well enough (IoU at least 0.50). A wrong or missing outline still gives a hold.
- Mean time went from 39 to 204 ms per photo on the development Mac. **The goal of about 2 seconds on a phone is not measured.**
- Not yet done, on an iPhone 16: detection speed, the worker under `crux://app`, camera, recording, blob video playback, gestures and app kill. See [docs/IOS.md](docs/IOS.md#physical-iphone-checks).

### Repair 3 · REVIEW

**Result** — In Node, transferred pixels and pixels from another JavaScript realm passed the original-size and half-size checks without a canvas. The flow test now waits for the draft thumbnail and all four progress labels together. The orchestrator's full check is pending.

## Real beta and replay mission, 2026-12-31

Covers C-005, C-007, C-008 and C-010. The figures come from Citadel's combined check of `77add65` (Repair 3) on 2026-12-31, as supplied by the project owner. The commit that adds them changes documents only. It cannot contain the result of its own check.

| Check | Result on `77add65` |
|---|---|
| `npm ci` | Passed, 329 packages |
| `npm run check` | Passed: 1068 tests in 52 files, then the four measurement runs below |
| Detection harness (`measure:harness`) | 5 tests passed |
| Planner (`measure:planner`) | 42 tests passed |
| Motion (`measure:motion`) | 149 tests passed |
| App detector (`measure:detection`) | 15 tests passed, no regressions |
| Unsigned iOS simulator build | Succeeded, with the web files copied. The app was not started |

### Measured changes

**Planner**, all 20 movement fixtures. "Before" is the current code with the movement model off.

| Measure | Before | After |
|---|---|---|
| Fixtures solved | 20 of 20 | 20 of 20 |
| Reach violations | 0 | 0 |
| Positions expanded, total | 8520 | 8662 |
| Planning time, total | 14499 ms | 15838 ms (about 9% more) |
| V1 sample, lowest support at release | -0.48 | 0.27 |
| V4 sample, lowest support at release | -0.36 | **-0.78 (worse)** |
| V4 sample, cost | 54.4 | 70.4. The scales differ, so do not compare them |

Support is an estimate: 1 is the most, 0 is the model's limit, and below 0 is past it.

**Motion** on the two samples. "Before" is the motion from before C-005, drawing the same betas.

| Measure | Before | After | Limit |
|---|---|---|---|
| V1, largest joint move per frame | 102.0–113.3 cm | 4.8–6.4 cm | 10 cm |
| V4, largest joint move per frame | 145.2–164.9 cm | 6.6–6.8 cm | 10 cm |
| Overstretched frames | not supplied | 0% | 2% |
| Planted contact error | not supplied | 0 mm | 5 mm |

**Replay size** in bytes. The limit is 400,000.

| Sample | Each beta | Stretched to 49 steps |
|---|---|---|
| V1 | 46,188 and 51,714 | 176,578 |
| V4 | 64,005, 60,926 and 54,720 | 218,642 |

The tests also require a replay to stay within 0.4% of the photo's longer side of the studio figure, with the same move times and contacts within 6 mm.

**Not available here:** the check printed these, but they were not supplied.
- Planner: the rows for the other 18 fixtures, the V1 cost, effort, and the sequences.
- Motion: the rows for each of the 20 fixtures, and preparation and frame times.
- Replays: the number of steps and frames in each.

`npm run measure:planner`, `npm run measure:motion` and `npx vitest run --disable-console-intercept --silent=false src/social/replay.test.ts` print them again.

### Repair 3 of this mission · REVIEW

Commit `77add65`. **Its combined check passed on 2026-12-31**, including the stricter motion test. It is not merged.

| Finding | Change | Test |
|---|---|---|
| Importing a post could replace a stored one that the feed cannot read | Imports only insert, and change nothing if the ID is taken | `src/social/Crux.test.tsx`, `src/social/posts.test.ts` |
| An imported post could disappear because its author ID became too long | Refused with a message, before anything is stored | `src/social/Crux.test.tsx` |
| Delete in an open hold's details worked while the chooser highlighted another hold | That press only closes the chooser | `src/App.studio.test.tsx` |
| Damaged steps, contacts or texts in a saved beta could stop playback or posting | All of them are checked. The climb stays and the beta is left out | `src/model/session.test.ts`, `src/social/posts.test.ts` |
| The motion test left out moves next to a catch past reach | Every overstretched frame now counts toward the 2% limit. Drift leaves out only the limb that the plan puts past its reach | `src/avatar/motion.test.ts` |
| The studio slider stopped between poses with reduced motion, and a chosen move showed its starting pose | Settled poses only, and the title, limb and pose belong to the same move, as in posts | `src/components/BetaPanel.test.tsx`, `src/state/usePlayback.test.ts` |

Other files changed: `src/social/Crux.tsx`, `src/social/store.ts`, `src/social/posts.ts`, `src/components/HoldChooser.tsx`, `src/components/BetaPanel.tsx`, `src/components/AvatarOverlay.tsx`, `src/state/usePlayback.ts`, `src/model/session.ts`, `src/avatar/skeleton.ts`, `src/test/storage.ts`, `src/App.session.test.tsx`, this file, `tasks/CLAUDE_TASKS.md`, `docs/CURRENT_STATE.md`, `docs/IOS.md` and `docs/MOVEMENT_EVIDENCE.md`.

### Other files changed in this mission

With the Repair 3 files above, this is the full list for `faa09f6..77add65`.

| Area | Files |
|---|---|
| Docs and config | `docs/API_CONTRACTS.md`, `docs/ARCHITECTURE.md`, `docs/TESTING.md`, `docs/route-schema.md`, `package.json` |
| `src/` | `App.tsx`, `App.test.tsx`, `App.flow.test.tsx` |
| `src/avatar/` | `limbStates.ts`, `timing.ts` |
| `src/climber/` | `profile.ts` |
| `src/components/` | `AvatarFigure.tsx`, `ClimberModal.tsx`, `EditorCanvas.tsx`, `EditorCanvas.test.tsx`, `HoldChooser.test.tsx`, `HoldInspector.tsx`, `HoldList.tsx`, `LibraryModal.tsx`, `LibraryModal.test.tsx`, `holdHits.ts`, `holdHits.test.ts`, `studio.css` |
| `src/integration/` | `holdTools.ts`, `holdTools.test.ts` |
| `src/media/` | `videoCleanup.ts`, `videoCleanup.test.ts` |
| `src/model/` | `route.ts`, `route.test.ts` |
| `src/planner/` | `baseline.snapshot.ts`, `body.ts`, `explain.ts`, `grip.ts`, `movement.test.ts`, `search.ts`, `stamp.ts`, `stamp.test.ts`, `types.ts` |
| `src/social/` | `Composer.tsx`, `PostCard.tsx`, `PostCarousel.tsx`, `PostReplay.tsx`, `PostReplay.test.tsx`, `replay.ts`, `replay.test.ts`, `social.css` |
| `src/studio/` | `BetaStep.tsx`, `HoldsStep.tsx`, `HoldsStep.test.tsx` |
| `src/test/` | `climb.ts`, `motionBefore.ts`, `movementFixtures.ts` |

### Remaining risks

- On the V4 sample, the lowest support at release got worse with the movement model, from -0.36 to -0.78. At least one release in that beta is well past what the model counts as supported. The cause is not traced. Look at it with a real climber or before tuning the model further.
- If a motion limit fails in a later run, report the fixture and the value. Do not loosen the limit.
- Planning time on a phone is not measured.
- `docs/MOVEMENT_EVIDENCE.md` still says that the stricter motion test has not been run again and that no planner figures are recorded. The results above replace both statements.
- Nothing was run in a simulator, on an iPhone or with a real climber. Manual steps are in [docs/IOS.md](docs/IOS.md#manual-repros).

## External blockers

| ID | Needed from | What |
|---|---|---|
| PHOTOS | User | Partial unblocked via Tomáš Sláma `CC BY-SA 4.0` (19 photos, 2 gyms, kept local/gitignored). Still needed for G-007 real-wall error & G-004 training/eval: 3rd+ gym, wall angles, known measurements, fine-grained hold types |

## Cross-agent requests

| Date | From | To | Request | Status |
|---|---|---|---|---|
| 2026-12-24 | Claude | Gemini | `detectFloorV` reports a floor at v=0.73 on the V1 sample, which has no mat. That moves the suggested start holds up the wall. Return `null` when no mat is visible, and add this case to the G-001 baseline. Fits G-003 | DONE (branch `gemini/eval-harness`: added bottom-anchor, min-thickness, and sharp horizontal step-edge check in `src/detect/segment.ts` + V1 gradient/vignette regression test in `src/detect/detect.test.ts`) |
| 2026-12-24 | Gemini | Claude | For C-009 (static deploy): consider serving `Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Embedder-Policy: require-corp` so future `onnxruntime-web` (G-004) can use multi-threaded WASM (`SharedArrayBuffer`); single-threaded SIMD works without them. No dependency request yet (wait until G-004 is READY). | OPEN |
| 2026-12-26 | Claude | Gemini | `src/detect/detector.ts:122` uses `gB[i11]` for the `w01` term where `gB[i01]` looks intended (lines 120 and 121 use `i01`). This skews the wall color estimate. Please confirm, fix, and measure before and after. Fits G-003 | REVIEW (confirmed copy-paste typo; fixed `gB[i11]` -> `gB[i01]`, exported `buildLocalBackgroundLab`, added exact 2×2 grid regression test in `src/detect/detector.test.ts`; measured in the check on `ffa79d3`: overall synthetic scores are the same before and after) |
| 2026-12-26 | Claude | Gemini | `tools/cv/evalRunner.test.ts:85-98` scores the color-filtered legacy run against routes of every color, which penalizes correct filtering. Please score only the requested color, as `labelsFor` in `src/integration/detection.test.ts` does. A test there shows the size of the error: a perfect red-only answer on `syn-ambig-similar-hues` has 0 misses and 1 route when scored fairly, but 9 misses and 3 routes with `runSuite`'s labels. Please add the same hold, route, start and finish count checks to the runner. Three reviews have now failed on this. Fits G-001 | REVIEW (added `filterPhotoToTargetColor`, red-only scoring regression test, and count assertions `30` holds / `6` routes / `6` starts / `6` finishes in `tools/cv/evalRunner.test.ts`; measured in the check on `ffa79d3`: 30/0/0 holds, route F1 88.9%, starts 1/6, finishes 5/6) |
| 2026-12-27 | Claude | Gemini | QA failed G-001 again on the eighth repair. Please replace the "pending rerun" cells in `tools/cv/README.md:63-66` with measured precision, recall, F1, route F1 and endpoint counts, and add fixed expected scores to `tools/cv/evalRunner.test.ts`. Comparing two runs of the same code cannot catch a drop that repeats in both. The figures must come from a real `npm run measure:harness` run | REVIEW (Repair 10 preserved the pre-change detector via `createClassicalDetector({ legacyBgInterpTypo: true, enableOverlapSplit: false })`. Repair 11: Gemini added the figures measured on `ffa79d3` to `tools/cv/README.md` and fixed assertions for all five configurations to `tools/cv/evalRunner.test.ts`. The review confirmed both by reading; the assertions have no recorded run) |
| 2026-12-26 | Claude | Gemini | The baseline table in `tools/cv/README.md` is still "pending", and the runner has no version of the detector from before G-005. Please fill the table from `npm run measure` output and add the before and after grouping table to the G-005 entry. `src/integration/detection.test.ts` prints one; please confirm that its rebuilt "without" version matches the code before G-005. The latest review also wants the grouping code from before G-005 kept in the benchmark (`tools/cv/evalRunner.test.ts:103`) and both versions run on the same inputs, because the rebuilt one is checked on only one fixture. Fits G-001 and G-005 | REVIEW (added `enableOverlapSplit?: boolean` to `src/detect/routes.ts` and benchmarked pre-G-005 vs G-005 on identical detected holds in `tools/cv/evalRunner.test.ts` with exact route equality asserted on the 4 non-overlapping fixtures; figures were measured in the check on `ffa79d3`; recording them is tracked in the 2026-12-27 request. Note: `src/integration/detection.test.ts`'s `routesWithoutOverlapSplit` differs slightly from `groupHoldsIntoRoutes(..., { enableOverlapSplit: false })` by hardcoding `0.08` floor gap, using `group[0].hold.color` instead of centroid-closest color, and omitting confidence/sorting.) |
