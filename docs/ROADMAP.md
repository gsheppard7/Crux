# Roadmap

Status is in [TASKS.md](../TASKS.md). Numeric criteria are targets to revise once baselines exist.

| Phase | Outcome | Tasks | Exit criteria |
|---|---|---|---|
| 0. Foundation | Green build, CI, contracts | C-001 | `npm run check` passes locally and in CI |
| 1. Trustworthy core | Sensible beta, smooth animation, measured detection | C-002 to C-006, G-001 to G-003 | Better climbers never get a worse result on test routes; no joint moves over 10 cm per 1/60 of a move; baseline published on 20+ real photos |
| 2. Usable on a phone | Photo, confirm holds, beta, in one flow | C-007, C-008, G-005 | No overlap at 390 px; no main-thread task over 100 ms; correcting a photo takes under 60 s |
| 3. Public beta | Installable web app at a public address | C-009 | 10+ climbers have tried it; feedback captured per beta |
| 4. Accuracy | Learned detector, better biomechanics | G-004, G-006, G-007, C-010 to C-012 | Recall at least 0.90 and precision at least 0.85 on held-out gyms; climbers would try at least 70% of top suggestions |
| 5. iPhone app | Camera, TestFlight | To be planned | Core flow works on a physical iPhone |

Social features and subscriptions come after phase 4.

## Fastest path to a usable product

C-001, then C-002 to C-004, then C-005 and C-006, then C-007 and C-009. G-001 and G-003 run in parallel, followed by C-008. This ships **assisted** detection, where the user confirms holds, without waiting for a trained model or a native app.

## Risks

| Risk | Response |
|---|---|
| No real climbing data to check effort against | Label as estimates; collect feedback per beta from phase 3 |
| No usable photos | G-001 waits; Claude's work continues |
| Model or dataset license forbids commercial use | G-002 decides before G-004 starts |
| Planner tuned to two sample routes | Add routes from real photos as they arrive |
| Learned model too slow or large for phones | Keep the classical detector as fallback; reconsider a backend |
