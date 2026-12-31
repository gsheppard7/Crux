# Movement model: evidence and estimates

What the planner's movement model rests on, and what is only tuned. It ranks sequences. It does not show that a move is possible or safe.

## What the studies say

Neither page could be opened while this was written. The table repeats only what the project brief states about them, so read both before relying on more.

| Source | As stated in the brief |
|---|---|
| [PMC6527913](https://pmc.ncbi.nlm.nih.gov/articles/PMC6527913/) | A review. It covers climbers shifting load before they release a limb |
| [PubMed 17936389](https://pubmed.ncbi.nlm.nih.gov/17936389/) | Climbers use different center-of-mass strategies |

Neither source gives Crux a number. Every constant below is ours.

## What Crux does with that

| Idea | In Crux | Basis |
|---|---|---|
| Weight moves before a limb lets go | `prepareRelease` moves the hips, with all contacts kept, to where the other three carry best. Poor support then costs more | The review, for the principle. The method is an approximation |
| There is no single right body position | The search compares several stances and returns up to three betas | The second study, for the principle |
| A hold needs room for the hand and has to face the pull | Narrow holds and off-direction pulls cost more | Assumption |
| Feet and hands need different holds | Weak footholds cost more | Assumption |
| Hands tire on hard moves and recover on easy ones | Per-hand fatigue from 0 to 1 | Assumption |

## Tuned constants

| Constant | Value | Where |
|---|---|---|
| Strain that costs nothing, and price above it | 0.65, 2 per unit | `PRICE` in `search.ts` |
| Narrow hold, off-direction pull, weak foothold | 1, 0.8, 0.8 | `PRICE` in `search.ts` |
| Width a hand needs | 8 cm | `grip.ts` |
| Effort a hand can sustain | 40% of capacity | `FATIGUE` in `grip.ts` |
| Fatigue gained, recovered | 0.35, 0.25 per unit of effort | `FATIGUE` in `grip.ts` |
| Extra effort when spent | 25% | `FATIGUE` in `grip.ts` |
| Hips to the side of the standing foot | free to 10 cm, no support left at 60 cm | `body.ts` |

## How a move is drawn

The figure in the studio and in posts goes through these phases. Only the first rests on the review, and only for the principle. The rest are assumptions about what looks like climbing.

| Phase | In `src/avatar/skeleton.ts` |
|---|---|
| Shift | Hips move to the planner's pose for the release, with every limb planted. Plans without that pose shift up to 10 cm toward the standing foot, or the middle of what stays on |
| Release and reach | The limb leaves once the shift is done. It swings 4.5 to 14 cm off the straight line, along the wall. A deadpoint starts from the hips, and the hand follows later and faster |
| Contact and settle | The limb lands while the hips still have some way to go |

- **Joint limits:** elbows and knees fold by at most 150° and never bend backward. If a hold is right beside a shoulder or hip, that joint is drawn farther from the wall. Upper arms and thighs point at most 80° away from the wall. That follows from the fold limit and is checked by tests, not enforced. All of these are loose and are not measured ranges.
- **Reach:** no limb is drawn longer than it is. If moving toward the next position would pull a hand or foot off its hold before it lets go, the body waits until the release. If a planned deadpoint is caught past the reach, the hand stops short of the hold and the limb stays marked as overstretched, while the others stay on theirs.
- **Pace:** 0.8 to 3.5 seconds per move, from distance, kind, effort and hip shift (`src/avatar/timing.ts`). Posts store the same times.
- **Comparison:** `npm run measure:motion` prints contact drift, support at release, overstretched frames, joint jumps and times for all movement fixtures. "Before" is a frozen copy of the earlier motion in `src/test/motionBefore.ts`. On `7841193` all 20 fixtures were solved and within the limits of the test at that time, and the V4 alternatives moved a joint by at most 6.6–6.8 cm per frame. The test has since become stricter and has not been run again. The full table is not recorded.

## Limits of the model

- Loads are quasi-static. Momentum, swing and timing are not simulated.
- Friction, hold depth and incut come from the hold type, not from the photo. Volumes get assumed faces.
- Fatigue counts moves, not seconds, and never rules a move out.
- The search keeps one path to each position, the cheapest so far, so it can miss a costlier path that arrives fresher.
- If the movement model finds no sequence, the earlier ranking tries. Such a beta is marked low confidence.

## Weight and age

Neither is used or asked for. Strength is entered as a share of body weight, so weight would count twice. Age adds nothing that the strength inputs do not already say. Older profiles that have both still load.

## Baseline comparison

`npm run measure:planner` prints solved or not, cost, effort, support at release, reach violations, expanded positions, time and sequence for every fixture. "Before" is the current code with the movement terms off (`movement: false`), not an old commit. No figures are recorded here yet.

## Needs real climbers

1. Whether the hip shift shown is the one they make, on slab, vertical and steep walls.
2. Whether the step named as hardest is the hardest.
3. Whether tiredness builds and recovers at about this rate.
4. Whether the preferred sequence is one they would choose, across body sizes and levels.
5. How well hold types stand in for real friction, above all on slopers and volumes.
6. Whether the drawn order is theirs: hips first, then the release, contact, and settling. Film slab, steep, traverse, high step and deadpoint moves from straight behind.
7. How long such moves take, for easy and hard ones and for climbers of different levels.
8. Which way hands and feet swing around the body, and by how much.
9. Whether the most folded and most turned poses are ones that stiff and flexible climbers can get into.
