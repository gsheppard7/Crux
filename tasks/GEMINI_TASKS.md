# Gemini tasks

Status lives in [TASKS.md](../TASKS.md). All tasks: agent Gemini; `npm run check` must pass for anything under `src/`. Line numbers refer to commit `d3f8aa1`.

**How detection works today:** the user picks a color. `segmentHolds` downsizes the photo to 640 px, estimates the wall color, keeps pixels matching the chosen color, and groups them. `classifyComponent` guesses type from size, elongation, and highlight position. `classifyHolds` takes the topmost hold as finish and the lowest one or two as start. All tests use synthetic ellipses, so real accuracy is unknown.

## G-001: Evaluation harness and baseline
- **Priority / complexity:** P0 / M. **Depends on:** C-001 merged, PHOTOS from the user.
- **Objective:** measure detection before changing it.
- **Files:** new `tools/cv/`, new `datasets/gym/` (labels; confirm with the user before committing photos), new `src/detect/metrics.ts`.
- **Steps:**
  1. Define a label file per photo: hold outlines, type, facing if known, route ID, start/finish, wall angle, one known measurement, gym, lighting.
  2. Write one command that runs any `HoldDetector` over the set and prints a table per photo and overall.
  3. Split by gym, never by photo: tuning gyms and held-out gyms.
  4. Record the current detector's baseline, giving it the correct color.
- **Acceptance:** one command reports precision, recall, and F1 at IoU 0.5, mean mask IoU, type accuracy, route-membership F1, and time per photo. Two runs give identical numbers.
- **Tests:** metrics on small hand-made cases, including no detections and duplicates.
- **Progress (branch `gemini/eval-harness`):** Evaluation harness, Zod label/manifest schemas, gym-split leak checker, deterministic table formatter (`src/detect/metrics.ts`), `classical-v0` `HoldDetector` adapter (`src/detect/legacyDetector.ts`), unit tests (`src/detect/metrics.test.ts`), dataset spec (`datasets/gym/`), and manifest validator CLI (`tools/cv/eval.mjs`) are complete.
- **Result (real-photo baseline on `classical-v0`):** Ran on 19 real, empty-wall (zero people verified via contact sheet), manually polygon-annotated photos from Tomáš Sláma's `CC BY-SA 4.0` dataset (stored strictly local/gitignored in `datasets/gym/local/`; split by gym: `Boulderhaus` 17 photos = `tune`, `Smichoff` 2 photos = `holdout`, 1,688 labeled holds, 8 route-annotated images). Limitations: 2 gyms (not 3+), no ground-truth wall angle/scale/fine-grained hold types.
  - All-holds (`color hint + includeOtherColors`): overall **P 19.7%, R 8.6%, F1 12.0%**, mean IoU **0.725**, **76.2 ms/photo** (`tune`: P 15.2%, R 6.7%, F1 9.3%; `holdout`: P 74.5%, R 32.0%, F1 44.8%, IoU 0.761, 55.5 ms). Note: fixed `bh-phone` VIA half-resolution annotation scale (`1125×2000` vs `2250×4000`).
  - Route membership (8 `Boulderhaus` photos, ground-truth route color): **P 7.4%, R 7.0%, F1 7.2%, RouteF1 3.3%**, **82.2 ms/photo**.
  - **Repair 5 (`tools/cv/evalRunner.test.ts`):** Added `filterPhotoToTargetColor` so `classical-v0 (route color, filtered)` scores only holds and routes matching `photo.targetColor` (with regression test on `syn-ambig-similar-hues` and count assertions across the 5 synthetic fixtures: 30 target holds, 6 routes, 6 start-labeled routes, 6 finish-labeled routes). Added `classical-v1 (pre-G-005)` (`enableOverlapSplit: false`) on identical detected holds alongside `classical-v1 (G-005)` and a markdown comparison table printout. Measured in Citadel's `npm run check` (exit 0, 2026-12-27) on commit `ffa79d3`: `classical-v0 (route color, filtered)` TP/FP/FN `30/0/0`, P `100.0%`, R `100.0%`, F1 `100.0%`, RouteF1 `88.9%`, start `1/6`, finish `5/6`.
  - **Repair 10 (`src/detect/detector.ts`, `tools/cv/evalRunner.test.ts`, `tools/cv/README.md`):** Added `createClassicalDetector` with opt-in `legacyBgInterpTypo` (`gB[i11]` on `w01`) and `enableOverlapSplit` so the harness preserves and runs the exact pre-change detector (`classical-v1 (pre-bg-fix, pre-G-005, color: null)`) alongside post-bg-fix `classical-v1 (pre-G-005, color: null)` and current `classical-v1 (G-005, color: null)`, printing both a bg-fix isolation table and the G-005 grouping comparison table.
  - **Repair 11 (`tools/cv/README.md`, `tools/cv/evalRunner.test.ts`, `tasks/GEMINI_TASKS.md`):** Recorded all five synthetic overall baselines from Citadel's `npm run check` (exit 0, 2026-12-27) on commit `ffa79d3` in `tools/cv/README.md` (`v0 all holds`: `39/0/13`, P `100.0%`, R `75.0%`, F1 `85.7%`, RouteF1 `36.4%`, start `1/11`, finish `3/11`; `v0 route color filtered`: `30/0/0`, P `100.0%`, R `100.0%`, F1 `100.0%`, RouteF1 `88.9%`, start `1/6`, finish `5/6`; `v1 pre-bg-fix pre-G-005`: `52/4/0`, P `92.9%`, R `100.0%`, F1 `96.3%`, RouteF1 `93.9%`, start `1/11`, finish `10/11`; `v1 pre-G-005`: `52/4/0`, P `92.9%`, R `100.0%`, F1 `96.3%`, RouteF1 `93.9%`, start `1/11`, finish `10/11`; `v1 G-005`: `52/4/0`, P `92.9%`, R `100.0%`, F1 `96.3%`, RouteF1 `100.0%`, start `1/11`, finish `11/11`) and added fixed assertions for exact TP/FP/FN, exact start/finish counts, and `routeF1` to 3 decimals (no timings asserted) in `tools/cv/evalRunner.test.ts`. These are **synthetic, not real-photo** results; starts remain weak (`1/11` unfiltered, `1/6` color-filtered). Real-photo evaluation remains **NOT RUN** (`datasets/gym/local/manifest.json` absent). No `npm run check` run is recorded after `ffa79d3`.

