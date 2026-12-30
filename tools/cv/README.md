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

Reproduce the **synthetic** baseline tables across the five frozen configurations (`classical-v0` all-holds, `classical-v0` route-color filtered, `classical-v1` pre-bg-fix/pre-G-005, `classical-v1` pre-G-005, and `classical-v1` G-005) and compare production without private photos:

```bash
npx vitest run --disable-console-intercept --silent=false tools/cv/evalRunner.test.ts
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

> **Recorded baseline (`ffa79d3`):** Measured by Citadel running `npm run check` (exit 0, 2026-12-27) on commit `ffa79d3`. [evalRunner.test.ts](evalRunner.test.ts) pins these five synthetic rows and checks production separately. Starts remain weak (`1/11` unfiltered; `1/6` color-filtered).

### Synthetic baseline (`npm run measure:harness`, commit `ffa79d3`)

`classical-v0 (route color, filtered)` filters ground-truth holds to `photo.targetColor` (`filterPhotoToTargetColor`) across 5 fixtures (30 labeled target-color holds, 6 routes, 6 start-labeled routes, 6 finish-labeled routes). `classical-v1 (pre-bg-fix, pre-G-005, color: null)` runs `createClassicalDetector({ baseline: true, legacyBgInterpTypo: true, enableOverlapSplit: false })` to preserve the original detector before both the `gB[i11]` -> `gB[i01]` fix and G-005. `classical-v1 (pre-G-005, color: null)` runs `groupHoldsIntoRoutes(..., { enableOverlapSplit: false })` on the exact same detected holds as `classical-v1 (G-005, color: null)` to isolate the G-005 overlap split.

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


### Current synthetic result

Production `classical-v1` scored 52/0/0 TP/FP/FN, 100% precision, recall, hold F1 and route F1, 1/11 starts and 11/11 finishes on those five fixtures with no color input.

## Real-photo comparison, 2026-12-30

**All three stated goals were met.** Across 1,688 labeled holds in 19 local photos, recall rose from 37.4% to **65.9%** and precision from 50.0% to **52.2%**. The held-out gym improved from 46.1% to **73.4%** recall. Its precision fell from 81.9% to **77.7%**. That split has just 128 labels in two photos. The overall figure includes the gym used for tuning, so only the holdout gives an independent comparison.

Run the command above with `CRUX_EVAL_MANIFEST` set to the local manifest. Both runs use all colors, no hint, sensitivity 0.55 and unchanged one-to-one mask IoU ≥ 0.50 on a 48 × 48 grid. No labels were changed. The local images are from Tomáš Sláma (CC BY-SA 4.0). The 17 Boulderhaus photos form the tune set. The two Smichoff photos were scored before and after, excluded from diagnosis and tuning.

### Before, frozen G-005

These are the original pre-change measurements. Use `createClassicalDetector({ baseline: true })` to replay the 640 px path. The final harness reran that path alongside production and reproduced the counts. Times are detector-reported milliseconds on this Mac in Vitest, excluding file reads and evaluation. Aggregate rows give mean time per photo.

| Photo or split | TP | FP | FN | Recall | Precision | F1 | ms |
|---|---:|---:|---:|---:|---:|---:|---:|
| bh-0000 | 16 | 30 | 60 | 21.1% | 34.8% | 26.2% | 46.6 |
| bh-0003 | 2 | 12 | 7 | 22.2% | 14.3% | 17.4% | 34.6 |
| bh-0006 | 79 | 48 | 246 | 24.3% | 62.2% | 35.0% | 45.0 |
| bh-0074 | 74 | 38 | 175 | 29.7% | 66.1% | 41.0% | 40.9 |
| bh-0075 | 36 | 48 | 27 | 57.1% | 42.9% | 49.0% | 42.9 |
| bh-0132 | 28 | 48 | 26 | 51.9% | 36.8% | 43.1% | 39.7 |
| bh-0274 | 30 | 32 | 57 | 34.5% | 48.4% | 40.3% | 29.9 |
| bh-0457 | 48 | 14 | 35 | 57.8% | 77.4% | 66.2% | 42.7 |
| bh-0502 | 28 | 29 | 45 | 38.4% | 49.1% | 43.1% | 33.0 |
| bh-0518 | 26 | 42 | 25 | 51.0% | 38.2% | 43.7% | 44.4 |
| bh-0530 | 36 | 22 | 24 | 60.0% | 62.1% | 61.0% | 40.7 |
| bh-0647 | 20 | 19 | 44 | 31.3% | 51.3% | 38.8% | 33.8 |
| bh-0689 | 39 | 60 | 85 | 31.5% | 39.4% | 35.0% | 40.6 |
| bh-0917 | 30 | 36 | 55 | 35.3% | 45.5% | 39.7% | 35.8 |
| bh-1037 | 35 | 33 | 49 | 41.7% | 51.5% | 46.1% | 51.5 |
| bh-phone-126 | 22 | 83 | 12 | 64.7% | 21.0% | 31.7% | 39.3 |
| bh-phone-182 | 23 | 24 | 16 | 59.0% | 48.9% | 53.5% | 34.0 |
| sm-108 | 44 | 7 | 59 | 42.7% | 86.3% | 57.1% | 38.1 |
| sm-082 | 15 | 6 | 10 | 60.0% | 71.4% | 65.2% | 32.7 |
| tune | 572 | 618 | 988 | 36.7% | 48.1% | 41.6% | 39.7 |
| holdout | 59 | 13 | 69 | 46.1% | 81.9% | 59.0% | 35.4 |
| OVERALL | 631 | 631 | 1057 | 37.4% | 50.0% | 42.8% | 39.3 |

### Where the 988 baseline tune misses occurred

Before changing production, a temporary diagnostic rasterized each missed polygon at 640 px, counted its raw foreground pixels and traced the cleaned four-connected component with the largest intersection. The table assigns **one** bucket in the order shown. These are failure indicators. A single hold may have multiple contributing factors.

| First applicable observation | Tune FN |
|---|---:|
| Label center below estimated floor | 0 |
| Recovered by changing only the working limit from 640 to 960 px | 78 |
| Residual passed the threshold on less than 25% of the label | 143 |
| Merged neighbors, one component covered at least 20% of each of two or more labels | 442 |
| No surviving component after cleanup | 18 |
| Below minArea | 166 |
| Above maxArea or wall-sized bounds | 2 |
| Top skylight filter | 0 |
| Elongation filter | 2 |
| Solidity filter | 5 |
| Pale-chalk color rejection | 9 |
| Overlapping component emitted but no one-to-one mask match | 123 |
| **Total** | **988** |

Overlapping appearance flags use label colors and the interpolated wall at each center. Of the 988 misses, 421 were dark (Lab L* < 30), 444 were wall-colored (ΔE76 below the photo's residual threshold), 53 were labeled volumes and 320 covered fewer than 36 pixels at 640 px. A shared component affected 477 before applying precedence. Simply using 960 px recovered 78 but lost 57 other matches, giving 593/635/967 on tune (38.0% recall, 48.3% precision).

### After, production classical-v1

Production works at up to 960 px. It compares smoothed Lab against both coarse wall medians and a local 29 px mean, separates dark, light and chromatic regions at several thresholds, and checks unsmoothed color channels for small holds. It ranks outlines using rim contrast, shading, compactness, agreement across masks and nearby hold size. Suppression can retain a large volume behind a smaller hold. A color request adds a more sensitive named-color or sample mask before optional filtering, including when `includeOtherColors` is true. The tables use no hint.

The scored ms column uses the supplied RGBA buffers. The last column times a separate unscored pass on the same scenes resampled in memory to a 2400 px long side. This measures input handling on this Mac. It adds no native detail. **Physical iPhone timing and UI responsiveness remain manual checks.** The synchronous pixel work is suitable for a worker. Dispatch is outside this detector.

| Photo or split | TP | FP | FN | Recall | Precision | F1 | ms | 2400 px ms |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| bh-0000 | 43 | 32 | 33 | 56.6% | 57.3% | 57.0% | 246.8 | 196.0 |
| bh-0003 | 9 | 9 | 0 | 100.0% | 50.0% | 66.7% | 160.2 | 173.5 |
| bh-0006 | 204 | 111 | 121 | 62.8% | 64.8% | 63.7% | 265.1 | 269.6 |
| bh-0074 | 171 | 100 | 78 | 68.7% | 63.1% | 65.8% | 243.2 | 232.3 |
| bh-0075 | 56 | 53 | 7 | 88.9% | 51.4% | 65.1% | 230.6 | 228.4 |
| bh-0132 | 41 | 60 | 13 | 75.9% | 40.6% | 52.9% | 184.5 | 190.1 |
| bh-0274 | 44 | 37 | 43 | 50.6% | 54.3% | 52.4% | 155.4 | 173.8 |
| bh-0457 | 56 | 33 | 27 | 67.5% | 62.9% | 65.1% | 225.1 | 243.3 |
| bh-0502 | 50 | 89 | 23 | 68.5% | 36.0% | 47.2% | 206.8 | 212.7 |
| bh-0518 | 35 | 45 | 16 | 68.6% | 43.8% | 53.4% | 209.7 | 229.2 |
| bh-0530 | 45 | 58 | 15 | 75.0% | 43.7% | 55.2% | 214.8 | 230.2 |
| bh-0647 | 35 | 57 | 29 | 54.7% | 38.0% | 44.9% | 176.8 | 183.0 |
| bh-0689 | 75 | 65 | 49 | 60.5% | 53.6% | 56.8% | 215.9 | 241.0 |
| bh-0917 | 48 | 66 | 37 | 56.5% | 42.1% | 48.2% | 193.7 | 214.6 |
| bh-1037 | 53 | 80 | 31 | 63.1% | 39.8% | 48.8% | 245.4 | 235.1 |
| bh-phone-126 | 28 | 44 | 6 | 82.4% | 38.9% | 52.8% | 171.1 | 189.5 |
| bh-phone-182 | 26 | 54 | 13 | 66.7% | 32.5% | 43.7% | 164.8 | 166.5 |
| sm-108 | 74 | 26 | 29 | 71.8% | 74.0% | 72.9% | 203.5 | 201.2 |
| sm-082 | 20 | 1 | 5 | 80.0% | 95.2% | 87.0% | 169.6 | 182.6 |
| tune | 1019 | 993 | 541 | 65.3% | 50.6% | 57.1% | 206.5 | 212.3 |
| holdout | 94 | 27 | 34 | 73.4% | 77.7% | 75.5% | 186.5 | 191.9 |
| OVERALL | 1113 | 1020 | 575 | 65.9% | 52.2% | 58.3% | 204.4 | 210.1 |

There are still 575 missed labels and 1,020 false positives overall. The 541 tune misses include 253 dark holds, 303 low-chroma holds (Lab chroma < 10), 81 with a radius below five working pixels and 36 volumes. These overlap. For 217, a prediction center lay within 0.7 labeled radii but the label still had no qualifying match. Route F1 rose from 30.0% to 41.4% on the eight route-labeled tune images. These photos do not establish start or finish accuracy.

### Tap correction

`segmentHoldAt(image, {u, v}, {maxRadius, color})` accepts an optional radius limit as a fraction of image width and an optional hex color hint. It searches a crop of at most 193 × 193 samples. An empty result means the editor should draw a circle. A diagnostic on tune used label-center taps for the 126 remaining misses whose zero-based label index was divisible by four. With default options, 122 returned an outline and **49/126** reached IoU ≥ 0.50 against that label. Four returned null. Mean time was 16.8 ms on this Mac. This probe measures difficult misses with exact center taps. Actual finger placement and textured backgrounds can produce incorrect outlines.
