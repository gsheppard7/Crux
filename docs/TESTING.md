# Testing

`npm run check` runs typecheck, lint, tests, and build. It must pass before every commit.

| Need | Command |
|---|---|
| One area | `npx vitest run src/planner` |
| Watch | `npm run test:watch` |
| See `console.log` from passing tests | `npx vitest run --disable-console-intercept --silent=false <file>` |

## What to test

| Area | Expectation |
|---|---|
| Bug fix | A test that fails without the fix |
| Planner | Results are sensible, not only legal: effort limits on known easy routes, and a better climber never gets a worse result |
| Animation | Limits on joint movement per frame and on overstretched frames |
| Detection | Unit tests on synthetic images for logic. Accuracy claims only from the G-001 harness on held-out gyms |
| Contracts | Schema validation, plus conformance for each detector |
| UI | Component tests for behavior, and screenshots at a true 390 px and at 1440 px |

## Known gaps

- No browser test of the whole flow.
- No real photos.
- No comparison with real climbs. Passing tests show the model is consistent, not that a beta works on the wall.
- Timings depend on the machine. Report before and after on the same one, with nothing else running.
