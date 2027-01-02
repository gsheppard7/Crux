# Claude tasks

Status lives in [TASKS.md](../TASKS.md). Line numbers refer to commit `d3f8aa1`; search for the named function if they have moved. All tasks: agent Claude; `npm run check` must pass.

## C-001: Green build, CI, detection contract
- **Priority / complexity:** P0 / S. **Depends on:** nothing.
- **Objective:** make the committed code pass its own checks, and create the boundary that lets Gemini replace the detector.
- **Files:** `src/detect/segment.ts:402` (one-line exception to ownership), `src/components/EditorCanvas.tsx:152`, `src/components/DetectPanel.tsx`, new `src/contracts/detection.ts`, new `src/integration/`, new `.github/workflows/ci.yml`.
- **Steps:**
  1. Remove the unused `idx`. Clear the outline draft without `setState` inside an effect.
  2. Add contract types and Zod schemas as in [API_CONTRACTS.md](../docs/API_CONTRACTS.md).
  3. Wrap `detectHoldsFromImageData` as a `HoldDetector`; add the adapter from `DetectionResult` to `Hold[]`; call both from `DetectPanel`.
  4. Add CI: `npm ci`, `npm run check`.
- **Acceptance:** `npm run check` passes. Through the contract, holds, roles, and floor line match the old path.
- **Tests:** schema accepts a valid result and rejects bad references; adapter equivalence on the synthetic wall.
- **Result (2026-12-24):** typecheck, lint, tests, and build all pass. The contract path matches the direct path for a named color, an eyedropper color, other colors included, and no matches. CI has not run yet because nothing has been pushed.

## C-002: Search stopping and ranking
- **Priority / complexity:** P0 / M. **Depends on:** C-001.
- **Objective:** return the best beta the search can find, not the first short one.
- **Files:** `src/planner/search.ts:864-919` (`search`), `src/planner/planner.test.ts`.
- **Problem:** line 880 stops two levels after the first goal. V1 sample, default climber: effort 1.16 at cost 20.7. With eight more levels: 0.42 at cost 14.2.
- **Steps:** replace the depth rule with a cost rule. Keep expanding while a frontier node costs less than the best goal, within `maxDepth` and the time limit.
- **Acceptance:** V1 effort < 0.6 for the default climber. Effort never rises on the V1 sample as finger strength goes 0.1, 0.5, 1.0. Timings reported before and after.
- **Tests:** both rules above as unit tests; existing planner tests still pass.
- **Result (2026-12-24):** done, with quality tests in `src/planner/quality.test.ts`. Development Mac, one run each, nothing else running:

  | Case | Effort before | Effort after | Time before | Time after |
  |---|---|---|---|---|
  | V1, default climber, all strategies | 1.16 | 0.42 | 1745 ms | 1755 ms |
  | V1, finger strength 0.7 | 0.97 | 0.35 | 756 ms | 832 ms |
  | V1, finger strength 1.0 | 0.77 | 0.28 | 746 ms | 813 ms |
  | V4, default climber, all strategies | 1.13 | 1.13 | 1702 ms | 1724 ms |
  | 30 holds, synthetic | 0.58 | 0.58 | 8.0 s (limit) | 8.0 s (limit) |

  No benchmark route got a costlier best beta. V4 is unchanged; see C-004.

## C-003: Data safety and stale-plan fixes
- **Priority / complexity:** P0 / M. **Depends on:** C-001.
- **Objective:** stop losing user work and stop showing outdated beta as current.
- **Files:** `src/App.tsx:120` (`persistSession`), `src/App.tsx:173` (`applyDetected`), `src/model/route.ts`, `src/model/history.ts`, `src/state/useRouteEditor.ts`, `src/components/BetaPanel.tsx:16` (`computeRouteStamp`), `src/planner/explain.ts` (`describeMove`).
- **Steps:**
  1. Move the detection merge into `model/route.ts`. Drop start/finish IDs whose holds were removed.
  2. Build the stamp from every planner input: holds, wall, foot rule, start/finish, full profile.
  3. Save plan results without creating an undo step.
  4. Resolve `holdId@patch` references with `holdIdOf` in titles.
