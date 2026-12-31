# Testing

`npm run check` runs typecheck, lint, tests, and build, then `npm run measure`. It must pass before every commit.

`npm run measure` runs four measurements one after another with their output shown, so the before and after tables end the log in a fixed order: the G-001 harness, the planner's movement model, motion, then the app detector and route grouping. All detection figures there come from synthetic images.

| Need | Command |
|---|---|
| One area | `npx vitest run src/planner` |
| Watch | `npm run test:watch` |
| See `console.log` from passing tests | `npx vitest run --disable-console-intercept --silent=false <file>` |
| Whole flow, from a photo to a two-page post | `npx vitest run src/App.flow.test.tsx` |
| Synthetic detection harness (G-001) | `npm run measure:harness` |
| Planner with and without the movement model, on every movement fixture | `npm run measure:planner` |
| Motion before and after C-005 on both samples, and before and after the phases of a move on all movement fixtures, with times | `npm run measure:motion` |
| Old and new app detector, and route grouping before and after G-005, synthetic images | `npm run measure:detection` |

## The flow test

`src/App.flow.test.tsx` renders the real `Crux` with the real detector, planner and storage (on `fake-indexeddb`). Only what jsdom lacks is stubbed: decoding images and videos, and `Worker`. The worker stub runs the real worker code. The test imports a drawn wall, corrects holds, sizes the climber, finds a beta, makes a second route, restarts twice, resumes from Drafts, adds a video, posts and swipes to it. Two more tests cover full storage and a failing worker.

Another test covers overlapping holds and the replay. It opens a sample, outlines a large hold around a small one, chooses the large one in "Which hold?" and takes it out. It then posts the second beta, restarts, and steps through the replay. At each step the figure must change, and each planted hand and foot must be within 6 mm of its contact in the stored climb.

Unmounting imitates an app kill, but modules stay loaded, so it does not replace the force quit check on a phone. The drawn wall says nothing about detection accuracy.

## iPhone app

`npm run check` does not compile the Swift code, and CI does not either. Build it separately with the unsigned simulator command in [IOS.md](IOS.md#build). The check does test the build script, with a fake Node and npm (`ios/CruxTests/build-web.test.ts`). Its copy step is tested on macOS only.

The `CruxTests` target covers path traversal, missing files, MIME types and other origins. It also asks a real web view whether a page's blob URLs are ones the app accepts for export. It needs an installed simulator and has no recorded run:

```bash
xcodebuild -project ios/Crux.xcodeproj -scheme Crux \
  -destination 'platform=iOS Simulator,name=<device name>' \
  -derivedDataPath ios/build CODE_SIGNING_ALLOWED=NO test
```

Record these as separate results; one does not imply the next:

1. **Compiled:** the simulator build succeeds, and the app contains the current `dist`.
2. **Run in simulator:** the [simulator checks](IOS.md#simulator-checks) pass with the Mac offline.
3. **Tested on a physical iPhone:** the [device checks](IOS.md#physical-iphone-checks) pass, with model and iOS version noted.

No result is recorded yet for any of them. The web check does have one; see the [status table](IOS.md#status).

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

- The flow test runs in jsdom, not in a browser. jsdom has no layout, so no test can find overlap or safe-area problems, or show that a real worker starts or a real video plays.
- Swift tests cover the file server and blob URLs only, not the share sheet, permissions or the retry screen.
- No real photos in the repository, so `npm run check` does not measure detection on them. The G-001 set is kept local. It was measured on 2026-12-30 ([results](../tools/cv/README.md)), but it covers two gyms only, the held-out one has two photos, and start and finish accuracy is not established.
- No comparison with real climbs. Passing tests show the model is consistent, not that a beta works on the wall.
- Timings depend on the machine. Report before and after on the same one, with nothing else running.
- Some tests have time limits, so a busy or sleeping machine can fail them. `vite.config.ts` limits Vitest to a quarter of the cores to reduce this. If tests time out or workers do not start, rerun on an idle, awake machine before looking for a code fault. Do not raise the limits to get a pass.
