# Gym evaluation dataset (`datasets/gym/`)

This folder will hold labels for the **G-001** evaluation set once **PHOTOS** are provided and approved.

## Rules (from `AGENTS.md` and `GEMINI.md`)

1. **Permission & privacy:** Never commit photos of identifiable people, or images without permission to use them.
2. **Split by gym, never by photo:** Every photo from a given gym must share the same `split` (`"tune"` or `"holdout"`). Use `node tools/cv/eval.mjs datasets/gym/manifest.json` to verify zero leakage.
3. **Target set:** 20–30 photos from 3+ gyms with mixed lighting, each with:
   - Wall angle (`wallAngleDeg`)
   - One known measurement (`knownMeasurement.metersPerPixel`)
   - Ground-truth hold outlines, type, facing (when known), route ID, start/finish flags
   - Lighting description (`even`, `dim`, `mixed-spot`, `backlit`, etc.)

## Schema

See [label.example.json](label.example.json) and `DatasetManifestSchema` / `PhotoLabelSchema` in [src/detect/metrics.ts](../../src/detect/metrics.ts).

Coordinates `(u, v)` are normalized `[0, 1]` with origin top-left. `radius` is a fraction of image width. `facingDeg` is clockwise from up (`0` = normal down-pull), or `null` when unknown.
