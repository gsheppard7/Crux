# CV evaluation tools (`tools/cv/`)

Evaluation harness for **G-001**. Pure metrics, schemas, and contract checks live in [src/detect/metrics.ts](../../src/detect/metrics.ts), [src/detect/legacyDetector.ts](../../src/detect/legacyDetector.ts), and deterministic synthetic fixtures in [src/detect/fixtures/synthetic.ts](../../src/detect/fixtures/synthetic.ts).

## Commands

Validate a dataset manifest (schema, file presence, and **split-by-gym** leak check):

```bash
node tools/cv/eval.mjs datasets/gym/manifest.json
```

Run the metrics unit tests (including endpoint denominator regression tests):

```bash
npx vitest run src/detect/metrics.test.ts src/detect/detect.test.ts src/detect/detector.test.ts src/detect/wall.test.ts
```

Reproduce the **synthetic** before-change baseline table (`classical-v0` all-holds, `classical-v0` route-color, and `classical-v1` no-color) without private photos:

```bash
npx vitest run tools/cv/evalRunner.test.ts
```

When local real photos are available at `datasets/gym/local/manifest.json` (or via `CRUX_EVAL_MANIFEST=/path/to/manifest.json`), the same command also runs the real-photo evaluation. When `datasets/gym/local/manifest.json` is absent, the runner explicitly logs:

```text
=== REAL-PHOTO EVALUATION: NOT RUN (manifest not found at datasets/gym/local/manifest.json) ===
```

## Endpoint accuracy definitions

In [src/detect/metrics.ts](../../src/detect/metrics.ts):

- `startEvaluated` counts only ground-truth routes with at least one `isStart: true` label.
- `finishEvaluated` counts only ground-truth routes with at least one `isFinish: true` label.
- `startAccuracy` is `startCorrect / startEvaluated`, or `null` when `startEvaluated === 0`.
- `finishAccuracy` is `finishCorrect / finishEvaluated`, or `null` when `finishEvaluated === 0`.
- The formatted report table prints both metrics with their exact denominators as `Start (c/n)` and `Finish (c/n)` (showing `- (0/0)` when unlabeled).

## Deterministic synthetic fixtures (`src/detect/fixtures/synthetic.ts`)

All 5 fixtures are generated purely mathematically with zero randomness and zero private photos (52 labeled holds, 11 labeled routes, zero gym-split leakage):

| Fixture ID | Gym | Split | Holds | Routes | Scenario |
|---|---|---|---:|---:|---|
| `syn-ambig-similar-hues` | `Syn Hue Lab` | `tune` | 14 | 3 | Interleaved warm hues: red (`#dc2626`), orange (`#f97316`), pink (`#ec4899`) |
| `syn-ambig-shaded-lit` | `Syn Light Lab` | `tune` | 9 | 2 | Directional lighting gradient (1.08 top-left to 0.40 bottom-right) shading holds of blue and yellow routes |
| `syn-perspective-warp` | `Syn Persp Lab` | `holdout` | 9 | 2 | 4-point perspective-warped wall with panel seams, bolt dots, and foreshortened polygon hold outlines |
| `syn-overlap-diff-color` | `Syn Overlap` | `holdout` | 10 | 2 | Crossing teal (`#0d9488`) and purple (`#9333ea`) routes sharing the center band |
| `syn-overlap-same-color` | `Syn Overlap` | `holdout` | 10 | 2 | Two crossing pink (`#ec4899`) routes with overlapping `u`-ranges (max adjacent `u`-gap <= 0.12, below `horizontalSplitGap = 0.28`) |

## Baseline status (before and after G-005)

> **Not rerun after Repair 10:** `npm run measure:harness` is denied by a user-configured deny rule in this agent environment. Repair 10 added `createClassicalDetector` (`src/detect/detector.ts`) with `legacyBgInterpTypo` so `tools/cv/evalRunner.test.ts` preserves the exact pre-Repair-5 detector (`gB[i11]` + `enableOverlapSplit: false`) alongside the post-bg-fix `pre-G-005` baseline and current `G-005` detector. The orchestrator must run `npm run measure:harness` (or copy the harness section from `npm run check`) to fill in the table below and pin fixed expected snapshots in `tools/cv/evalRunner.test.ts`.

### Synthetic baseline (`npm run measure:harness`)

`classical-v0 (route color, filtered)` filters ground-truth holds to `photo.targetColor` (`filterPhotoToTargetColor`) across 5 fixtures (30 labeled target-color holds, 6 routes, 6 start-labeled routes, 6 finish-labeled routes). `classical-v1 (pre-bg-fix, pre-G-005, color: null)` runs `createClassicalDetector({ legacyBgInterpTypo: true, enableOverlapSplit: false })` to preserve the original detector before both the `gB[i11]` -> `gB[i01]` fix and G-005. `classical-v1 (pre-G-005, color: null)` runs `groupHoldsIntoRoutes(..., { enableOverlapSplit: false })` on the exact same detected holds as `classical-v1 (G-005, color: null)` to isolate the G-005 overlap split.

| Dataset | Detector | Hold P | Hold R | Hold F1 | RouteF1 | Start (c/n) | Finish (c/n) |
|---|---|---:|---:|---:|---:|---:|---:|
| Synthetic (5 fixtures, 52 holds, 11 routes) | `classical-v0 (all holds)` | pending rerun | pending rerun | pending rerun | pending rerun | pending rerun | pending rerun |
| Synthetic (5 fixtures, 30 target holds, 6 routes) | `classical-v0 (route color, filtered)` | pending rerun | pending rerun | pending rerun | pending rerun | pending rerun | pending rerun |
| Synthetic (5 fixtures, 52 holds, 11 routes) | `classical-v1 (pre-bg-fix, pre-G-005, color: null)` | pending rerun | pending rerun | pending rerun | pending rerun | pending rerun | pending rerun |
| Synthetic (5 fixtures, 52 holds, 11 routes) | `classical-v1 (pre-G-005, color: null)` | pending rerun | pending rerun | pending rerun | pending rerun | pending rerun | pending rerun |
| Synthetic (5 fixtures, 52 holds, 11 routes) | `classical-v1 (G-005, color: null)` | pending rerun | pending rerun | pending rerun | pending rerun | pending rerun | pending rerun |

### Prior QA-reported synthetic grouping note (pre-Repair 5, not rerun here)

Prior QA output reported `syn-overlap-same-color` improving from Route F1 `0.667` to `1.000` and finishes from `1/2` to `2/2` with no regressions on the other fixtures, while unfiltered starts remained `0/2` on four fixtures. Those numbers must be replaced by the orchestrator's fresh `npm run measure` output after the `detector.ts:122` and `evalRunner.test.ts` repairs.

### Real-photo evaluation

- **Status:** **NOT RUN** — `datasets/gym/local/manifest.json` was not found in this worktree (real photos are gitignored and must not be downloaded).
- **Still needed for real-world accuracy claims:** local consented/cleared multi-gym photos (3+ gyms) with start/finish tags, wall angles, known scale measurements, and fine-grained hold types.