## G-002: Dataset, model, and license research
- **Priority / complexity:** P0 / S. **Depends on:** nothing. **Start here.**
- **Objective:** choose what G-004 will build on.
- **Files:** new `docs/CV_RESEARCH.md`.
- **Steps:** survey climbing-hold datasets and segmentation models that can run in a browser. For each: license for code, weights, and data; size; reported accuracy; browser runtime support, including iPhone Safari. Link every claim to its source.
- **Acceptance:** a ranked shortlist, a clear commercial-use status for each entry, one recommendation with a fallback, and an estimate of how many labeled photos are needed.
- **Tests:** none (document).
- **Result:** Documented commercial-use audit and ranked shortlist in `docs/CV_RESEARCH.md` (branch `gemini/cv-research`). Recommends `RTMDet-Ins-tiny` (Apache 2.0, ~6–8 MB INT8 / ~10–11 MB FP16 ONNX) via `onnxruntime-web` (MIT, WASM SIMD baseline on iPhone Safari) with `RF-DETR-Seg-Nano` (Apache 2.0) as accuracy fallback and G-003 as runtime fallback; flags Ultralytics YOLOv8/11/26, FastSAM, YOLOv9/v10, YOLO-NAS pretrained weights, and GPL-3.0 repo code as AVOID. Estimates ~1,000–2,000 cleared images (including 200–400 Crux-domain photos) for G-004 and ~300–500 crops/class for G-006. G-004 remains BLOCKED on G-001.

