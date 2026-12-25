# CV evaluation tools (`tools/cv/`)

Evaluation harness for **G-001**. Pure metrics, schemas, and contract checks live in [src/detect/metrics.ts](../../src/detect/metrics.ts) and [src/detect/legacyDetector.ts](../../src/detect/legacyDetector.ts).

## Commands

Validate a dataset manifest (schema, file presence, and **split-by-gym** leak check):

```bash
node tools/cv/eval.mjs datasets/gym/manifest.json
```

Run the metrics unit tests and deterministic synthetic benchmark:

```bash
npx vitest run src/detect/metrics.test.ts src/detect/detect.test.ts
```

## Status

- Harness, schemas, `legacyClassicalDetector` (`classical-v0`), and metrics tests are ready.
- Real-photo baseline numbers are **not yet recorded** because **G-001** is still waiting on `PHOTOS` (20–30 consented gym photos from 3+ gyms). Do not report synthetic test numbers as real-world accuracy.
