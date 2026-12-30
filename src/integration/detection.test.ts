import { describe, expect, it } from 'vitest'
import {
  COLOR_NAMES,
  DetectionResultSchema,
  type ColorName,
  type DetectionResult,
  type DetectRequest,
  type HoldDetector,
  type RouteProposal,
} from '../contracts/detection'
import { hexToRgb, matchesNamedColor, NAMED_COLORS, rgbToLab, type Lab, type NamedColorName } from '../detect/color'
import { buildSyntheticFixtures } from '../detect/fixtures/synthetic'
import { legacyClassicalDetector } from '../detect/legacyDetector'
import { evaluatePhoto, type HoldLabel, type PhotoLabel } from '../detect/metrics'
import { routeColorDistance } from '../detect/routes'
import { createImageData } from '../detect/segment'
import { defaultMetersPerPixel } from '../model/coords'
import { MAX_HOLD_RADIUS } from '../model/route'
import type { Hold } from '../model/schema'
import { classicalDetector } from './classicalDetector'
import { detectionToHolds } from './detectionToHolds'
import { runDetector } from './runDetector'

type Rgb = { r: number; g: number; b: number }
const PINK = { r: 236, g: 72, b: 153 }
const BLUE = { r: 59, g: 130, b: 246 }

/** Beige wall, dark mat, pink holds of several shapes and sizes, two blue ones. */
function wallPhoto(): ImageData {
  const W = 480
  const H = 640
  const img = createImageData(W, H, { r: 210, g: 195, b: 175 })
  const paint = (test: (x: number, y: number) => boolean, c: Rgb) => {
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) {
        if (!test(x, y)) continue
        const i = (y * W + x) * 4
        img.data[i] = c.r
        img.data[i + 1] = c.g
        img.data[i + 2] = c.b
      }
  }
  const ellipse = (cx: number, cy: number, rx: number, ry: number, c: Rgb) =>
    paint((x, y) => ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 <= 1, c)
  paint((_x, y) => y >= H * 0.85, { r: 35, g: 38, b: 42 })
  ellipse(150, 430, 20, 16, PINK)
  ellipse(260, 400, 34, 9, PINK)
  ellipse(200, 290, 9, 28, PINK)
  ellipse(330, 210, 45, 40, PINK)
  ellipse(240, 90, 24, 20, PINK)
  ellipse(300, 480, 5, 5, PINK)
  ellipse(90, 200, 16, 14, BLUE)
  ellipse(400, 330, 22, 12, BLUE)
  return img
}

const valid = (): DetectionResult => ({
  detectorId: 'fake',
  holds: ['a', 'b'].map((id, i) => ({
    id,
    center: { u: 0.5, v: 0.2 + 0.5 * i },
    radius: 0.02,
    outline: null,
    color: null,
    score: 0.9,
    types: [{ type: 'jug' as const, p: 0.7 }],
    facing: null,
    usage: { hand: true, foot: true },
  })),
  routes: [{ id: 'r', color: null, holdIds: ['a', 'b'], startIds: ['b'], finishIds: ['a'], confidence: 0.8 }],
  wall: { floorV: null, angleDeg: null, metersPerPixel: null, homography: null },
  warnings: [],
  ms: 1,
})

describe('detection contract', () => {
  it('accepts a valid result and rejects broken references', () => {
    expect(DetectionResultSchema.safeParse(valid()).success).toBe(true)
    const missing = valid()
    missing.routes[0].holdIds.push('ghost')
    expect(DetectionResultSchema.safeParse(missing).success).toBe(false)
    const outside = valid()
    outside.routes[0].holdIds = ['a']
    expect(DetectionResultSchema.safeParse(outside).success).toBe(false)
    const twice = valid()
    twice.holds[1].id = 'a'
    expect(DetectionResultSchema.safeParse(twice).success).toBe(false)
  })

  it('names the same colors as the picker', () => {
    expect([...COLOR_NAMES].sort()).toEqual(NAMED_COLORS.map((c) => c.name).sort())
  })

  it('refuses invalid output from a detector', async () => {
    const bad: HoldDetector = { id: 'bad', detect: async () => ({ ...valid(), holds: [] }) }
    await expect(runDetector(bad, wallPhoto(), { color: 'pink' })).rejects.toThrow(/"bad" returned an invalid result/)
  })
})