## G-003: Better classical detector, route proposals
- **Priority / complexity:** P1 / M. **Depends on:** G-001.
- **Objective:** find holds of every color without asking the user first.
- **Files:** `src/detect/segment.ts:483` (`segmentHolds`), `src/detect/color.ts`, new `src/detect/detector.ts`.
- **Steps:** detect everything that is not wall. Group holds by color into `RouteProposal`s. Compensate for lighting. Return a `DetectionResult` directly and remove the import from `src/planner/grip.ts` in `src/detect/classify.ts:3`.
- **Acceptance:** F1 beats the G-001 baseline on held-out gyms, with no color input. Under 1 s on a 2400 px photo on the development Mac.
- **Result:** Implemented `classicalDetector` (`id: 'classical-v1'`) in `src/detect/detector.ts` with coarse cell-median Lab background subtraction, lower-quantile adaptive thresholding, morphological cleanup, and `groupHoldsIntoRoutes`. Removed `src/planner/grip.ts` import from `src/detect/classify.ts`. Measured on 19 real photos (zero color input vs G-001 `classical-v0` with color hint): overall F1 **12.0% → 42.8%** (P 19.7% → 50.1%, R 8.6% → 37.4%, IoU 0.725 → 0.746), `tune` (`Boulderhaus`, 17 photos) **9.3% → 41.7%**, `holdout` (`Smichoff`, 2 photos) **44.8% → 58.0%** (IoU 0.761 → 0.801), RouteF1 (8 photos) **3.3% → 30.6%**, mean **45.0 ms/photo** (`MAX_DIM=640`, < 1 s on 2400 px synthetic wall). Note: `MAX_DIM=960` regressed both `tune` (41.1%) and `holdout` (43.9%), so `640` was kept. **Repair 5:** Fixed bilinear interpolation typo in `buildLocalBackgroundLab` (`src/detect/detector.ts:122`: `gB[i11]` -> `gB[i01]`), exported `buildLocalBackgroundLab`, and added an exact 2×2 grid unit regression test in `src/detect/detector.test.ts`. Measured in Citadel's `npm run check` (exit 0, 2026-12-27) on commit `ffa79d3`: on the 5 synthetic fixtures, `pre-bg-fix, pre-G-005` and `pre-G-005` produced identical overall scores (`52/4/0`, P `92.9%`, R `100.0%`, F1 `96.3%`, RouteF1 `93.9%`, start `1/11`, finish `10/11`). Real-photo impact remains unmeasured because `datasets/gym/local/manifest.json` is absent. No `npm run check` run is recorded after `ffa79d3`. **Repair 10:** Added `createClassicalDetector({ legacyBgInterpTypo, enableOverlapSplit, detectorId })` and optional `legacyBgInterpTypo = false` on `buildLocalBackgroundLab` (with regression assertion verifying the legacy flag reproduces `42.5` at `(0, 3)` and `63.125` at `(1, 2)`) so `tools/cv/evalRunner.test.ts` retains a reproducible pre-bg-fix detector baseline.
- **Tests:** multi-color synthetic wall; harness results recorded.

## G-004: In-browser segmentation model
- **Priority / complexity:** P1 / L. **Depends on:** G-001, G-002. **Ask the user before any paid or long training run.**
- **Objective:** a learned detector behind the same contract.
- **Files:** `src/detect/model/`, `tools/cv/train/`. Request the runtime dependency through `TASKS.md`.
- **Steps:** export the chosen model for the browser. Run it off the main thread. Fall back to G-003 if it cannot load.
- **Acceptance:** beats G-003 on held-out gyms. Target: recall at least 0.90, precision at least 0.85. Download size and time per photo reported on a real iPhone.
- **Tests:** contract conformance; fallback path; pre- and post-processing.

