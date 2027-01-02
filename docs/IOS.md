# iPhone app

A small Swift app that shows the existing web app from files inside the app bundle. There is no server and no account. It is unsigned, not on TestFlight, and has not been tested on an iPhone.

## Status

Updated 2026-12-31. The author had file tools only, so the descriptions below come from reading the code, and the results from Citadel's runs as the review or the project owner reported them.

The latest result is a **pass on commit `77add65`** (Repair 3), 2026-12-31: `npm ci`, `npm run check` and the unsigned simulator build all succeeded, and the web files were copied into the app. The Xcode version was not reported. This covers the four-step studio, drafts, video posts, the chooser for overlapping holds, the check of uncertain holds, the movement model, the replay in posts, and changes 1 to 41 below. **The app has not been started** in a simulator or on an iPhone. The commit that records this changes documents only and cannot contain its own check result.

The web check also passed on `ffa79d3` (2026-12-27), and on the ninth and eighth repairs before it. The seventh failed (7 of 307 tests, and 3 test workers did not start). An overloaded machine was the likely cause, but this was never confirmed.

| Level | What it shows | State |
|---|---|---|
| Web check | Types, lint, tests and web build pass | **Passed on `77add65`**, 2026-12-31 |
| Compiled | Swift compiles and the web files are in the app | **Passed on `77add65`**, 2026-12-31 |
| Run in simulator | The app works in a simulated iPhone | **Not done** |
| Tested on a physical iPhone | Touch, camera, memory and speed are acceptable | **Not done** |

Each level needs its own evidence. A successful compile does not show that the app runs, and a simulator does not show how a phone behaves.

