# Crux route file format (schema version 3)

A route is a single JSON document, conventionally saved as `*.crux.json`. The
authoritative definition is the Zod schema in `src/model/schema.ts`. Import goes
through `parseRouteJson()` in `src/model/serialize.ts`, which checks the
structure first, then the meaning, and returns readable errors.

Examples: `fixtures/minimal-route.crux.json` (version 1) and `fixtures/minimal-route-v2.crux.json` (version 2). Both are upgraded when opened.

## Versioning

| Field           | Value          | Notes |
|-----------------|----------------|-------|
| `format`        | `"crux.route"` | Identifies the file type. Anything else is rejected. |
| `schemaVersion` | `3`            | Integer. Older versions are upgraded by the step functions in `MIGRATIONS` (`serialize.ts`). Newer versions are rejected with an "update Crux" message rather than being half-loaded. |

| Version | Change | Migration from the one before |
|---|---|---|
| 1 | First version | |
| 2 | `session` | `session: null` |
| 3 | `climber` scale source; optional `video`, `studio`, `dismissed`, and on holds `detected` and `undecided` | Nothing is changed. A missing field means there is none, so an older climb is not taken for a draft. The version was raised because older apps reject the new scale source. |

Rules for changing the schema:

- **Additive, optional fields** that have a `.default()` in Zod do not need a version bump.
- **Renames, removals, or changes in meaning** do need one. Bump `ROUTE_SCHEMA_VERSION`, add `MIGRATIONS[n] = (raw) => …` that converts the vN object to v(N+1), and add a fixture plus a test for the old version.

## Coordinate systems

```
 normalized (stored)        image px              screen px (editor only)
 (0,0)──────► u            (0,0)──────► x          ViewTransform:
   │                         │                      screen = image·scale + offset
   ▼ v       (1,1)           ▼ y      (W,H)

 wall-local (meters)                   world (meters)
   ▲ y (up the wall surface)            y up, +z toward the viewer,
   │                                    x centred on the wall,
   └──► x      z = out of the wall      wall pivots about its base line
 (0,0) = bottom-left of the photo
```

- **Normalized `(u, v)`** is what gets stored. `u = x_px / image.width` and `v = y_px / image.height`, both in [0,1] with the origin at the top-left. Because coordinates are resolution-independent, downscaling the photo, resizing the window, zooming, or exporting without the photo never moves a hold.
- **Hold `radius`** is a fraction of the **image width**, so the radius in pixels is `radius · image.width`.
- **Screen** coordinates exist only in the editor. The view state is `{ zoom, center }`, where zoom is relative to "fit" and center is in image pixels, so a window resize keeps the same part of the photo centred.
- **Wall-local meters** use `x = u · W · mpp` and `y = (floorV − v) · H · mpp`, with `z` as protrusion from the wall surface. `mpp` is `wall.metersPerPixel`. `floorV` defaults to `1` (photo bottom) when unset. Prefer `wallFrame()` over calling `normalizedToWall` directly.
- **World** coordinates come from `wallToWorld(p, angleDeg, wallWidth, baseY)`, which is a rotation about the x-axis by the wall angle followed by a lift of `baseY`. The test suite checks this against three.js's own `Euler` rotation.

### Assumptions (these are not measurements)

1. The photo is roughly frontal to a **single planar** wall panel. Perspective and lens distortion are ignored.
2. The floor / mat line (`wall.floorV`) is the wall's height origin; when unset, the photo bottom is used.
3. Scale is uniform across the photo. Until the user calibrates it (`scaleSource: "default"`), the photo is assumed to span 4.5 m of wall height.
4. `depthCm`, `facingDeg`, `difficulty`, and `type` are **user estimates** (or low-confidence detector guesses). A single RGB photo cannot reliably provide them.

## `Route`

