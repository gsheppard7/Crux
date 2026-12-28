# iPhone work: review checklist

Updated 2026-12-27 for the user and Codex, by the author of the Claude-owned changes. **It is not an independent review. The Codex review is still outstanding.**

The author had file tools only and ran nothing. "QA" means results reported by the QA reviews. The latest recorded `npm run check` **passed (exit 0) on commit `ffa79d3`**, the end of the tenth repair, run by Citadel on 2026-12-27. QA reports that it included 24 motion and 14 detection measurement tests.

Commits after `ffa79d3` have no recorded run. In the eleventh repair, Claude changed documents only. In the twelfth, Claude changed `src/App.tsx`, `src/state/useRouteEditor.ts` and `src/lib/library.ts`, with tests. In the thirteenth, Claude changed the last two again, with a test. In the fourteenth, Claude changed all three, added `src/model/photo.ts`, and changed `src/model/schema.ts` and `src/model/serialize.ts`, with tests.

Earlier results: passed on the ninth and eighth; passed on the fourth repair (`23c8e4a`); failed on the fifth (1 of 316 tests), which the sixth fixed; passed on the sixth (`b5701cb`); failed on the seventh (7 of 307 tests, and 3 test workers did not start). An overloaded machine was the likely cause of the last failure, but this was never confirmed.

## Requirements

| Requirement | State | Evidence |
|---|---|---|
| Web version still works | Check passed on `ffa79d3` | `npm run check`, exit 0. Not checked by hand in a browser |
| Xcode project, shared scheme, bundled `dist` | Not tested | Files are in `ios/`; no `xcodebuild` result |
| Photo import, touch editing, safe areas | Component tests passed on `ffa79d3` | `src/App.photo.test.tsx`, `src/components/EditorCanvas.test.tsx`. No screenshots, simulator or phone run |
| Local save and reopen | Component tests passed on `ffa79d3`. **Seven defects found since**; the fixes have no recorded run | `src/App.session.test.tsx`, `src/App.photo.test.tsx`, `src/model/serialize.test.ts`; findings 1, 2, 8, 9 and 10 |
| Beta playback, reach limits, determinism | Tests passed on `ffa79d3` | QA: 24 motion tests; equal betas on repeat runs |
| Manual corrections survive detection | Tests passed on `ffa79d3` | `src/model/route.test.ts`, `src/App.detection.test.tsx` |
| One measured mapping improvement | Passed on synthetic images | [Detection baseline](#detection-baseline); QA: 14 detection tests |
| Before and after detection baseline | Measured on `ffa79d3`. QA has read the figures in the harness README and the fixed assertions; the assertions have no recorded run | `tools/cv/README.md`, `tools/cv/evalRunner.test.ts`; finding 3 |
| Real-photo accuracy | Not tested | No permitted labeled photos in the repository |

## Open findings, most severe first

| # | Severity | Finding | Owner |
|---|---|---|---|
| 1 | High | Undo or redo back to another climb kept the wrong climber and avatar color, and autosave stored them in that climb. Fixed in the twelfth repair. To close: pass the check | Claude |
| 8 | High | An edit made while the separate copy of an outdated draft was being written was lost if the app closed before the copy was updated. Fixed in the thirteenth repair. To close: pass the check | Claude |
| 9 | High | Undo after a photo was replaced and saved could put the new photo under the original holds. Fixed in the fourteenth repair. To close: pass the check | Claude |
| 10 | High | Found by the audit in the fourteenth repair, and fixed there: edits lost when a climb was left before it was saved and the app closed; a draft reopened with the wrong climber; an original photo lost if replaced while loading. To close: pass the check | Claude |
| 2 | Medium | Removing the last hold of a saved climb that never had a photo was not saved. Fixed in the twelfth repair. To close: pass the check | Claude |
| 3 | Medium | The fixed baseline scores added to `tools/cv/evalRunner.test.ts` in the eleventh repair have no recorded run. To close: pass the check | Gemini |
| 4 | Medium | Exports need WebKit to write blob URLs as `blob:crux://app/...`. Unverified; `ios/CruxTests` checks it | Claude |
| 5 | Medium | Start detection is weak: 1 of 11 synthetic routes without a color, and 1 of 6 with the old detector and a color | Gemini |
| 6 | Low | Planning freezes the screen, for up to about 8 s (C-006) | Claude |
| 7 | Low | Each sample load or JSON import adds a climb to the library | Claude |

Closed by the check on `ffa79d3`:

- One-color requests are scored only against that color, and the figures are below.
- The wrong pixel read for the wall color is fixed. The overall synthetic scores are the same with and without the fix.
- Edits to an outdated draft are kept as a separate climb. The tests passed; it has not been tried on an iPhone.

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

All from QA on the fourth repair. For the tenth, QA reported the same joint movement, overstretch and planted error after the change, and the same route F1 and finishes. Median planning, before and after, was 1651 and 1648 ms on V1, and 2346 and 2345 ms on V4. On the eighth, QA reported the same joint movement, route F1 and finishes, with overstretch and planted error at zero after the change and no declines on the synthetic fixtures. That run includes the wall color fix. Its median planning times, before and after, were 1658 and 1653 ms on V1, and 2354 and 2366 ms on V4. On the ninth, QA again reported 4.4–7.0 cm, zero overstretch and planted error, route F1 of 0.667 and 1.000, and no declines. Median planning was slightly slower after the change: 1636 and 1665 ms on V1, 2443 and 2479 ms on V4, with animation preparation adding 39 and 48 ms.

### Detection baseline

Overall scores on the five synthetic fixtures, from the check on `ffa79d3`. **These are not real-photo results.** TP, FP and FN are holds found, false holds and missed holds. P, R, F1 and route F1 are percentages.

| Detector | TP/FP/FN | P | R | F1 | Route F1 | Starts | Finishes |
|---|---|---:|---:|---:|---:|---:|---:|
| Old (v0), all holds | 39/0/13 | 100.0 | 75.0 | 85.7 | 36.4 | 1/11 | 3/11 |
| Old (v0), one color, scored on that color | 30/0/0 | 100.0 | 100.0 | 100.0 | 88.9 | 1/6 | 5/6 |
| New (v1), before the wall color fix and G-005 | 52/4/0 | 92.9 | 100.0 | 96.3 | 93.9 | 1/11 | 10/11 |
| New (v1), before G-005 | 52/4/0 | 92.9 | 100.0 | 96.3 | 93.9 | 1/11 | 10/11 |
| New (v1), with G-005 | 52/4/0 | 92.9 | 100.0 | 96.3 | 100.0 | 1/11 | 11/11 |

- G-005 changes only the overlapping same-color fixture.
- Compared with the old detector on all holds, the new one finds every hold but adds 4 false ones.
- Starts did not improve.

## Inspection

| Check | Result from reading the code |
|---|---|
| File ownership | Claude's seventh to fourteenth repairs touch no Gemini-owned file. Earlier commits need checking with `git log --stat` |
| Saved format | Still version 2, with coordinates unchanged. Three optional fields, `startEdited`, `finishEdited` and `image.signature`, were added. Library entries and drafts also hold an edit time, a draft notes that its climber is its own, and a draft edited before its comparison holds an ID and revision for the separate copy. The copy's library entry holds that revision too. Apart from the three optional fields, all are outside the route format |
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
