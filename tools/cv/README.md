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

Reproduce the **synthetic** baseline tables across all five configurations (`classical-v0` all-holds, `classical-v0` route-color filtered, `classical-v1` pre-bg-fix/pre-G-005, `classical-v1` pre-G-005, and `classical-v1` G-005) without private photos:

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

> **Recorded baseline (`ffa79d3`):** Measured by Citadel running `npm run check` (exit 0, 2026-12-27) on commit `ffa79d3`. No `npm run check` run is recorded after `ffa79d3` (Repair 11 records these figures here and pins fixed assertions in [evalRunner.test.ts](evalRunner.test.ts)). **All figures below are synthetic, not real-photo, results.** Starts remain weak (`1/11` unfiltered; `1/6` color-filtered).

### Synthetic baseline (`npm run measure:harness`, commit `ffa79d3`)

`classical-v0 (route color, filtered)` filters ground-truth holds to `photo.targetColor` (`filterPhotoToTargetColor`) across 5 fixtures (30 labeled target-color holds, 6 routes, 6 start-labeled routes, 6 finish-labeled routes). `classical-v1 (pre-bg-fix, pre-G-005, color: null)` runs `createClassicalDetector({ legacyBgInterpTypo: true, enableOverlapSplit: false })` to preserve the original detector before both the `gB[i11]` -> `gB[i01]` fix and G-005. `classical-v1 (pre-G-005, color: null)` runs `groupHoldsIntoRoutes(..., { enableOverlapSplit: false })` on the exact same detected holds as `classical-v1 (G-005, color: null)` to isolate the G-005 overlap split.

| Dataset | Detector | TP/FP/FN | Hold P | Hold R | Hold F1 | RouteF1 | Start (c/n) | Finish (c/n) |
|---|---|---:|---:|---:|---:|---:|---:|---:|
| Synthetic (5 fixtures, 52 holds, 11 routes) | `classical-v0 (all holds)` | 39/0/13 | 100.0% | 75.0% | 85.7% | 36.4% | 1/11 | 3/11 |
| Synthetic (5 fixtures, 30 target holds, 6 routes) | `classical-v0 (route color, filtered)` | 30/0/0 | 100.0% | 100.0% | 100.0% | 88.9% | 1/6 | 5/6 |
| Synthetic (5 fixtures, 52 holds, 11 routes) | `classical-v1 (pre-bg-fix, pre-G-005, color: null)` | 52/4/0 | 92.9% | 100.0% | 96.3% | 93.9% | 1/11 | 10/11 |
| Synthetic (5 fixtures, 52 holds, 11 routes) | `classical-v1 (pre-G-005, color: null)` | 52/4/0 | 92.9% | 100.0% | 96.3% | 93.9% | 1/11 | 10/11 |
| Synthetic (5 fixtures, 52 holds, 11 routes) | `classical-v1 (G-005, color: null)` | 52/4/0 | 92.9% | 100.0% | 96.3% | 100.0% | 1/11 | 11/11 |

### Synthetic comparison notes (`ffa79d3`)

- **G-005 overlap split (`pre-G-005` -> `G-005`):** Changes only `syn-overlap-same-color` (RouteF1 `0.667` -> `1.000`, finish `1/2` -> `2/2`). Overall synthetic RouteF1 improves from `93.9%` to `100.0%` and finishes from `10/11` to `11/11`, with unchanged hold counts (`52/4/0`) and no regressions on the other four fixtures.
- **Background-interpolation fix (`gB[i11]` -> `gB[i01]`):** Overall synthetic scores are identical between `pre-bg-fix, pre-G-005` and `pre-G-005` (`52/4/0`, P `92.9%`, R `100.0%`, F1 `96.3%`, RouteF1 `93.9%`, start `1/11`, finish `10/11`).
- **Starts remain weak:** Unfiltered start accuracy is `1/11` across `classical-v0 (all holds)` and all three `classical-v1` configurations, and `1/6` for `classical-v0 (route color, filtered)`.
- **Synthetic only:** These numbers measure the five mathematical fixtures above, not real gym photos. They do not establish real-world accuracy.

### Real-photo evaluation

- **Status:** **NOT RUN** — `datasets/gym/local/manifest.json` was not found in this worktree (real photos are gitignored and must not be downloaded).
- **Still needed for real-world accuracy claims:** local consented/cleared multi-gym photos (3+ gyms) with start/finish tags, wall angles, known scale measurements, and fine-grained hold types.