- **Acceptance:** re-detecting with zero matches leaves a route that reloads. Any planner-relevant edit marks the plan stale. Undo after planning undoes the last edit. Volume-side moves name the hold.
- **Tests:** one regression test per defect.
- **Result (2026-12-24):** all four defects fixed, each with a regression test. Undo and redo now keep the saved plan and mark it stale if the route no longer matches. Plans saved before this change show the re-run notice once, because the stamp format changed. The avatar is hidden while a plan is stale, because it was being drawn off its holds.

## C-004: More reach or flexibility must not break a climb
- **Priority / complexity:** P0 / M. **Depends on:** C-002.
- **Objective:** a more capable climber never loses a solvable route.
- **Files:** `src/planner/body.ts` (`solvePose`, `poseCost`, `evaluateStatics`), `src/planner/search.ts` (`tryMove`, `tryDeadpoint`, `stanceList`).
- **Problem:** the V4 sample fails with +15 cm wingspan, flexibility 1, or core 0. The +15 cm search dies at hold b7 with "deadpoint too hard to catch" after about 520 expansions; a wider beam does not help. Cause not yet traced. The C-002 benchmark found more V4 cases, unchanged by that fix: it fails for a 1.55 m climber and at finger strength 0.1 and 0.3, and effort rises from 1.14 to 1.18 as finger strength goes from 0.7 to 1.0.
- **Steps:** log every rejected move from the last frontier. Fix the gate or pose optimum responsible. Prefer continuous costs to hard cutoffs. Do not raise limits just to pass.
- **Acceptance:** both samples solve with +15 cm wingspan and with flexibility 1. Core 0 may fail, but must name a believable reason.
- **Tests:** a monotonicity table over wingspan, flexibility, finger strength, core, and power on both samples.
- **Result (2026-12-24):** done, with no limit raised. Two causes:
  1. Each move was judged in the pose chosen for hanging, not for letting go. `shiftPose` now finds the best legal pose for the release, and the body settles back afterwards.
  2. A high smear was only offered when a foot could no longer stay on, so climbers with more reach or flexibility never got it. It is now also offered when the foot is over a leg's length below the hips and no hold would raise it.

  | V4 sample | Before | After |
  |---|---|---|
  | Default climber: cost, effort, moves | 59.7, 1.13, 14 | 54.4, 1.18, 13 |
  | Wingspan +8, +15, +25 cm | all fail | all solve |
  | Flexibility 0, 0.8, 1 | all fail | all solve |
  | Core 0.1 | fails | solves |

  V1 plans are unchanged at every level tested. V4 planning takes about 1.4 times as long; V1 is unchanged. Failure messages now name a strength limit when a hold is reachable but cannot be held. Tests are in `src/planner/ability.test.ts`.
- **Still open:** V4 fails for a 1.55 m climber, and at finger strength or power 0.3 or below. Those may be fair; they need real climbs to judge. More ability can still give a costlier or higher-effort V4 beta (for example +15 cm costs 58.6), because the search is not exhaustive and minimizes total cost, not peak effort.

