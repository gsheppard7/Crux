# iPhone work: review checklist

Written 2026-12-26 for the user and Codex, by the author of the Claude-owned changes. **It is not an independent review. The Codex review is still outstanding.**

The author had file tools only and ran nothing. "QA" means results reported by the QA review of the fourth repair (`23c8e4a`). After the fifth repair, `npm run check` failed with 1 of 316 tests failing: `src/model/serialize.test.ts`, because reopening and saving a climb changed the order of its fields. No data was lost. The sixth repair writes the fields in a fixed order and adds a regression test. It has not been run.

## Requirements

| Requirement | State | Evidence |
|---|---|---|
| Web version still works | **Failed** on the fifth repair; sixth not run | `npm run check`: 315 of 316 tests passed, and it stopped before the build |
| Xcode project, shared scheme, bundled `dist` | Not tested | Files are in `ios/`; no `xcodebuild` result |
| Photo import, touch editing, safe areas | Component tests passed (QA) | No screenshots, simulator or phone run |
| Local save and reopen | Component tests passed on the fifth repair; file format fix not run | `src/App.session.test.tsx`, `src/model/serialize.test.ts` |
| Beta playback, reach limits, determinism | Passed | QA: 24 motion tests; equal betas on repeat runs |
| Manual corrections survive detection | Tests passed on the fifth repair | `src/model/route.test.ts`, `src/App.detection.test.tsx` |
| One measured mapping improvement | Passed on synthetic images | QA: 14 detection tests |
| Before and after detection baseline | **Failed** | Findings 1 and 2 |
| Real-photo accuracy | Not tested | No permitted labeled photos in the repository |

## Open findings, most severe first

| # | Severity | Finding | Owner |
|---|---|---|---|
| 1 | Medium | One-color requests were scored against every color. Gemini changed this in the fifth repair (`filterPhotoToTargetColor` in `tools/cv/evalRunner.test.ts`), and its tests passed. The new figures are not recorded | Gemini |
| 2 | Medium | The baseline now runs the grouping without the G-005 split on the same holds (`enableOverlapSplit: false`), but the tables in `tools/cv/README.md` still say "pending rerun" | Gemini |
| 3 | Medium | Exports need WebKit to write blob URLs as `blob:crux://app/...`. Unverified; `ios/CruxTests` checks it | Claude |
| 4 | Medium | Importing a JSON file replaces the saved climb with the same ID, without asking | Claude |
| 5 | Medium | Start detection is weak: 0 of 2 on four synthetic fixtures | Gemini |
| 6 | Low | `src/detect/detector.ts` read the wrong pixel for the wall color. Changed by Gemini, and its test passed. The effect on accuracy is not recorded | Gemini |
| 7 | Low | Planning freezes the screen, for up to about 8 s (C-006) | Claude |
| 8 | Low | Each sample load adds a climb to the library | Claude |

The defects changed so far are listed in [IOS.md](IOS.md#defects-found-while-writing-this).

## Measured changes

| Measure | Before | After |
|---|---|---|
| Largest joint move per frame, four betas | 102.0–152.9 cm | 4.4–7.0 cm |
| Overstretched frames | 28.8–56.7% | 0% |
| Planted contact error | 17.1–29.4 mm | 0 mm |
| Median planning, V1 and V4 | 1646 and 2566 ms | 1649 and 2565 ms |
| Animation preparation, V1 and V4 | - | 39 and 51 ms added |
| Route F1, overlapping same-color fixture | 0.667 | 1.000 |
| Finishes, same fixture | 1 of 2 | 2 of 2 |

All from QA on the fourth repair. QA reported no declines on the synthetic fixtures. The last two rows predate the wall color change in finding 6 and need rerunning.

## Inspection

| Check | Result from reading the code |
|---|---|
| File ownership | The sixth repair by Claude touches no Gemini-owned file. Earlier commits need checking with `git log --stat` |
| Saved format | Still version 2, with coordinates unchanged. Two optional fields, `startEdited` and `finishEdited`, were added. Library entries and drafts also hold an edit time, outside the route format |
| Remote requests | A search of `src/`, `index.html` and `ios/` found no network calls or remote assets. The built files still need checking |
| Photos and build output | No photo files found in the worktree. `dist` and `ios/build` are ignored by Git |
| Signing | No team or profile in the project. The bundle ID is a placeholder |
| Safety and accuracy claims | The app calls beta and confidence estimates. Synthetic results are labeled as such |

## Still to do

- [ ] `npm run check` on the final commit, keeping the full log.
- [ ] The unsigned simulator build and `dist` comparison in [IOS.md](IOS.md#status).
- [ ] The `CruxTests` run in [TESTING.md](TESTING.md#iphone-app).
- [ ] The [simulator checks](IOS.md#simulator-checks) with the Mac offline.
- [ ] Screenshots at 390x844 and 1440 px.
- [ ] The [physical iPhone checks](IOS.md#physical-iphone-checks), which need a signed build.
- [ ] Detection on permitted, labeled real photos, reported apart from the synthetic results.
- [ ] The independent Codex review.