describe('detection to holds', () => {
  const twoRoutes = (): DetectionResult => {
    const result = valid()
    result.holds.push({ ...result.holds[0], id: 'c', center: { u: 0.9, v: 0.3 } }, { ...result.holds[0], id: 'd', center: { u: 0.8, v: 0.6 } })
    result.routes.push({ id: 'r2', color: null, holdIds: ['c', 'd'], startIds: ['d'], finishIds: ['c'], confidence: 0.6 })
    return result
  }
  const at = (holds: Hold[], ids: string[]) => ids.map((id) => holds.find((h) => h.id === id)?.u)

  it('uses the chosen proposal for membership, start and finish', () => {
    const { holds, startHoldIds, finishHoldIds } = detectionToHolds(twoRoutes(), 1)
    expect(holds.map((h) => h.inRoute)).toEqual([false, false, true, true])
    expect(at(holds, startHoldIds)).toEqual([0.8])
    expect(at(holds, finishHoldIds)).toEqual([0.9])
  })

  it('can leave out holds outside the chosen proposal', () => {
    const { holds, startHoldIds, finishHoldIds } = detectionToHolds(twoRoutes(), 1, false)
    expect(holds.map((h) => [h.u, h.label])).toEqual([[0.9, '1'], [0.8, '2']])
    expect(at(holds, startHoldIds)).toEqual([0.8])
    expect(at(holds, finishHoldIds)).toEqual([0.9])
  })
})

describe('app detector', () => {
  const isColor = (name: NamedColorName) => (item: { color: string | null }) => item.color !== null && matchesNamedColor(hexToRgb(item.color), name)

  it('proposes routes of every color when none is requested', async () => {
    const result = await runDetector(classicalDetector, wallPhoto(), { color: null })
    expect(result.detectorId).toBe('classical-v1')
    expect(result.routes.some(isColor('pink'))).toBe(true)
    expect(result.routes.some(isColor('blue'))).toBe(true)
  })

  it.each([
    ['named color', { color: 'pink' as const }, isColor('pink')],
    ['eyedropper', { color: { rgb: BLUE, tolerance: 18 } }, isColor('blue')],
  ])('limits holds and routes to the requested color: %s', async (_name, request, matches) => {
    const result = await runDetector(classicalDetector, wallPhoto(), request)
    expect(result.routes.length).toBeGreaterThan(0)
    expect(result.holds.every(matches)).toBe(true)
  })

  it('adds other holds without proposing routes of other colors', async () => {
    const only = await runDetector(classicalDetector, wallPhoto(), { color: 'pink' })
    const withOthers = await runDetector(classicalDetector, wallPhoto(), { color: 'pink', includeOtherColors: true })
    expect(withOthers.routes).toEqual(only.routes)
    expect(withOthers.holds.length).toBeGreaterThan(only.holds.length)
    expect(withOthers.holds.every((h) => h.radius <= MAX_HOLD_RADIUS)).toBe(true)
  })

  it('passes the requested color on, so a faint chip of that color is found', async () => {
    // The same picture as in src/detect/detector.test.ts: a blue hold, and a pink chip that a search for every color misses.
    const image = createImageData(480, 600, { r: 204, g: 127, b: 165 })
    for (let y = 120; y < 124; y++) for (let x = 110; x < 114; x++) image.data.set([215, 140, 175, 255], (y * 480 + x) * 4)
    for (let y = 326; y <= 364; y++) {
      for (let x = 176; x <= 224; x++) {
        if (((x - 200) / 24) ** 2 + ((y - 345) / 19) ** 2 <= 1) image.data.set([40, 100, 225, 255], (y * 480 + x) * 4)
      }
    }
    const chip = (r: DetectionResult) => r.holds.filter((h) => Math.abs(h.center.u - 112 / 480) < 0.01 && Math.abs(h.center.v - 122 / 600) < 0.01)
    expect(chip(await runDetector(classicalDetector, image, { color: null, includeOtherColors: true }))).toHaveLength(0)
    expect(chip(await runDetector(classicalDetector, image, { color: 'pink' }))).toHaveLength(1)
    expect(chip(await runDetector(classicalDetector, image, { color: 'pink', includeOtherColors: true }))).toHaveLength(1)
  })

  it('finds nothing for a color that is not on the wall', async () => {
    const result = await runDetector(classicalDetector, wallPhoto(), { color: 'green' })
    expect(result.holds).toEqual([])
    expect(result.routes).toEqual([])
  })
})

/**
 * The app's detector against the color detector it replaced (classical-v0), on
 * the synthetic fixtures and with the request the panel sends. These images are
 * drawn, so the numbers say nothing about accuracy on real photos.
 */