## C-005: Continuous limb motion, one body geometry
- **Priority / complexity:** P1 / M. **Depends on:** C-002.
- **Objective:** the avatar moves like a body and matches the plan.
- **Files:** `src/avatar/skeleton.ts:219` (`lerpContacts`), `:231` (`skeletonAt`), `:132` (`skeletonFromPose`), `src/planner/body.ts:39` (`shoulderGap`, `hipGap`).
- **Problem:** the moving hand jumps 1.27 m in one 1/20-move sample. 78 of 141 sampled frames of the V1 beta show an overstretched limb. The likely cause is that the planner uses a 0.15 m shoulder gap and the renderer draws shoulders at z = 0.30 m.
- **Steps:** interpolate the moving limb's target point between contacts, with a lift arc. Handle two-foot swaps in sequence. Blend stance yaw. Share one set of body offsets.
- **Acceptance:** no joint moves more than 10 cm per 1/60 of a move. Overstretched frames < 2% on both samples. Planted limbs stay on their holds.
- **Tests:** sample every beta at 60 frames per move and assert the limits.
- **Progress (2026-12-26):** code and tests are written in `src/avatar/skeleton.ts` and `skeleton.test.ts`, covering every step above. No `npm run check` result or before and after figures are recorded, so the acceptance limits are unconfirmed. The command that prints the figures is in [TESTING.md](../docs/TESTING.md).
- **First check run (2026-12-26):** `npm run check` failed with 2 of 246 tests failing, both in `skeleton.test.ts`. The visible one: V4 "Feet up", step 4, left elbow moved 16.5 cm in one frame against the 10 cm limit. The other failure was cut off in the log. Move timing now samples fast stretches more finely, with a regression test; the limit is unchanged.
- **Later (2026-12-26):** a later `npm run check` was reported to build successfully, but its log did not include the motion figures. Review then found that Last and the slider stopped at the start of the last move. Both now reach the settled final pose, and the motion tests measure that frame. `npm run check` now ends by printing the motion table. Not yet re-run since this change.
- **Measured (2026-12-26), as reported by the QA review of a check run:** all 20 skeleton tests passed. The review quoted ranges, not the full table, for the four betas on both samples:

  | Measure | Before | After | Limit |
  |---|---|---|---|
  | Largest joint move per frame | 102.0–152.9 cm | 4.4–7.0 cm | 10 cm |
  | Overstretched frames | 28.8–56.7% | 0% | 2% |
  | Planted contact error | not quoted | 0 mm | - |

  V4 "Feet up", which had failed at 16.5 cm, measured 7.0 cm. V4 planning took 2415 ms; no planning time from before the change on the same machine is recorded, and the V1 time was not quoted.
- **Measured again (2026-12-26), as reported by the QA review of the third repair (`4ee89ed`):** all 20 skeleton tests and the full check passed. Overstretch was 0% and planted error 0 mm after the change on every beta.

  | Sample | Largest joint move per frame, before | After | Planning time, current code |
  |---|---|---|---|
  | V1, two betas | 102.0 and 113.3 cm | 4.4 and 6.3 cm | 1788 ms |
  | V4, two betas | 134.1 and 152.9 cm | 4.9 and 7.0 cm | 2496 ms |

- **Fourth repair (`23c8e4a`):** a flag chosen by the load estimate is now drawn during playback, not only in the settled pose. When a hand and both feet change, the feet now move one after the other.
- **Measured after that (2026-12-26), as reported by QA:** all 24 skeleton tests passed. Across the four betas at 60 frames per move:

  | Measure | Before | After | Limit |
  |---|---|---|---|
  | Largest joint move per frame | 102.0–152.9 cm | 4.4–7.0 cm | 10 cm |
  | Overstretched frames | 28.8–56.7% | 0% | 2% |
  | Planted contact error | 17.1–29.4 mm | 0 mm | - |

  | Sample | Median planning, before | After | Animation preparation added |
  |---|---|---|---|
  | V1 | 1646 ms | 1649 ms | 39 ms |
  | V4 | 2566 ms | 2565 ms | 51 ms |

