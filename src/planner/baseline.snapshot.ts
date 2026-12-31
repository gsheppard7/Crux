/**
 * Machine-local timings from the planner before contact patches and stances,
 * captured on this machine while developing the realism work. Not a pass/fail
 * oracle: later runs only have to stay inside the interactive budget.
 */
export const PRE_CHANGE_BASELINE: { name: string; ok: boolean; ms: number; expanded: number }[] = [
  { name: 'vertical', ok: true, ms: 166, expanded: 343 },
  { name: 'slab', ok: true, ms: 121, expanded: 343 },
  { name: 'overhang-30', ok: true, ms: 139, expanded: 340 },
  { name: 'sidepull-cluster', ok: true, ms: 21, expanded: 75 },
  { name: 'sloper-high', ok: false, ms: 12, expanded: 49 },
  { name: 'volume', ok: false, ms: 10, expanded: 36 },
]

/**
 * The V4 sample as recorded under C-004 in tasks/CLAUDE_TASKS.md, for the
 * default climber. movement.test.ts prints it beside the rerun baseline, as a
 * check that `movement: false` still ranks like that planner. It is printed and
 * not asserted, because the sample or planner may have changed since.
 */
export const C004_V4 = { cost: 54.4, effort: 1.18, moves: 13 }