| Field | Type | Description |
|---|---|---|
| `format` | `"crux.route"` | |
| `schemaVersion` | `3` | |
| `session` | object or `null` | Optional saved climber profile, avatar color, and beta plan (`planBeta` output). The plan is not validated on import. The studio leaves out one it cannot show. A plan with a stamp from before `v3` opens as outdated. `weightKg` and `ageYears` in the profile are optional and not used. |
| `id` | string | Stable route id. Importing a file gives the route a new one, so it never replaces a saved climb. |
| `name` | string ≤ 120 | |
| `grade` | string ≤ 20 | Free text (`"V4"`, `"6B+"`). Defaults to `""`. |
| `notes` | string ≤ 5000 | Defaults to `""`. |
| `createdAt`, `updatedAt` | ISO-8601 string | `updatedAt` is stamped on export. |
| `image.name` | string | Original file name. |
| `image.width`, `image.height` | positive int | Pixel size that the normalized coordinates refer to. |
| `image.dataUrl` | `data:image/…` or `null` | Embedded photo (JPEG, re-encoded with EXIF/GPS stripped). `null` means it was exported without the photo, and the user can re-attach it. |
| `image.signature` | string, optional | Only when `dataUrl` is `null`: the name, size and content hash of the photo that was left out, so another photo with the same name is not put under its holds. Empty means that no stored photo is the right one. Missing means not known, so older files need no migration. |
| `wall.angleDeg` | number in [−45, 90] | 0 = vertical, + = overhang, − = slab, 90 = roof. |
| `wall.metersPerPixel` | number > 0 | Real-world scale. |
| `wall.scaleSource` | `"default" \| "wall-width" \| "reference-hold" \| "floor-height" \| "climber"` | How the scale was obtained. `climber`: the user sized a figure on the photo, and the climber's height gives the scale. |
| `wall.floorV` | number in [0,1] or `null` | Normalized v of the floor / mat line. `null` = use photo bottom. |
| `footRule` | `"open" \| "route-only"` | Whether any wall hold can be used for feet, or only route holds ("feet follow hands"). |
| `holds` | `Hold[]` | Every annotated hold, whether or not it is on the route. |
| `startHoldIds` | string[] | Start holds. Each must reference an existing hold with `inRoute: true`. |
| `finishHoldIds` | string[] | Finish holds, with the same rules. |
| `startEdited`, `finishEdited` | boolean, optional | `true` once the user has changed that list by hand, even to empty. Detection then keeps the choice instead of suggesting another. Missing means not edited, so older files need no migration. |
| `dismissed` | `{u, v, radius}[]`, optional | Places of detected holds the user deleted. Detection does not add a hold of about that size there again. Clearing all holds empties it. |
| `video` | `VideoRef` or `null`, optional | The user's video of the climb. On this device only. |
| `studio` | object, optional | Where the climb is in the studio. On this device only. |

### On this device only

`serializeRoute` leaves `video` and `studio` out of exported files, because a video Blob does not travel with the file. Drafts and the library keep them with `keepLocal: true`. Neither they nor `dismissed` change `planStamp`, so they never make a beta outdated.

| Field | Type | Description |
|---|---|---|
| `video.id` | string | Key of the Blob in IndexedDB. The video itself is never in the route. |
| `video.name`, `video.type` | string | File name and MIME type. |
| `video.size` | number | Bytes. |
| `video.durationS`, `video.width`, `video.height` | number or `null` | Seconds and pixels. `null` means unknown. |
| `studio.step` | `"holds" \| "size" \| "beta" \| "post"` | The step to resume at. |
| `studio.sizeSet` | boolean | The user has set or accepted the wall scale. |
| `studio.figure` | `{u, v}` or `null` | Where the climber figure stands. Values outside [0,1] are clamped when read. |
| `studio.postId` | string or `null` | The post made from this climb. Copies start with `null`. |

A climb with `studio` and no `postId` is a **draft**. Undo leaves the video, step and post as they are.

