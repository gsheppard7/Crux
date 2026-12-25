# Claude Code

@AGENTS.md

Your tasks are in [tasks/CLAUDE_TASKS.md](tasks/CLAUDE_TASKS.md). You own architecture, UI, the planner, biomechanics, animation, and integration.

- `src/detect/**` belongs to Gemini. Reach it only through `src/contracts/` and `src/integration/`.
- Planner changes: run `npx vitest run src/planner`, and compare effort and move count on both sample routes before and after. A passing suite does not prove the beta is sensible.
- UI changes: check a true 390 px wide layout. Headless Chrome will not lay out a window that narrow, so load the app in a 390 px iframe.