## G-005: Route grouping and start/finish
- **Priority / complexity:** P1 / M. **Depends on:** G-003.
- **Objective:** decide which holds belong to one problem.
- **Files:** `src/detect/routes.ts`, `src/detect/classify.ts:161` (`classifyHolds`).
- **Steps:** separate similar colors, handle two problems of one color, and use start/finish tags where visible.
- **Acceptance:** route-membership F1 and start/finish accuracy reported by lighting and color.
- **Result:** Implemented `groupHoldsIntoRoutes` and `routeColorDistance` in `src/detect/routes.ts` (Lab clustering down-weighting lightness on chromatic holds, separating achromatic holds, splitting well-separated same-color clusters horizontally, start/finish assignment inside `holdIds`). Measured RouteF1 **3.3% → 30.6%** on 8 route-annotated `Boulderhaus` photos with zero color input. Added deterministic 2-line decomposition (`splitOverlappingSameColor`) for overlapping/crossing same-color routes without a horizontal gap, with a `0.8×` confidence penalty on ambiguous splits and deterministic proposal tie-breaking. **Repair 5:** Added `enableOverlapSplit?: boolean` (default `true`) to `RouteGroupingOptions` so `tools/cv/evalRunner.test.ts` benchmarks pre-G-005 grouping (`enableOverlapSplit: false`) verbatim against G-005 (`enableOverlapSplit: true`) on identical detected holds (with exact route-equality check on the 4 non-overlapping synthetic fixtures and split check on `syn-overlap-same-color`). Measured in Citadel's `npm run check` (exit 0, 2026-12-27) on commit `ffa79d3` (synthetic fixtures only, not real-photo results): `pre-G-005` -> `G-005` keeps holds identical (`52/4/0`, P `92.9%`, R `100.0%`, F1 `96.3%`), changes only `syn-overlap-same-color` (RouteF1 `0.667` -> `1.000`, finish `1/2` -> `2/2`), improves overall RouteF1 `93.9%` -> `100.0%` and finishes `10/11` -> `11/11`, and leaves starts weak at `1/11`. Real-photo dataset (`datasets/gym/local/manifest.json`) is not present in this worktree, so real-world accuracy impact is unmeasured. No `npm run check` run is recorded after `ffa79d3`. Unresolved: single-start routes still get up to 2 predicted start holds from `assignStartFinish`, 3+ overlapping same-color routes, shared-start/Y-shaped splits, curved overlapping routes, severe lighting chroma drift, and start/finish tag detection.
- **Tests:** two same-color routes; similar hues; missing tags.

## G-006: Hold type and facing classifier
- **Priority / complexity:** P2 / L. **Depends on:** G-004.
- **Objective:** replace the shape rules.
- **Files:** `src/detect/classify.ts:50` (`classifyComponent`).
- **Problem:** confidence is a fixed value between 0.32 and 0.45, and `pocket` is never produced.
- **Steps:** predict probabilities over types, plus facing. Calibrate them. Return `unknown` when unsure.
- **Acceptance:** confusion matrix and calibration error on held-out gyms. Beats the shape rules.
- **Tests:** probabilities are valid; every hold type can be produced.

## G-007: Perspective and scale
- **Priority / complexity:** P2 / M. **Depends on:** G-001.
- **Objective:** reduce reach errors from angled photos.
- **Files:** `src/detect/wall.ts`, `src/detect/segment.ts:197` (`detectFloorV`).
- **Steps:** estimate a homography from panel seams or bolt-hole grids where visible. Estimate scale from known spacing. Return `null` when evidence is weak.
- **Acceptance:** error against measured walls reported. Never overrides a user calibration.
- **Result:** Implemented 4-pt DLT homography, reprojection verification, and `estimateWallFromGrid` in `src/detect/wall.ts` returning `{ homography: null, metersPerPixel: null }` when correspondences are insufficient or noisy. Synthetic warped 5×5 grid recovers interior point accurately and reports scale; real-wall error evaluation awaits measured wall photos with known spacing/angle.
- **Tests:** synthetic grids with known warps; photos with no grid return `null`.
