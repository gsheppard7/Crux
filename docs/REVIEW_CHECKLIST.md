# iPhone work: review checklist

Updated 2026-12-27 for the user and Codex, by the author of the Claude-owned changes. **It is not an independent review. The Codex review is still outstanding.**

The author had file tools only and ran nothing. "QA" means results reported by the QA reviews. The latest `npm run check` **passed on the eighth repair**, as reported by QA, including 24 motion and 14 detection measurement tests. QA reviewed branch `citadel/78dc6b628973/ae45f7ebe275-9`. Its report does not name the commit the check ran on; `29125c9` is the eighth repair in this branch.

The ninth repair **has not been run**. It makes every JSON import a new climb, keeps edits made while a draft is being compared with its saved climb, and accepts dropped photos that have no file type.

Earlier results: passed on the fourth repair (`23c8e4a`); failed on the fifth (1 of 316 tests), which the sixth fixed; passed on the sixth (`b5701cb`); failed on the seventh (7 of 307 tests, and 3 test workers did not start). An overloaded machine was the likely cause of the last failure, but this was never confirmed.

## Requirements

| Requirement | State | Evidence |
|---|---|---|
| Web version still works | Check passed on the eighth repair (QA); **ninth not run** | `npm run check` |
| Xcode project, shared scheme, bundled `dist` | Not tested | Files are in `ios/`; no `xcodebuild` result |
| Photo import, touch editing, safe areas | Component tests passed on the eighth repair (QA); the ninth's file drop fix not run | `src/App.photo.test.tsx`, `src/components/EditorCanvas.test.tsx`. No screenshots, simulator or phone run |
| Local save and reopen | Component tests passed on the eighth repair (QA); the ninth's import and draft fixes not run | `src/App.session.test.tsx`, `src/model/serialize.test.ts` |
| Beta playback, reach limits, determinism | Passed on the eighth repair (QA) | QA: 24 motion tests; equal betas on repeat runs |
| Manual corrections survive detection | Tests passed on the eighth repair (QA) | `src/model/route.test.ts`, `src/App.detection.test.tsx` |
| One measured mapping improvement | Passed on synthetic images | QA: 14 detection tests |
| Before and after detection baseline | **Failed** | Findings 1 and 2 |
| Real-photo accuracy | Not tested | No permitted labeled photos in the repository |

## Open findings, most severe first

| # | Severity | Finding | Owner |
|---|---|---|---|
| 1 | Medium | One-color requests were scored against every color. Gemini changed this in the fifth repair (`filterPhotoToTargetColor` in `tools/cv/evalRunner.test.ts`), and its tests passed. The new figures are not recorded | Gemini |
| 2 | Medium | The baseline now runs the grouping without the G-005 split on the same holds (`enableOverlapSplit: false`), but the tables in `tools/cv/README.md` still say "pending rerun". No test compares the scores with fixed expected values, so a drop that repeats in both runs would pass | Gemini |
| 3 | Medium | Exports need WebKit to write blob URLs as `blob:crux://app/...`. Unverified; `ios/CruxTests` checks it | Claude |
| 4 | Medium | The ninth repair's fixes for JSON import, edits during the draft check, and dropped photos have not been run | Claude |
| 5 | Medium | Start detection is weak: 0 of 2 on four synthetic fixtures | Gemini |
| 6 | Low | `src/detect/detector.ts` read the wrong pixel for the wall color. Changed by Gemini, and its test passed. The effect on accuracy is not recorded | Gemini |
| 7 | Low | Planning freezes the screen, for up to about 8 s (C-006) | Claude |
| 8 | Low | Each sample load or JSON import adds a climb to the library | Claude |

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

All from QA on the fourth repair. On the eighth, QA reported the same joint movement, route F1 and finishes, with overstretch and planted error at zero after the change and no declines on the synthetic fixtures. That run includes the wall color change in finding 6. Its median planning times, before and after, were 1658 and 1653 ms on V1, and 2354 and 2366 ms on V4.

## Inspection

| Check | Result from reading the code |
|---|---|
| File ownership | Claude's seventh, eighth and ninth repairs touch no Gemini-owned file. Earlier commits need checking with `git log --stat` |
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