- **Measured again on the eighth repair, as reported by QA:** all 24 skeleton tests passed. Largest joint move per frame was again 102.0–152.9 cm before and 4.4–7.0 cm after, with overstretch and planted error at zero after. Median planning, before and after: 1658 and 1653 ms on V1, 2354 and 2366 ms on V4. For which worktree this was, see [IOS.md](../docs/IOS.md#status).
- **Measured again on the ninth repair, as reported by QA:** all 24 tests passed, with a largest joint move of 4.4–7.0 cm and no overstretch or planted error. Median planning rose slightly, from 1636 to 1665 ms on V1 and from 2443 to 2479 ms on V4. Animation preparation added 39 and 48 ms.
- **Measured again on the tenth repair, as reported by QA:** all 24 tests passed, with a largest joint move of 102.0–152.9 cm before and 4.4–7.0 cm after, and no overstretch or planted error after. Median planning, before and after: 1651 and 1648 ms on V1, 2346 and 2345 ms on V4. The full check passed on `ffa79d3`.
- **What the timing compares:** `npm run measure:motion` prints median planning time with the old and new drawing check, the one-time cost of preparing the animations, and the time to draw a frame. It also checks that both give the same moves and costs. The search code is the current one in both runs, so this measures the effect of C-005, not of earlier planner changes.
- **Result (2026-12-31), mission parts 4 and 5:** each move now has a hip shift, release, curved reach, contact and settling, lasts 0.8 to 3.5 seconds, and looks the same in the studio and in a post. Playback in the studio now stands still while another tab or the composer is open, and pauses when the app goes to the background; before, it ran on or skipped ahead. Tests are in `src/components/BetaPanel.test.tsx` and `src/App.studio.test.tsx`. The tables above measure the earlier motion.
- **Measured on `7841193` (2026-12-31), as reported by the review:** the full check passed. The motion run passed 148 tests and solved 20 of 20 fixtures.

  | V4 alternatives | Before C-005, earlier runs, both samples | On `7841193` | Limit |
  |---|---|---|---|
  | Largest joint move per frame | 102.0–152.9 cm | 6.6–6.8 cm | 10 cm |
  | Overstretched frames | 28.8–56.7% | 0% | 2% |
  | Planted contact error | 17.1–29.4 mm | 0 mm | 5 mm |

  A posted replay stays within 0.4% of the photo's longer side of the studio figure, and has the same move times. The table for all 20 fixtures was not quoted.
- **Measured on `77add65` (Repair 3, 2026-12-31), as supplied by the project owner:** the full check passed, with 149 motion tests, including the stricter fixture test. "Before" draws the same betas with the motion from before C-005.

  | Largest joint move per frame | Before | After | Limit |
  |---|---|---|---|
  | V1 betas | 102.0–113.3 cm | 4.8–6.4 cm | 10 cm |
  | V4 betas | 145.2–164.9 cm | 6.6–6.8 cm | 10 cm |

  After the change, no frame was overstretched and planted contact error was 0 mm. Replays took 46,188 and 51,714 bytes for the V1 betas, and 64,005, 60,926 and 54,720 for the V4 betas. Stretched to 49 steps, they took 176,578 (V1) and 218,642 (V4), against a limit of 400,000. The rows for each of the 20 fixtures were not supplied.
- **Repair 3 (check passed on `77add65`):** the fixture test now counts every overstretched frame, and measures every planted limb except one that the plan itself puts past its reach. If a deadpoint is caught past the reach, the other limbs are now kept on their holds. In the studio, stepping and choosing a move show its settled end, and reduced motion never shows a pose in between.
- **To finish:** watch both samples play, and compare with real climbers ([list](../docs/MOVEMENT_EVIDENCE.md#needs-real-climbers)). If a limit fails in a later run, report the value and do not loosen it.

## C-006: Planner in a Web Worker
- **Priority / complexity:** P1 / M. **Depends on:** C-002.
- **Reassignment:** reassigned to Mr. Meeseeks (Gemini) for this mission only. Ownership of all other tasks is unchanged.
- **Objective:** the page stays responsive while planning.
- **Files:** new `src/planner/planner.worker.ts`, new `src/planner/planClient.ts`, `src/components/BetaPanel.tsx:50` (`run`).
- **Steps:** send route (without the photo) and profile to a module worker. Support cancel and "newest request wins". Fall back to a direct call where workers are unavailable. Then profile `solvePose`.
- **Acceptance:** no main-thread task over 100 ms while planning. The 60-hold synthetic route finishes in under 4 s on the development Mac (it hit the 8 s limit in the audit).
- **Tests:** client protocol with a fake worker; same result as a direct call.
- **Result (2026-12-31):** written, **not run** (shell commands are blocked in this environment). Added `src/planner/planner.worker.ts` (handler guarded by `typeof document === 'undefined'`), `src/planner/planClient.ts` (lazy module worker matching `detectClient.ts`, strips `route.image.dataUrl` and `route.session`, abort/newest-request-wins, 4 s start / 20 s answer timeouts, fallback to direct `planBeta` on unavailable/silent/failing/crashed workers), and updated `src/components/BetaPanel.tsx` to use `planClient` with `Planning beta…` status, `Cancel beta planning` button (`>=44 px` via `BarButton`), error alert, and stale-result rejection for edited routes, different climbs, changed profiles, and unmounted views. Planner output, scoring, determinism, saved formats, and time limits are unchanged. Tests added in `src/planner/planClient.test.ts` and `src/components/BetaPanel.test.tsx` (including a source check that no app file outside `src/planner/` calls `planBeta` directly). **Not measured / not run:** `npm run check`, `solvePose` profiling (left untouched in `src/planner/body.ts` because it could not be profiled or verified here), no main-thread task > 100 ms, and 60-hold synthetic route < 4 s.

## C-007: Mobile-first shell
- **Priority / complexity:** P1 / L. **Depends on:** C-003.
- **Objective:** photo, confirm holds, beta: comfortable on a phone.
- **Files:** `src/App.tsx`, `src/components/EditorCanvas.tsx`, `src/components/BetaPanel.tsx`, `src/index.css`.
- **Problem:** at 390 px the toolbar takes about 220 px, the tool and zoom bars overlap and hide the finish hold, and playback controls sit below the photo.
- **Steps:** split `App.tsx` into state and shell. Add a bottom sheet with Photo, Holds, and Beta steps, an overflow menu for import/export, two-finger pinch-zoom and pan, and playback over the photo. Keep the desktop layout.
- **Acceptance:** full flow at 390x844 with no overlap or horizontal scroll. Touch targets at least 44 px. Avatar and controls visible together.
- **Tests:** two-pointer gesture tests; screenshots at 390 px and 1440 px.
- **Progress (2026-12-26):** the phone steps, overflow menu, pinch zoom and pan, cancelled edits, larger touch areas, on-screen outline and delete buttons, and safe areas are written, with component tests. Playback controls sit directly under the photo, not over it. An unsigned iPhone host is in `ios/`; see [IOS.md](../docs/IOS.md). QA reported that `npm run check` passed on the fourth repair (`23c8e4a`). No simulator build, screenshot or phone test is recorded.
- **Repair 3 (2026-12-31, check and unsigned simulator build passed on `77add65`: 1068 tests in 52 files; the app was not started):** importing a post never replaces a stored one, and is refused if its author ID would be too long to read back. A saved beta with damaged steps, contacts or texts is left out, and the climb stays. Tests are in `src/social/Crux.test.tsx`, `src/social/posts.test.ts` and `src/model/session.test.ts`.
- **Result (2026-12-31), mission part 5, check and unsigned simulator build passed on `7841193`:** every flow was walked in the code. Fixed, each with a regression test:

  | Defect | Test |
  |---|---|
  | A route file that could not be read, such as one still in iCloud, gave no message | `src/App.test.tsx`, "says so when a route file cannot be read" |
  | A damaged saved beta stopped the app at every launch, and stopped the climb from being posted | `src/App.studio.test.tsx`, "does not stop the app from opening"; `src/social/posts.test.ts`, "posts the climb without its beta" |
  | An imported post could never be deleted | `src/social/Crux.test.tsx`, "lets anyone on this device delete an imported post" |
  | A long hold label could cover the "Check … unsure" button at 390 px | `src/App.studio.test.tsx`, "keeps a long hold label clear" (checks the CSS only) |
  | In the hold list, Enter on a start or finish button also opened the hold, and Space did not open one | `src/App.test.tsx`, "opens a hold from the list with the keyboard" |

  Studio playback had two more, listed under C-005. `src/App.flow.test.tsx` now also corrects a nested hold, posts the second beta, restarts, and steps through the replay. The layout at 390x844 was checked by reading the CSS only.
- **Removed in part 5:** the `initialSection` option of `LibraryModal` and `parseClimbSession`, because nothing in the app used them. `src/model/sessionHelpers.ts` has no caller either and can be deleted.
- **To finish:** take the screenshots, confirm no overlap or horizontal scroll at 390x844, and run the app in a simulator and on an iPhone.
- **Fourteenth repair (no recorded run):** every undo state, draft and saved climb now carries its own climb ID, session, edit time and, if its photo is missing, which photo that is. This replaces a record of one missing photo per climb, which let undo pair a replacement photo with the original holds. A climb left before the library has its latest version is kept in localStorage until it does, and the next launch saves it. A draft reopens with its own climber, and changing the climber counts as an edit without being an undo step. Tests are in `src/App.photo.test.tsx`, `src/App.session.test.tsx`, `src/lib/library.test.ts` and `src/model/serialize.test.ts`. One library test now sets the photo signature on the route, because the function it used is gone; its assertions are kept.
- **Thirteenth repair (no recorded run):** the separate climb that keeps edits to an outdated draft now records which draft revision it was written from. A relaunch skips writing it only if it has the draft's latest revision; before, any climb with that ID was taken as complete, so later edits could be lost. The test is in `src/App.session.test.tsx`.
- **Twelfth repair (no recorded run):** undo and redo that switch climbs now also switch the climber and avatar color, and save the climb being left. Each climb keeps the latest session it was left with. Removing the last hold of a saved climb that never had a photo is now saved; a new, unedited blank climb is still not added to the library. Tests are in `src/App.session.test.tsx` and `src/state/useRouteEditor.test.ts`.
- **Tenth repair (check passed on `ffa79d3`):** edits made to a draft while its comparison with the saved climb is pending or has failed are no longer discarded when the saved climb is newer. They are saved as a separate climb, "… (unsaved edits)", before the newer one opens, including after a relaunch. If that write fails, the draft stays open with the warning. Tests are in `src/App.session.test.tsx`.
- **Ninth repair (check passed, as reported by QA):** a JSON import is always a new climb, so it cannot replace a saved one; a plan that was current stays current. Edits made while the draft is being compared with the saved climb now go to the draft under its old edit time. Dropped photos with no file type are read, as in the file picker. Tests are in `src/App.session.test.tsx`, `src/App.photo.test.tsx` and `src/planner/stamp.test.ts`. One existing test expected the draft to stay unwritten during the comparison; it now expects the edit in the draft, and still checks that the library is not written.
- **Eighth repair (check passed, as reported by QA; see [IOS.md](../docs/IOS.md#status) for which worktree):** Vitest now uses a quarter of the cores (`vite.config.ts`), because the seventh repair's check failed on time limits and on test workers that did not start. No test or limit was changed.
- **Seventh repair (its own check failed; passed as part of the eighth):** if the saved climb cannot be read at launch, the library stays unwritten until a retry works or the user keeps the draft. A photo that finishes loading after the climb has changed is not used. Tests are in `src/App.session.test.tsx` and `src/App.photo.test.tsx`.
- **Fifth repair (web check passed on the sixth, as reported by QA; the Swift tests have no recorded run):** the draft and the saved climb now store when they were last edited, and the newer one opens after a relaunch. Loading a sample makes a new climb, so an edited copy is never replaced. Start and finish choices survive re-detection even when emptied. A new `CruxTests` target covers the file server and blob URLs, and `ios/CruxTests/build-web.test.ts` covers the build script.
- **Fourth repair (check passed, as reported by QA):** opening the climb that is already open keeps its unsaved edits. A failed save keeps its warning and its edits until that climb is saved, with Try again and Open climb buttons. A draft without its photo stores the photo's fingerprint in the same write. Each has a regression test.
- **Found in review, changed in earlier repairs:** deleting the open climb now removes its draft, pending saves and undo history. A library save no longer puts an older photo under holds placed on a newer one. Photos are now compared by a hash of their content, because different photos can share a name, size and encoded length. A save overtaken by a newer one no longer counts as a success or hides the newer one's failure. Smaller defects and their state are in [IOS.md](../docs/IOS.md#defects-found-while-writing-this).

## C-008: Detection review UI
- **Priority / complexity:** P1 / M. **Depends on:** C-007, G-003.
- **Objective:** make correcting detections fast.
- **Files:** `src/components/DetectPanel.tsx`, `src/integration/detectionToHolds.ts`.
- **Steps:** show route proposals as choices. Step through uncertain holds with type, delete, and merge actions.
- **Acceptance:** the next uncertain hold is one tap away. Correcting a typical photo takes under 60 s.
- **Tests:** component tests with a fixture `DetectionResult`.
- **Progress (2026-12-26):** only the route choice is written. The panel uses classical-v1, color is optional, and several proposals are shown with color, hold count and confidence. Component tests and an old-versus-new comparison on synthetic images are written.
- **Route grouping comparison (2026-12-26):** `src/integration/detection.test.ts` now also scores the same detections with and without the G-005 overlap split. It fails unless route F1 rises on the overlapping same-color fixture and no score falls on any fixture. The "without" version is rebuilt from the current code, not taken from an old commit, so it is not a verified copy of the earlier grouping.
- **Measured (2026-12-26), as reported by the QA review of the third repair (`4ee89ed`):** 13 tests passed, with no regression reported. Synthetic images only; these figures say nothing about real photos.

  | Overlapping same-color fixture | Without the split | With it |
  |---|---|---|
  | Route F1 | 0.667 | 1.000 |
  | Finishes correct | 1 of 2 | 2 of 2 |

  Start detection is still poor: 0 of 2 on four of the five fixtures. The review did not quote the other rows.
- **Measured again (2026-12-26), as reported by QA on the fourth repair (`23c8e4a`):** all 14 tests passed. On the overlapping same-color fixture, route F1 was again 0.667 without the split and 1.000 with it, and finishes 1 of 2 and 2 of 2. No declines were reported in any of the three request modes. With any color, starts stay at 0 of 2 on four fixtures and 0.333 on similar hues.
- **Measured again on the eighth repair, as reported by QA:** all 14 tests passed across the five synthetic fixtures and three request modes, with no regressions. Route F1 on the overlapping same-color fixture was again 0.667 without the split and 1.000 with it, and finishes 1 of 2 and 2 of 2. Starts stay at 0 of 2 on four fixtures.
- **Measured again on the tenth repair, as reported by QA:** all 14 tests passed, with no regressions in the three request modes. The figures above for the overlapping same-color fixture did not change. The G-001 harness, run in the check on `ffa79d3`, puts overall starts at 1 of 11 without a color. Its overall scores are in [REVIEW_CHECKLIST.md](../docs/REVIEW_CHECKLIST.md#detection-baseline).
- **Fifth repair (check passed on the sixth, as reported by QA):** removing a hold or changing the wall angle, scale or floor now drops a pending detection or route choice. Adding or correcting a hold does not, because merging keeps those. Tests are in `src/App.detection.test.tsx` and `src/state/useRouteEditor.test.ts`.
- **Fourth repair (check passed, as reported by QA):** a detection or route choice made before the climb was replaced by an edited copy, or before an undo or redo, is now dropped even when the ID and photo match. A new test checks that scoring one requested color does not count other colors as misses.
- **Found in review, changed in earlier repairs:** switching to another climb or photo and back no longer revives old route choices or accepts a detection started before the switch. The panel no longer imports from `src/detect/` directly.
- **Repair 3 (2026-12-31, check passed on `77add65`, with 15 detection measurement tests and no regressions):** a press in the details of the open hold, such as Delete, now only closes the chooser while it highlights another hold. The test is in `src/App.studio.test.tsx`.
- **Result (2026-12-31), check passed on `7841193`, with 15 detection measurement tests and no regression reported:** a tap that can mean several overlapping holds now asks which one, and changes nothing until one is chosen. "Check … unsure" steps through uncertain holds with type, merge and delete, one tap apart. The canvas can be used from the keyboard. Tests are in `src/App.studio.test.tsx` and `src/App.flow.test.tsx`. No correction has been timed.
- **To finish:** time the correction of a typical photo on a phone (goal: under 60 s). Copy the full comparison tables here too. C-007 and G-003 are still open.

## C-009: PWA and static deploy
- **Priority / complexity:** P1 / S. **Depends on:** C-007. **Needs from user:** hosting account and domain choice.
- **Files:** `index.html`, `public/`, `vite.config.ts`, `.github/workflows/`.
- **Steps:** manifest, icons, service worker, static hosting, privacy note, and an "estimates only" safety notice.
- **Acceptance:** installable on iOS and Android. Works offline after the first load.
- **Tests:** build smoke test; manual install check on a phone.
- **From G-002:** pick a host that can send `Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Embedder-Policy: require-corp`, so a later in-browser model can use several threads.

## C-010: Every profile input matters; fatigue
- **Priority / complexity:** P2 / M. **Depends on:** C-004.
- **Files:** `src/climber/profile.ts`, `src/planner/grip.ts`, `src/components/ClimberModal.tsx`.
- **Problem:** `weightKg` and `ageYears` are never read by the planner.
- **Steps:** use weight or remove it; remove age unless a defensible use exists. Add cumulative fatigue per hand, with recovery on good holds. Document sources and mark estimates.
- **Acceptance:** each remaining input changes a result in the expected direction.
- **Tests:** extend the C-004 table; a long route gets harder with fatigue.
- **Result (2026-12-31), check passed on `7841193`:** weight and age are no longer asked for or read, and older profiles that have them still load. Each hand tires on hard moves and recovers on easy ones. The planner also prices weak support before a release, narrow holds, off-direction pulls and weak footholds. Constants and their basis are in [MOVEMENT_EVIDENCE.md](../docs/MOVEMENT_EVIDENCE.md); all are estimates. Tests are in `src/planner/movement.test.ts`. Plans made earlier show as outdated.
- **Measured on `77add65` (2026-12-31), as supplied by the project owner:** the full check passed, with 42 planner tests. "Before" is the current code with the movement model off.

  | Measure | Before | After |
  |---|---|---|
  | Fixtures solved | 20 of 20 | 20 of 20 |
  | Reach violations | 0 | 0 |
  | Positions expanded, total | 8520 | 8662 |
  | Planning time, total | 14499 ms | 15838 ms |
  | V1 sample, lowest support at release | -0.48 | 0.27 |
  | V4 sample, lowest support at release | -0.36 | -0.78 (worse) |
  | V4 sample, cost (scales differ, do not compare) | 54.4 | 70.4 |

  Support below 0 is past the model's limit. Why it got worse on V4 is not traced. The rows for the other fixtures, the V1 cost, effort and the sequences were not supplied; `npm run measure:planner` prints them. Planning time on a phone is not measured.

## C-011: Hooks, inside flags, planner stages
- **Priority / complexity:** P2 / L. **Depends on:** C-010.
- **Files:** `src/planner/patches.ts:70` (`derivePatches`), `src/planner/search.ts:341` (`asFoot`), `src/planner/body.ts`.
- **Problem:** no `toe` patch is ever derived, and heel hooks are offered only on volumes.
- **Steps:** split `search.ts` into candidates, evaluation, and ranking with no behavior change. Then add techniques one at a time.
- **Acceptance:** one fixture per technique where it is the sensible choice, and one where it is not.
- **Tests:** those fixtures; sample-route results unchanged by the split.

## C-012: Climber in the 3D view (retired)
- **Retired (2026-12-28):** the user decided that the route and beta view is 2D only, so this will not be built. The status is `REVIEW` because the removal is written but not merged; there is no separate status for a retired task.
- **What changed:** the unused 3D preview is gone from `src/components/WallPreview3D.tsx`. `EditorCanvas`, `AvatarOverlay` and `BetaPanel` were reworked as the only route and beta view.
- **Tests:** `src/components/BetaPanel.test.tsx` checks that no app source uses 3D and that the 2D climber matches the playback time. No `npm run check` result is recorded yet.
- **Left over:** `@react-three/drei` and `@react-three/fiber` are now unused. `three` is still used by `src/model/coords.test.ts`. Removing the first two is a separate dependency change.
- **Original plan:** draw the 3D skeleton inside the wall group, driven by the same playback time.
