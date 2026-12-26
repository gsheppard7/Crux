# iPhone app

A small Swift app that shows the existing web app from files inside the app bundle. There is no server and no account. It is unsigned, not on TestFlight, and has not been tested on an iPhone.

## Status

Written 2026-12-26 on top of commit `cd3bebe`. The author had file tools only, so everything below comes from reading the code. **No command in this table has a recorded run.** Fill in the outcome, date, commit and Xcode version when one is run.

| Level | What it shows | State |
|---|---|---|
| Web check | Types, lint, tests and web build pass | **Not recorded** |
| Compiled | Swift compiles and the web files are in the app | **Not recorded** |
| Run in simulator | The app works in a simulated iPhone | **Not done** |
| Tested on a physical iPhone | Touch, camera, memory and speed are acceptable | **Not done** |

Each level needs its own evidence. A successful compile does not show that the app runs, and a simulator does not show how a phone behaves.

| # | Command, from the repo root | Expected | Outcome |
|---|---|---|---|
| 1 | `npm ci --ignore-scripts --no-audit --no-fund` | Installs the locked packages | Not recorded |
| 2 | `npm run check` | Passes | Not recorded |
| 3 | `xcodebuild -list -project ios/Crux.xcodeproj` | Lists the `Crux` scheme | Not recorded |
| 4 | The simulator build below | `BUILD SUCCEEDED` | Not recorded |
| 5 | `diff -r dist ios/build/Build/Products/Debug-iphonesimulator/Crux.app/web` | No output: the app holds the current `dist` | Not recorded |
| 6 | `grep -rEoh "https?://[A-Za-z0-9./_-]+" dist \| sort -u` | Only namespaces, license and documentation links; nothing the app loads | Not recorded |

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
xcrun simctl launch booted com.example.crux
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
- The page sets `viewport-fit=cover` and handles safe areas in CSS (`src/index.css`). The host adds no insets of its own.
- If the web process stops, a retry screen reloads the page.

## Storage and deletion

Everything is in the web view's persistent storage, inside the app's own container.

| Data | Where |
|---|---|
| Saved climbs: photo, holds, climber profile, last beta, thumbnail | IndexedDB database `crux` |
| Current draft, with its photo if it fits | localStorage `crux:draft:v1` |
| Which photo a draft left out | localStorage `crux:draft-photo:v1` |
| Climber profile: name, height, wingspan, weight, age, strength | localStorage `crux:climber:v1` |
| Avatar color | localStorage `crux:avatar-color:v1` |

- **Saving:** the draft is saved 0.4 s after a change and the climb after 1.2 s. Both are also saved when the app goes to the background, but iOS can stop the app before the climb is written.
- **Deleting a climb:** Climbs > Delete removes it at once, with no confirmation. If that climb is still open, the draft remains and the climb comes back; see defect 1.
- **Deleting everything:** delete the app. There is no "erase all data" control. Exported files and device backups are not affected.
- **Backups:** the app does not exclude its storage from iPhone backups, so climbs and photos may be included in them. Not tested.

## Photos

- The user picks each photo. The app does not scan the library. Take Photo should appear in the iOS picker; not tested.
- Files over 40 MB are refused. Others are scaled to at most 2400 px on the long edge and re-encoded as JPEG, which drops metadata such as GPS location. The file name is kept.
- HEIC depends on iOS converting or decoding the file. Not tested.
- Detection and planning run on the phone. No photo is uploaded.
- **Exports contain personal data.** "Export without photo" still includes the climber's name, height, weight, age and strength settings, plus the photo's file name.

## Known limits

- Planning freezes the screen for up to about 8 seconds, its time limit (C-006). It ran for 1.7 s on the samples on the development Mac; there is no iPhone figure. If a slower phone reaches the limit, it can return a different beta from the Mac.
- Beta is an estimate. It does not show that a move is safe or possible.
- Detection has no new real-photo measurements since the route grouping change. Expect to correct holds.
- The 3D view does not show the climber.
- Photos are treated as flat and front-on.

## Defects found while writing this

