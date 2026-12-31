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