describe('app detector compared with the one it replaced', () => {
  type Mode = 'color filter' | 'color filter + others' | 'any color'
  const MODES: Mode[] = ['color filter', 'color filter + others', 'any color']

  /** Score what the mode was asked for: with a color, only routes of that color. */
  function labelsFor(photo: PhotoLabel, mode: Mode): PhotoLabel {
    const { targetColor } = photo
    if (typeof targetColor !== 'string') throw new Error(`${photo.id} needs a named target color`)
    if (mode === 'any color') return photo
    const isTarget = (h: HoldLabel) => h.color !== null && matchesNamedColor(hexToRgb(h.color), targetColor)
    if (mode === 'color filter') return { ...photo, holds: photo.holds.filter(isTarget) }
    return { ...photo, holds: photo.holds.map((h) => (isTarget(h) ? h : { ...h, routeId: null, isStart: false, isFinish: false })) }
  }

  it('does not count correctly excluded colors as misses when one color was requested', () => {
    const { photo } = buildSyntheticFixtures().find((f) => f.photo.id === 'syn-ambig-similar-hues')!
    const red = photo.holds.filter((h) => h.routeId === 'r-red')
    const ids = (holds: HoldLabel[]) => holds.map((h) => h.id)
    // Exactly what was asked for: every red hold, and nothing orange or pink.
    const perfect: DetectionResult = {
      ...valid(),
      holds: red.map((h) => ({ ...valid().holds[0], id: h.id, center: h.center, radius: h.radius, color: h.color })),
      routes: [
        {
          id: 'red',
          color: red[0].color,
          holdIds: ids(red),
          startIds: ids(red.filter((h) => h.isStart)),
          finishIds: ids(red.filter((h) => h.isFinish)),
          confidence: 1,
        },
      ],
    }
    expect(evaluatePhoto(labelsFor(photo, 'color filter'), perfect)).toMatchObject({
      tp: 5,
      fp: 0,
      fn: 0,
      routeF1: 1,
      routeEvaluated: 1,
      startCorrect: 1,
      startEvaluated: 1,
      finishCorrect: 1,
      finishEvaluated: 1,
    })
    // Scored against every color, the same answer looks wrong.
    expect(evaluatePhoto(photo, perfect)).toMatchObject({ tp: 5, fn: 9, routeEvaluated: 3, startEvaluated: 3, finishEvaluated: 3 })
  })

  it('reports every mode, with no regression when a color is chosen', async () => {
    const lines: string[] = []
    const regressions: { mode: Mode; drop: number; text: string }[] = []

    for (const mode of MODES) {
      for (const { photo, image } of buildSyntheticFixtures()) {
        const labels = labelsFor(photo, mode)
        const request: DetectRequest = {
          color: mode === 'any color' ? null : (photo.targetColor as ColorName),
          sensitivity: 0.55,
          includeOtherColors: mode === 'color filter + others',
          metersPerPixel: defaultMetersPerPixel(photo),
          wallAngleDeg: 0,
        }
        const score = async (detector: HoldDetector) => {
          const e = evaluatePhoto(labels, await runDetector(detector, image, request))
          return { 'hold F1': e.f1, 'route F1': e.routeF1 ?? 0, start: e.startAccuracy ?? 0, finish: e.finishAccuracy ?? 0 }
        }
        const before = await score(legacyClassicalDetector)
        const after = await score(classicalDetector)
        const cells = (Object.keys(before) as (keyof typeof before)[]).map((metric) => {
          const change = `${metric} ${before[metric].toFixed(3)} -> ${after[metric].toFixed(3)}`
          const drop = before[metric] - after[metric]
          // List every decline, however small. The assertion below allows 0.02.
          if (drop > 1e-9) regressions.push({ mode, drop, text: `${mode} | ${photo.id} | ${change}` })
          return change
        })
        lines.push(`${mode.padEnd(21)} | ${photo.id.padEnd(23)} | ${cells.join(' | ')}`)
      }
    }

    console.log(
      ['', '=== APP DETECTOR, SYNTHETIC FIXTURES: classical-v0 -> classical-v1 ===', ...lines, `Regressions: ${regressions.length || 'none'}`, ...regressions.map((r) => r.text)].join('\n'),
    )
    // If this fails, send color requests to legacyClassicalDetector instead and report why.
    expect(regressions.filter((r) => r.mode === 'color filter' && r.drop > 0.02).map((r) => r.text)).toEqual([])
  })
})

/**
 * Route grouping without G-005's split of overlapping same-color routes, kept so
 * the change can be measured again on any machine. Rebuilt from the current
 * code by leaving that step out, not copied from an old commit. Confidence is
 * omitted because the metrics do not use it.
 */