Found by reading the code, not by running it. None are fixed here.

| # | Where | Problem |
|---|---|---|
| 1 | `src/App.tsx:125`, `src/components/LibraryModal.tsx:117` | Deleting the open climb does not clear the draft. The climb is saved again after the next edit, or about a second after relaunch. **Fix before making any deletion promise.** |
| 2 | `ios/Crux/Info.plist:26`, `:28` | Says photos stay on the device unless exported, but device backups may include them. Check, then reword or exclude the data. |
| 3 | `src/App.tsx:251` | Says "Exported" before the share sheet opens, and even if the export fails or is cancelled. |
| 4 | `src/lib/imageFile.ts:59` | Discards the export data after 1 second. A large export might fail if iOS is slow to read it. |
| 5 | `src/lib/imageFile.ts:22` | Refuses a photo if iOS gives no file type. |
| 6 | `src/components/EditorCanvas.tsx:600` | Tells phone users to attach a photo "from the toolbar", which phones do not have. |
| 7 | `src/detect/detector.ts:122` | Uses `gB[i11]` where `gB[i01]` looks intended, which skews the wall color estimate. Sent to Gemini in [TASKS.md](../TASKS.md). |
| 8 | `docs/ARCHITECTURE.md:41` | Still plans to use Capacitor. The host is plain Swift. |

## Simulator checks

Do these with the Mac offline. **None have been done.**

- [ ] The app and the 3D view load.
- [ ] Import a photo from the simulator's library.
- [ ] Add, move, resize, outline and delete a hold. Pinch with Option-drag.
- [ ] Save, quit, relaunch, and reopen the climb from Climbs. The photo and holds match.
- [ ] Find beta on both samples, then play, pause, step and scrub.
- [ ] Export with a photo. The share sheet opens with a `.crux.json` file that imports again.

## Physical iPhone checks

**Not done.** These need a signed build, which is outside this work. Record the iPhone model, iOS version and commit. Include the smallest and oldest iPhone available.

**Photos and permissions**
- [ ] A HEIC photo from the camera roll opens, the right way up.
- [ ] 12 MP, 48 MP and panorama photos open without the app restarting. A file over 40 MB gives a clear message.
- [ ] Take Photo works.
- [ ] With camera access denied, the app stays usable, and works again after access is allowed in Settings.
- [ ] With photo access denied, the same. The iOS picker may never ask; note what happens.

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
- [ ] Delete a climb that is not open, then relaunch: it stays deleted. Repeat with the open climb (defect 1).

**Offline and export**
- [ ] First launch and the whole flow work in airplane mode, including the 3D view.
- [ ] Export with and without a photo to Files, then import both. Cancelling the share sheet is harmless.

**Beta**
- [ ] Record planning time on both samples and on a climb with 30 or more holds. The app is not closed by iOS during a long run.
- [ ] Lock the phone or switch apps while planning, then return.
- [ ] Playback is smooth, and the climber and controls are visible together.
- [ ] Note heat and battery use after 15 minutes.

## Remaining App Store work

None of this is started. Check Apple's current rules when submitting.

- [ ] **Signing:** a developer account, team and distribution profile.
- [ ] **Bundle ID:** replace the placeholder `com.example.crux` before anyone saves climbs they want to keep.
- [ ] **Icons:** there is no asset catalog or app icon. The launch screen is blank.
- [ ] **Privacy manifest:** there is no `PrivacyInfo.xcprivacy`. Decide what it must declare.
- [ ] **Privacy labels:** the code sends no data to a server and has no analytics, which points to "Data Not Collected". Confirm against the final build.
- [ ] **Privacy policy URL:** it must cover photos, body measurements, exports, backups and deletion.
- [ ] **Support URL** and contact details.
- [ ] **Review details:** description, screenshots, category, age rating, export compliance answer, and review notes. Say that beta is an estimate and not safety advice.
- [ ] **Review risk:** Apple can reject apps that are little more than a website. Point to offline use, the camera and on-device planning.
- [ ] **Release build:** archive, then test through TestFlight before submitting.