| # | Command, from the repo root | Expected | Outcome |
|---|---|---|---|
| 1 | `npm ci --ignore-scripts --no-audit --no-fund` | Installs the locked packages | Passed on `77add65`: 329 packages |
| 2 | `npm run check` | Passes | **Latest:** passed on `77add65`, 2026-12-31: 1068 tests in 52 files. **Earlier:** passed on `7841193`, 2026-12-31; passed on `ffa79d3`, 2026-12-27; passed on the ninth and eighth repairs; failed on the seventh; passed on the sixth; failed on the fifth (1 of 316 tests, in `src/model/serialize.test.ts`), which the sixth fixed; passed on the fourth. Figures are in [CLAUDE_TASKS.md](../tasks/CLAUDE_TASKS.md) under C-005 and C-008 |
| 3 | `xcodebuild -list -project ios/Crux.xcodeproj` | Lists the `Crux` scheme | Not recorded |
| 4 | The simulator build below | `BUILD SUCCEEDED` | Succeeded on `77add65`, 2026-12-31. The app was not started |
| 5 | `diff -r dist ios/build/Build/Products/Debug-iphonesimulator/Crux.app/web` | No output: the app holds the current `dist` | Not recorded |
| 6 | `grep -rEoh "https?://[A-Za-z0-9./_-]+" dist \| sort -u` | Only namespaces, license and documentation links; nothing the app loads | Not recorded |
| 7 | The simulator tests in [TESTING.md](TESTING.md#iphone-app) | `TEST SUCCEEDED` | Not recorded |

## Build

Needs Xcode with an iOS Simulator SDK, and Node 20 or newer. Run `npm ci` first; the Xcode build never installs packages.

```bash
xcodebuild -project ios/Crux.xcodeproj -scheme Crux \
  -sdk iphonesimulator -destination 'generic/platform=iOS Simulator' \
  -derivedDataPath ios/build CODE_SIGNING_ALLOWED=NO build
```

The build phase runs `ios/Crux/Scripts/build-web.sh`. It runs `npm run build`, checks that the files named in `index.html` exist, and copies `dist` into the app as `web/`. It stops with an error if Node, `node_modules` or `dist` is missing. If Xcode finds the wrong Node, set the `CRUX_NODE_DIR` build setting to the folder containing `node` and `npm`.

To run it on a simulator that is already installed:

```bash
xcrun simctl list devices available
xcrun simctl boot "<device name>"
xcrun simctl install booted ios/build/Build/Products/Debug-iphonesimulator/Crux.app
xcrun simctl launch booted com.gshep.crux
```

The simulator uses the Mac's network, so disconnect the Mac to test offline use.

## Architecture

| Part | File | Role |
|---|---|---|
| Host | `ios/Crux/WebViewController.swift` | Web view, navigation rules, exports, retry screen |
| File server | `ios/Crux/BundleSchemeHandler.swift` | Serves `web/` at `crux://app` |
| Settings | `ios/Crux/Info.plist` | Permission text, orientations, dark mode |
| App | `src/` | The same code as the web version |

- iPhone only, iOS 16.4 or later. Portrait and both landscape directions.
- **The origin `crux://app` must not change.** Saved climbs belong to it. Changing the bundle ID also starts with empty storage, because iOS treats it as another app.
- Page navigation is limited to the bundled origin. The host does not block other network requests made by a page, and there is no Content Security Policy. The app is offline because its code makes no such requests.
- JSON exports are handed to the iOS share sheet.
- Videos play inside the page (`allowsInlineMediaPlayback`), and only sound needs a tap to start (`mediaTypesRequiringUserActionForPlayback = .audio`). The navigation rules refuse to open a blob as a page. They should not affect a blob used by a video inside the page. `testLoadsMetadataOfABlobVideo` checks this in a simulator; it has no recorded run.
- Hold detection runs in a module worker loaded from `crux://app`. Whether WKWebView starts one from a custom scheme is **not proven on a device**. If it does not start within 4 seconds or fails, the same code runs on the main thread. The answer is the same, but the screen does not respond while it works.
- Beta planning uses the same module worker pattern (`planner.worker.ts` via `planClient.ts`) loaded from `crux://app`, sending the route without its photo or saved session. It falls back to direct `planBeta` if the worker is unavailable, does not start within 4 seconds, times out waiting for an answer, fails or crashes. Whether WKWebView starts it under `crux://app` is **not proven on a device**.
- The page sets `viewport-fit=cover` and handles safe areas in CSS (`src/index.css`). The host adds no insets of its own.
- If the web process stops, a retry screen reloads the page.

## Storage and deletion

Everything is in the web view's persistent storage, inside the app's own container.

| Data | Where |
|---|---|
| Saved climbs and drafts: holds, studio step, progress, climber profile, last beta, thumbnail, reference to a video | IndexedDB database `crux` |
| Wall photos. Each is stored once, however many routes use it, and deleted with the last of them | IndexedDB database `crux`, store `photos` |
| Profiles, posts, likes, saves, follows and comments | IndexedDB database `crux-community` |
| Climb videos, each with a small poster image, stored as Blobs | IndexedDB database `crux-media` |
| Current draft, with its photo if it fits, or a fingerprint of the photo if not | localStorage `crux:draft:v1` |
| A climb that was left before its latest edits were saved, removed once they are | localStorage `crux:unsaved:v1:<climb ID>` |
| Climber profile: name, height, wingspan, strength. Older ones can still have weight and age | localStorage `crux:climber:v1` |
| Avatar color | localStorage `crux:avatar-color:v1` |

- **Saving:** the draft is saved 0.4 s after a change and the climb after 1.2 s. Both are also saved when the app goes to the background, but iOS can stop the app before the climb is written.
- **Drafts:** a climb started from a photo is a draft until it is posted. Drafts are listed on the user's own profile and under Climbs, and open at the step where they were left. Climbs saved before drafts existed still open and are not listed as drafts.
- **Which copy opens:** the draft and the saved climb both store when they were last edited. If the saved climb is newer, because the draft could not be written, it opens instead of the draft. Until the two are compared, the library is not written. Edits made in that time go to the draft, which keeps its old edit time. If the saved climb then proves newer, those edits are first saved as a separate climb named "… (unsaved edits)", and a message says so. This also works after a relaunch. If that copy cannot be written, the draft stays open with the warning below.
- **If they cannot be compared:** a warning offers Try again and Keep this version. Until one of them settles it, the library is not written and no other climb can be opened. Edits go to the draft only. If localStorage is also full, they are not stored, and the app says that autosave failed.
- **Samples:** each time a sample is loaded it becomes a new climb in the library, so an edited copy is never replaced. Unwanted copies must be deleted by hand.
- **Imports:** each JSON import also becomes a new climb, even if a saved climb has the same ID. Importing the same file twice makes two climbs. A file exported without its photo needs the photo attached again.
- **Failed saves:** a warning names the climb and stays until that climb is saved. Opening another climb first copies the unsaved one to localStorage, and the next launch saves it to the library. If localStorage has no room for the photo, the copy has only its fingerprint, so a photo that never reached the library is lost when the app closes. If localStorage has no room at all, the edits are lost too.
- **Deleting a climb:** Climbs > Delete removes it at once, with no confirmation. If that climb is open, its draft and undo history are removed too, and a blank route replaces it. This cannot be undone.
- **Deleting everything:** delete the app. There is no "erase all data" control. Exported files and device backups are not affected.
- **Backups:** the app does not exclude its storage from iPhone backups, so climbs and photos may be included in them. Not tested.

## Photos

- The user picks each photo. The app does not scan the library. Take Photo should appear in the iOS picker; not tested.
- Files over 40 MB are refused. Others are scaled to at most 2400 px on the long edge and re-encoded as JPEG, which drops metadata such as GPS location. The file name is kept.
- HEIC depends on iOS converting or decoding the file. Not tested.
- Detection and planning run on the phone. No photo is uploaded.
- **Exports contain personal data.** "Export without photo" still includes the climber's name, height and strength settings, plus the photo's file name. A profile from an older version can also have weight and age.

## Videos

- A post can have a second page with a video that the user picks or records, in the Post step or while writing the post. The climb and the post store only a reference to it.
- Files over 500 MB, files that do not decode, and full storage each give their own message. The earlier video and the text of the post stay as they were.
- Videos are stored as iOS supplies them. Unlike photos, they are not re-encoded, so location data may remain in them. They are never uploaded, and shared post files leave them out.
- A video that was replaced, or whose climb or post was deleted, is removed only when no saved climb, open or parked route, undo step or post refers to it (`src/media/videoCleanup.ts`). If any of these cannot be read, nothing is deleted. The iPhone app also checks every stored video at launch, to remove those left by a save that was cut off.

## Known limits

- Interactive planning is now wired through a module worker (C-006, written, not yet run). On a main-thread fallback it can still freeze the screen for up to about 8 seconds, its time limit. It ran for 1.7 s on the samples on the development Mac; there is no iPhone figure, and the 100 ms main-thread / 60-hold < 4 s targets are not yet measured. If a slower phone reaches the limit, it can return a different beta from the Mac.
- Beta is an estimate. It does not show that a move is safe or possible.
- Detection finds 65.9% of the labeled holds on 19 real photos, and 52.2% of what it reports is a hold. On the held-out gym (two photos, 128 labels) these are 73.4% and 77.7%. It takes about 0.2 s per photo on the development Mac; **there is no iPhone figure**. Expect to correct holds. See [tools/cv/README.md](../tools/cv/README.md).
- The route and beta view is 2D only, so depth is not shown.
- Photos are treated as flat and front-on.

## Defects found while writing this

Found by reading the code, not by running it. "Changed" means the code is written. Changes 1 to 41 are in `77add65`, whose web check passed. None has been tested on an iPhone.

| # | Problem | State |
|---|---|---|
| 1 | Deleting the open climb left its draft, which saved it again | Changed, with a regression test |
| 2 | The permission text said photos stay on the device, but backups may include them | Reworded. Whether backups include them is not tested |
| 3 | The app said "Exported" before the share sheet opened | Now says "Export started" |
| 4 | Export data was discarded after 1 second | Now 60 seconds, with a test |
| 5 | A photo with no file type was refused | Now decoded, with a test |
| 6 | Phone users were told to attach a photo "from the toolbar" | Now points to the Choose photo button |
| 7 | `src/detect/detector.ts:122` used `gB[i11]` instead of `gB[i01]`, which skewed the wall color estimate | Changed by Gemini, with a regression test. The overall synthetic scores did not change; the effect on real photos is not measured |
| 8 | `docs/ARCHITECTURE.md` still planned to use Capacitor | Corrected |
| 9 | Opening the climb that was already open replaced unsaved edits with the older saved copy | Changed, with a regression test |
| 10 | Saving one climb hid the warning that another had not been saved | Changed, with a regression test |
| 11 | With storage nearly full, a draft could lose track of which photo it was made on | Changed, with a regression test |
| 12 | Loading a sample again replaced the saved copy of that sample, including any edits | Changed, with a regression test |
| 13 | If a draft could not be written, the next launch opened the older draft and saved it over the newer climb | Changed, with regression tests |
| 14 | After the last start or finish was removed, detection chose another one | Changed, with regression tests |
| 15 | A pending detection could bring back cleared holds, or use old wall settings | Changed, with regression tests |
| 16 | Importing a JSON file replaced the saved climb with the same ID, without asking | Changed: an import is always a new climb. With regression tests |
| 17 | Exports work only if WebKit writes the page's blob URLs as `blob:crux://app/...` | **Not verified.** A simulator test now checks it |
| 18 | If the saved climb could not be read at launch, an older draft could later be saved over it | Changed, with regression tests |
| 19 | A photo still loading when another climb was opened could erase that climb's holds | Changed, with regression tests |
| 20 | Edits made while the draft was being compared with the saved climb were lost if the app closed first | Changed, with a regression test |
| 21 | Dropping a photo with no file type was refused, though the file picker accepted it | Changed, with a regression test |
| 22 | Edits made during a pending or failed comparison were discarded on the next launch if the saved climb was newer | Changed: they are saved as a separate climb. With regression tests |
| 23 | Undo or redo back to another climb kept the wrong climber and avatar color, and autosave then stored them in that climb | Changed, with regression tests |
| 24 | Removing the last hold of a saved climb that never had a photo was not saved, so the hold came back on reopening | Changed, with a regression test |
| 25 | An edit made while the separate climb of change 22 was being written was lost if the app closed before that climb was written again | Changed: the draft and that climb store which edits they hold, and the next launch compares them. With a regression test |
| 26 | After a photo was replaced and saved, undo could put the new photo under the original holds if both had the same name and size | Changed: each undo state, draft and saved climb records which photo it is missing. With regression tests |
| 27 | Replacing a photo while the original was still loading meant undo could not bring the original back | Changed, with a regression test |
| 28 | If a save failed or was cut off and another climb was opened, closing the app lost the first climb's edits | Changed: they are stored separately until the library has them. With regression tests |
| 29 | After a relaunch, a draft could get the climber of another climb, or an older version of its own climber | Changed: the draft stores its climber, and a climber change counts as an edit. With regression tests |
| 30 | Beta playback in the studio ran on while another tab or the composer was open | Changed, with a regression test |
| 31 | Playback skipped ahead after the app came back from the background | Changed: it pauses, as posts do. With a regression test |
| 32 | Importing a route file that could not be read, such as one still in iCloud, gave no message | Changed, with a regression test |
| 33 | A damaged saved beta stopped the app at every launch, and stopped the climb from being posted | Changed: the climb opens and posts without it. With regression tests |
| 34 | An imported post could not be deleted by anyone | Changed, with a regression test |
| 35 | At 390 px, the button of a hold with a long label could cover the one that checks uncertain holds | Changed, with a test of the CSS only |
| 36 | In the hold list, Enter on a start or finish button also opened the hold, and Space did not open one | Changed, with a regression test |
| 37 | Importing a post file replaced a stored post with the same ID if the feed could not read that post | Changed: the stored post stays, and a message says so. With regression tests |
| 38 | An imported post with a very long author ID was stored but never shown | Changed: it is refused with a message. With a regression test |
| 39 | With "Which hold?" open, Delete in the details of the open hold removed that hold, not the highlighted one | Changed: the first press only closes the question. With a regression test |
| 40 | Some kinds of damage in a saved beta still stopped playback or posting | Changed: such a beta is left out and the climb stays. With regression tests |
| 41 | In the studio, a chosen move showed its starting pose, and reduced motion still allowed poses in between | Changed, with regression tests |

## Manual repros

For the two main changes of 2026-12-31, on a phone or in a simulator. **Not done.**

1. **Posted beta:** open a sample from Climbs. In Beta, tap Find beta, then Details, and choose the second beta. Post it, force quit and reopen. In the feed, tap View beta and step forward and back. The title, the moving limb, the marked hold and the figure change together, and planted hands and feet stay on their holds. Change your height under Climber and look again: the post is the same.
2. **Overlapping holds:** in Holds, outline a large hold around a small one and close its details. Tap the small one. "Which hold?" lists both. Slide between the rows: the photo highlights each, and nothing changes until you choose. Undo takes back one step.
3. **Delete with the question open:** long-press the large hold and choose it, so that its details are open. Tap the small hold. While "Which hold?" is open, tap Delete in the details. The question closes and both holds are still there.

## Simulator checks

Do these with the Mac offline. **None have been done.**

- [ ] The app loads, and a sample shows its photo and holds.
- [ ] Import a photo from the simulator's library.
- [ ] Add, move, resize, outline and delete a hold. Pinch with Option-drag.
- [ ] Save, quit, relaunch, and reopen the climb from Climbs. The photo and holds match.
- [ ] Find beta on both samples, then play, pause, step and scrub.
- [ ] Export with a photo. The share sheet opens with a `.crux.json` file that imports again.

## Physical iPhone checks

**Not done.** These need a signed build, which is outside this work. Record the iPhone model, iOS version and commit. Include the smallest and oldest iPhone available.

**Climb creation, on an iPhone 16**
- [ ] Detection time from choosing a 12 MP photo to seeing the holds. The goal is about 2 seconds at most.
- [ ] The detection worker starts under `crux://app`. In Safari's Web Inspector, `detectWorker` is listed as a worker, and the photo can be pinched while holds are being found.
- [ ] A tap on a missed hold adds it at once, and its outline follows. Note how often the outline is wrong.
- [ ] Take a photo and record a video with the camera from inside the app.
- [ ] A stored video plays from its blob in the Post step and on page 2 of the post, also after a relaunch.
- [ ] Pinch, two-finger pan, undo and redo work in Holds, Size, Beta and Post. Dragging and pinching the climber in Size does not move the photo.
- [ ] The photo takes at least 60% of the screen height in every step, and every control is easy to hit.
- [ ] Force quit in each step, reopen, and open the draft from Profile. It resumes at that step with its holds, size, beta and video.
- [ ] Make a second route on the same photo, then post the first. Only the posted one leaves Drafts.

**Photos and permissions**
- [ ] A HEIC photo from the camera roll opens, the right way up.
- [ ] 12 MP, 48 MP and panorama photos open without the app restarting. A file over 40 MB gives a clear message.
- [ ] Take Photo works.
- [ ] With camera access denied, the app stays usable, and works again after access is allowed in Settings.
- [ ] With photo access denied, the same. The iOS picker may never ask; note what happens.

**Videos**
- [ ] Record video opens the camera, asks for camera and microphone access, and saves a video with sound.
- [ ] With microphone access denied, the app stays usable.
- [ ] Choose video opens the library. HEVC, HDR and slow-motion videos save, show a thumbnail and play the right way up.
- [ ] A video of several hundred MB saves without the app restarting. One over 500 MB gives a clear message. Note the time taken.
- [ ] With storage nearly full, a clear message appears and the post keeps its text and earlier video.
- [ ] The video plays inside the post, not full screen. It starts muted, the sound button works, and note what the silent switch does.
- [ ] It pauses when swiped or scrolled away. Swiping between the pages never changes the tab.
- [ ] After a force quit and a phone restart, a posted video still plays.

**Layout and touch**
- [ ] Nothing sits under the notch, Dynamic Island or home indicator, in portrait and both landscape directions.
- [ ] Rotating during editing, playback and an open dialog loses nothing.
- [ ] Pinch and two-finger pan feel right on a crowded wall.
- [ ] A second finger during a hold drag puts the hold back and leaves no undo step.
- [ ] Focusing a text field does not leave the page zoomed or controls hidden by the keyboard.

**Saving**
- [ ] Edit, wait 2 seconds, force quit, reopen: the edit is there.
- [ ] Edit, then go home and force quit at once. Note what is lost.
- [ ] Saved climbs survive a phone restart and an app update.
- [ ] With storage nearly full, a failed save shows a warning and existing climbs still open.
- [ ] Delete a climb that is not open, then relaunch: it stays deleted. Repeat with the open climb.

**Offline and export**
- [ ] First launch and the whole flow work in airplane mode, including beta playback.
- [ ] Export with and without a photo to Files, then import both. Cancelling the share sheet is harmless.

**Beta**
- [ ] Record planning time on both samples and on a climb with 30 or more holds. The app is not closed by iOS during a long run.
- [ ] Lock the phone or switch apps while planning, then return.
- [ ] Playback is smooth, and the climber and controls are visible together.
- [ ] Play in the studio, go home for a minute and return: it is paused where it was. Repeat with an open post.
- [ ] Tap a small hold inside a volume. "Which hold?" fits on the screen, and each choice highlights the right hold.
- [ ] Post the second beta, force quit, reopen, and step through it. The figure stays on the holds, also after rotating the phone.
- [ ] Note heat and battery use after 15 minutes.

## Remaining App Store work

None of this is started. Check Apple's current rules when submitting.

- [ ] **Signing:** a developer account, team and distribution profile.
- [x] **Bundle ID:** set to `com.gshep.crux`. Do not change it, or saved climbs are lost.
- [ ] **Icons:** there is no asset catalog or app icon. The launch screen is blank.
- [ ] **Privacy manifest:** there is no `PrivacyInfo.xcprivacy`. Decide what it must declare.
- [ ] **Privacy labels:** the code sends no data to a server and has no analytics, which points to "Data Not Collected". Confirm against the final build.
- [ ] **Privacy policy URL:** it must cover photos, body measurements, exports, backups and deletion.
- [ ] **Support URL** and contact details.
- [ ] **Review details:** description, screenshots, category, age rating, export compliance answer, and review notes. Say that beta is an estimate and not safety advice.
- [ ] **Review risk:** Apple can reject apps that are little more than a website. Point to offline use, the camera and on-device planning.
- [ ] **Release build:** archive, then test through TestFlight before submitting.