function routesWithoutOverlapSplit({ holds, wall }: DetectionResult): RouteProposal[] {
  const items = holds
    .flatMap((hold) => {
      if (!hold.color) return []
      const lab = rgbToLab(hexToRgb(hold.color))
      return [{ hold, lab, chroma: Math.hypot(lab.a, lab.b) }]
    })
    .sort((a, b) => b.chroma - a.chroma || b.hold.score - a.hold.score || a.hold.id.localeCompare(b.hold.id))
  type Item = (typeof items)[number]

  const clusters: { items: Item[]; centroid: Lab }[] = []
  for (const item of items) {
    let nearest: (typeof clusters)[number] | null = null
    let best = Infinity
    for (const cluster of clusters) {
      const d = routeColorDistance(item.lab, cluster.centroid)
      if (d < best && d <= 18) {
        best = d
        nearest = cluster
      }
    }
    if (!nearest) {
      clusters.push({ items: [item], centroid: item.lab })
      continue
    }
    const joined = nearest
    joined.items.push(item)
    const mean = (key: keyof Lab) => joined.items.reduce((sum, it) => sum + it.lab[key], 0) / joined.items.length
    joined.centroid = { L: mean('L'), a: mean('a'), b: mean('b') }
  }

  const splitAtGaps = (cluster: Item[]): Item[][] => {
    if (cluster.length < 4) return [cluster]
    const sorted = [...cluster].sort((a, b) => a.hold.center.u - b.hold.center.u || a.hold.id.localeCompare(b.hold.id))
    const groups: Item[][] = [[sorted[0]]]
    for (let i = 1; i < sorted.length; i++) {
      if (sorted[i].hold.center.u - sorted[i - 1].hold.center.u >= 0.28) groups.push([])
      groups[groups.length - 1].push(sorted[i])
    }
    return groups.length > 1 && groups.every((g) => g.length >= 2) ? groups : [cluster]
  }

  return clusters
    .flatMap((c) => splitAtGaps(c.items))
    .filter((group) => group.length >= 2)
    .map((group, i) => {
      const hands = group
        .map((it) => it.hold)
        .filter((h) => h.usage.hand)
        .sort((a, b) => a.center.v - b.center.v || a.id.localeCompare(b.id))
      const starts = hands
        .slice(1)
        .filter((h) => h.center.v < (wall.floorV ?? 1) - 0.08)
        .sort((a, b) => b.center.v - a.center.v || a.id.localeCompare(b.id))
      return {
        id: `before-${i + 1}`,
        color: group[0].hold.color,
        holdIds: group.map((it) => it.hold.id),
        startIds: starts.slice(0, 2).map((h) => h.id),
        finishIds: hands.slice(0, 1).map((h) => h.id),
        confidence: 0,
      }
    })
}

describe('route grouping before and after the overlap split (G-005)', () => {
  const detect = (image: ImageData) => runDetector(classicalDetector, image, { color: null, sensitivity: 0.55 })

  it('matches the current grouping where no same-color routes overlap', async () => {
    const { image } = buildSyntheticFixtures().find((f) => f.photo.id === 'syn-overlap-diff-color')!
    const result = await detect(image)
    const members = (routes: RouteProposal[]) =>
      routes.map((r) => [r.holdIds, r.startIds, r.finishIds].map((ids) => [...ids].sort().join(',')).join(' | ')).sort()
    expect(members(routesWithoutOverlapSplit(result))).toEqual(members(result.routes))
  })

  it('improves route F1 on overlapping same-color routes and lowers nothing else', async () => {
    const lines: string[] = []
    const regressions: string[] = []
    const routeF1 = new Map<string, { before: number; after: number }>()
    for (const { photo, image } of buildSyntheticFixtures()) {
      const result = await detect(image)
      const before = evaluatePhoto(photo, { ...result, routes: routesWithoutOverlapSplit(result) })
      const after = evaluatePhoto(photo, result)
      routeF1.set(photo.id, { before: before.routeF1 ?? 0, after: after.routeF1 ?? 0 })
      const compare = (name: string, was: number | null, now: number | null, show: (n: number) => string) => {
        if ((now ?? 0) < (was ?? 0) - 1e-9) regressions.push(`${photo.id}: ${name} ${show(was ?? 0)} -> ${show(now ?? 0)}`)
        return `${show(was ?? 0)} -> ${show(now ?? 0)}`
      }
      const score = (n: number) => n.toFixed(3)
      lines.push(
        `| ${[
          photo.id,
          compare('hold F1', before.f1, after.f1, score),
          compare('route F1', before.routeF1, after.routeF1, score),
          compare('start', before.startCorrect, after.startCorrect, (n) => `${n}/${after.startEvaluated}`),
          compare('finish', before.finishCorrect, after.finishCorrect, (n) => `${n}/${after.finishEvaluated}`),
        ].join(' | ')} |`,
      )
    }
    console.log(
      [
        '',
        '=== ROUTE GROUPING, SYNTHETIC FIXTURES: without -> with the overlap split ===',
        '| Fixture | Hold F1 | Route F1 | Start | Finish |',
        '|---|---|---|---|---|',
        ...lines,
        `Regressions: ${regressions.length || 'none'}`,
        ...regressions,
      ].join('\n'),
    )
    const target = routeF1.get('syn-overlap-same-color')!
    expect(target.after).toBeGreaterThan(target.before)
    expect(regressions).toEqual([])
  })
})
