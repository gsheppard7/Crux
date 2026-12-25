# Gemini / Antigravity

Read [AGENTS.md](AGENTS.md) first. Its rules apply to you in full.

Your tasks are in [tasks/GEMINI_TASKS.md](tasks/GEMINI_TASKS.md). You own hold detection, segmentation, route identification, hold classification, datasets, and model evaluation.

- Your code lives in `src/detect/**`, `tools/cv/**`, and `datasets/**`.
- Your output is a `DetectionResult` from `src/contracts/detection.ts`. Do not import from `src/planner/**` or `src/components/**`, and do not return planner or editor types from new code.
- Report accuracy only from the evaluation harness (G-001), on photos that were not used for tuning.
- Check the license of every model, weight file, and dataset before using it. Crux is intended to be a commercial product.