| Field | Type | Description |
|---|---|---|
| `id` | string | Unique within the route. |
| `label` | string ≤ 40 | Display label. Auto-numbered on creation. |
| `u`, `v` | number in [0,1] | Normalized centre. |
| `radius` | number in (0, 0.5] | Fraction of image width. |
| `type` | `jug \| crimp \| edge \| sloper \| pinch \| pocket \| undercling \| sidepull \| volume \| foot-chip \| unknown` | |
| `facingDeg` | number in [0,360) or `null` | Direction the usable surface faces, measured clockwise from up: 0 is a down-pull, 90 faces right, 180 is an undercling, 270 faces left. `null` means unknown. |
| `inRoute` | boolean | Whether the hold is part of this problem. Other wall holds can be annotated as `false`. |
| `allowHand`, `allowFoot` | boolean | Which limbs the planner may place on the hold. |
| `difficulty` | int 1–5 or `null` | Subjective grip quality, from 1 (good) to 5 (poor). |
| `depthCm` | number in [0,200] or `null` | Estimated protrusion. `null` means unknown. |
| `confidence` | number in [0,1] | Confidence in the annotation. Manual annotations default to 1. |
| `source` | `manual \| sample \| model` | `model` = auto-detect suggestions (low confidence; replaceable). |
| `color` | `#rrggbb` or `null` | Dominant hold color from the photo / detector. |
| `note` | string ≤ 500 | Defaults to `""`. |
| `patches` | array or `null` | Optional contact spots (`hand`, `foot-edge`, `smear`, `heel`, `toe`) with a wall-frame offset, unit normal, cone angle, and width. `null` means the planner derives them from type, facing, radius, and depth. Normals and cones are estimates, not measured friction. |
| `detected` | boolean, optional | `true` on a hold that detection found and the user then corrected, which makes its `source` `manual`. Deleting it still counts as dismissing a detection. |
| `undecided` | boolean, optional | `true` on a `manual` or `sample` hold carried into another route of the same photo, until the user changes it there. A color choice or detection may still set its `inRoute`. |

## Several routes of one photo

Each route is its own climb. Routes belong together when their photos have the same signature (`photoSignature` in `src/model/photo.ts`).

| Function | Result |
|---|---|
| `newRouteFromPhoto(route)` in `src/model/route.ts` | New draft: same photo, wall and holds, none of them in the route. No start, finish, beta, video, name or grade. |
| `chooseRouteHolds(route, ids)` in `src/model/route.ts` | Sets the route for a color choice. Holds the user placed or corrected do not change. |
| `duplicateRoute(route)` in `src/planner/stamp.ts` | Copy with its holds, colors and beta, without the video. |
| `listRoutesForPhoto(signature)` in `src/lib/library.ts` | The saved routes of a photo, oldest first. |

## Library storage

The climb library is the IndexedDB database `crux`, version 2 (`src/lib/library.ts`).

| Store | Key | Value |
|---|---|---|
| `climbs` | climb ID | `ClimbMeta` for lists: name, thumbnail, photo signature, and for drafts the step, post and progress. Indexed by `imageSignature`. |
| `climbData` | climb ID | Route JSON with `dataUrl: null` and `image.signature` |
| `photos` | photo signature | `{name, width, height, dataUrl}`, once per photo |

- Loading a climb puts its photo back, so the rest of the app always sees a complete route.
- A climb and its photo are written in one transaction. If that fails, the old version of both stays.
- Deleting a climb, or replacing its photo, deletes the photo only if no other climb uses it.
- Climbs saved by database version 1 have their photo inside the JSON. They open as they are, and the photo moves to `photos` when the climb is next saved.
- If another tab blocks the upgrade, library calls fail with a message and nothing is changed.

## Semantic checks (`validateRoute`)

- **Errors** block import: duplicate hold ids, start/finish ids that point at missing holds, duplicate entries in the start/finish lists, and start/finish holds that are not `inRoute`.
- **Warnings** appear in the Checks panel: no start or finish, more than 2 hand-start holds, more than 2 finish holds, a finish hold that doesn't allow hands, a hold allowing neither hands nor feet, a hold that is both start and finish, and "feet follow hands" with no route footholds.
- **Info** notes: the scale is uncalibrated, or the route has no holds yet.
