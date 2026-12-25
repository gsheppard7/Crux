# CV evaluation tools (`tools/cv/`)

Evaluation harness for **G-001**. Pure metrics, schemas, and contract checks live in [src/detect/metrics.ts](../../src/detect/metrics.ts) and [src/detect/legacyDetector.ts](../../src/detect/legacyDetector.ts).

## Commands

Validate a dataset manifest (schema, file presence, and **split-by-gym** leak check):

```bash
node tools/cv/eval.mjs datasets/gym/manifest.json
```

Run the metrics unit tests and deterministic synthetic benchmark:

```bash
npx vitest run src/detect/metrics.test.ts src/detect/detect.test.ts src/detect/detector.test.ts src/detect/wall.test.ts
```

Run the real-photo head-to-head benchmark (`classical-v0` vs `classical-v1`):

```bash
CRUX_EVAL_MANIFEST=datasets/gym/local/manifest.json npx vitest run tools/cv/evalRunner.test.ts
```

## Status

- Harness, schemas, `legacyClassicalDetector` (`classical-v0`), `classicalDetector` (`classical-v1`), `groupHoldsIntoRoutes`, and `estimateWallFromGrid` are complete and tested.
- Real-photo benchmark runs locally against 19 empty-wall `CC BY-SA 4.0` images across 2 gyms (`Boulderhaus` = `tune`, `Smichoff` = `holdout`), kept gitignored under `datasets/gym/local/`.
- Still needed for full **G-001/G-007/G-004** coverage: a 3rd+ gym, ground-truth wall angles, known scale measurements, and fine-grained hold types.
