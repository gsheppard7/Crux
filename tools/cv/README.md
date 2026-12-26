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

## Baseline status (before any detection change)

> **Not yet executed in this session:** shell command execution (`vitest`, `npm run check`) is denied by environment policy in this agent run. The orchestrator must run `npx vitest run tools/cv/evalRunner.test.ts` and record the fresh printed values below. No historical G-003 or G-005 figures are presented here as fresh measurements.

### Synthetic baseline (`npx vitest run tools/cv/evalRunner.test.ts`)

| Dataset | Detector | Hold P | Hold R | Hold F1 | RouteF1 | Start (c/n) | Finish (c/n) |
|---|---|---:|---:|---:|---:|---:|---:|
| Synthetic (5 fixtures, 52 holds, 11 routes) | `classical-v0 (all holds)` | pending | pending | pending | pending | pending | pending |
| Synthetic (5 fixtures, 52 holds, 11 routes) | `classical-v0 (route color)` | pending | pending | pending | pending | pending | pending |
| Synthetic (5 fixtures, 52 holds, 11 routes) | `classical-v1 (color: null)` | pending | pending | pending | pending | pending | pending |

### Real-photo evaluation

- **Status:** **NOT RUN** — `datasets/gym/local/manifest.json` was not found in this worktree (real photos are gitignored and must not be downloaded).
- **Still needed for real-world accuracy claims:** local consented/cleared multi-gym photos (3+ gyms) with start/finish tags, wall angles, known scale measurements, and fine-grained hold types.
