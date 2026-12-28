# Crux: shared rules for coding agents

Crux turns a photo of an indoor climbing problem into personalized beta. It is a client-only React 19 + TypeScript + Vite app. There is no backend.

## Start here

1. Find your next task in [TASKS.md](TASKS.md). Take the highest-priority `READY` task assigned to you.
2. Read its full entry in [tasks/CLAUDE_TASKS.md](tasks/CLAUDE_TASKS.md) or [tasks/GEMINI_TASKS.md](tasks/GEMINI_TASKS.md).
3. Read [docs/API_CONTRACTS.md](docs/API_CONTRACTS.md) if the task crosses an ownership boundary.

The repository was audited on 2026-12-24. Results are in [docs/CURRENT_STATE.md](docs/CURRENT_STATE.md). Do not repeat the audit; check only the files your task names.

## Commands

| Command | Use |
|---|---|
| `npm ci` | Install (Node 20+) |
| `npm run dev` | Dev server at http://localhost:5173 |
| `npm run check` | Typecheck, lint, tests, build, then print the measurement tables. Must pass before every commit |
| `npm run measure` | Only the motion and synthetic detection tables |
| `npx vitest run src/detect` | Run one folder's tests |

## File ownership

| Owner | Paths |
|---|---|
| Gemini | `src/detect/**`, `tools/cv/**`, `datasets/**`, `docs/CV_RESEARCH.md`, `tasks/GEMINI_TASKS.md` |
| Claude | All other `src/**`, config files, `package.json`, `package-lock.json`, `.github/**`, all other docs |
| Shared, sequential | `src/contracts/**` |

- Do not edit files you do not own. Record the request under "Cross-agent requests" in `TASKS.md`.
- `TASKS.md` is the one file both agents edit. Change only your own task rows and your own requests.
- Contract changes go in their own small commit, merged before either agent builds on them.
- Only Claude changes dependencies. Gemini requests them, with the license and bundle size.

## Git

- One worktree per agent. Never have two agents in one checkout.
- Branch names: `claude/<topic>`, `gemini/<topic>`. One task per commit where practical, with the task ID first: `C-002: ...`.
- Do not push, merge, or rewrite shared history unless the user asks.

```bash
# After claude/foundation is reviewed: merge it, then branch Gemini from the result
git switch main && git merge --ff-only claude/foundation
git worktree add ../Crux-gemini -b gemini/eval-harness main
cd ../Crux-gemini && npm ci
```

## Engineering rules

- Coordinates are normalized `(u, v)` in storage and meters in the planner. See [docs/route-schema.md](docs/route-schema.md). Convert with `wallFrame()`.
- Changing the saved route format may need a schema version bump and a migration. The rules are in `docs/route-schema.md`.
- The planner must be deterministic for the same input, except when it hits its time limit.
- Never present a beta as guaranteed feasible or safe. Grip, friction, and strength values are estimates.
- Never commit photos of identifiable people, or images without permission to use them.
- Add a regression test with every bug fix.

## Finishing a task

1. `npm run check` passes.
2. Set the task's status in `TASKS.md`, and add a **Result** line to its entry with what was measured.
3. Move any task whose dependencies are now met from `BLOCKED` to `READY`.
4. Stop and ask the user if you are blocked, would need to cross ownership, or face a significant architecture decision.

Statuses: `READY`, `IN_PROGRESS`, `BLOCKED`, `REVIEW` (finished, not merged), `DONE` (merged).
