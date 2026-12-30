/* global process */
import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { type DetectionResult } from '../../src/contracts/detection'
import { hexToRgb, matchesNamedColor, matchesSample } from '../../src/detect/color'
import { classicalDetector, createClassicalDetector } from '../../src/detect/detector'
import { buildSyntheticFixtures } from '../../src/detect/fixtures/synthetic'
import { legacyClassicalDetector } from '../../src/detect/legacyDetector'
import {
  DatasetManifestSchema,
  evaluateDataset,
  evaluatePhoto,
  formatEvaluationTable,
  type AggregateMetrics,
  type DatasetEvaluationReport,
  type HoldLabel,
  type PhotoLabel,
} from '../../src/detect/metrics'
import { groupHoldsIntoRoutes } from '../../src/detect/routes'

const DEFAULT_REAL_MANIFEST = 'datasets/gym/local/manifest.json'

function loadRgba(manifestDir: string, photoId: string): ImageData {
  const file = path.join(manifestDir, 'rgba', `${photoId}.rgba`)
  const buf = fs.readFileSync(file)
  const w = buf.readUInt32LE(0)
  const h = buf.readUInt32LE(4)
  const pixels = new Uint8ClampedArray(buf.buffer, buf.byteOffset + 8, w * h * 4)
  // Construct a plain ImageData-compatible object (works identically in Node/jsdom).
  return { width: w, height: h, data: pixels, colorSpace: 'srgb' } as ImageData
}

function fallbackTargetColor(photo: PhotoLabel) {
  if (photo.targetColor) return photo.targetColor
  const withColor = photo.holds.find((h) => h.color != null)
  if (withColor?.color) return { rgb: hexToRgb(withColor.color), tolerance: 24 }
  return 'orange' as const
}

/**
 * Filter ground-truth holds to the requested target color so color-conditioned
 * runs are scored only on holds and routes of that color.
 */
function filterPhotoToTargetColor(photo: PhotoLabel): PhotoLabel {
  const { targetColor } = photo
  if (!targetColor) return photo
  const isTarget = (h: HoldLabel) => {
    if (h.color == null) return false
    const rgb = hexToRgb(h.color)
    return typeof targetColor === 'string'
      ? matchesNamedColor(rgb, targetColor)
      : matchesSample(targetColor.rgb, rgb, targetColor.tolerance ?? 22)
  }
  return { ...photo, holds: photo.holds.filter(isTarget) }
}

function accuracySnapshot(m: AggregateMetrics) {
  return {
    photos: m.photos,
    tp: m.tp,
    fp: m.fp,
    fn: m.fn,
    precision: m.precision,
    recall: m.recall,
    f1: m.f1,
    meanMaskIoU: m.meanMaskIoU,
    typeCorrect: m.typeCorrect,
    typeEvaluated: m.typeEvaluated,
    typeAccuracy: m.typeAccuracy,
    routeF1: m.routeF1,
    routeEvaluated: m.routeEvaluated,
    startCorrect: m.startCorrect,
    startEvaluated: m.startEvaluated,
    startAccuracy: m.startAccuracy,
    finishCorrect: m.finishCorrect,
    finishEvaluated: m.finishEvaluated,
    finishAccuracy: m.finishAccuracy,
  }
}

function formatComparison(
  pre: DatasetEvaluationReport,
  post: DatasetEvaluationReport,
): string {
  const lines = [
    '| Fixture | Hold F1 | Route F1 | Start (c/n) | Finish (c/n) |',
    '|---|---|---|---|---|',
  ]
  for (let i = 0; i < pre.perPhoto.length; i++) {
    const a = pre.perPhoto[i]!
    const b = post.perPhoto[i]!
    lines.push(
      `| ${b.photoId} | ${a.f1.toFixed(3)} -> ${b.f1.toFixed(3)} | ${(a.routeF1 ?? 0).toFixed(3)} -> ${(b.routeF1 ?? 0).toFixed(3)} | ${a.startCorrect}/${a.startEvaluated} -> ${b.startCorrect}/${b.startEvaluated} | ${a.finishCorrect}/${a.finishEvaluated} -> ${b.finishCorrect}/${b.finishEvaluated} |`,
    )
  }
  return lines.join('\n')
}

const baseline = createClassicalDetector({ baseline: true })
const preBgAndG005Detector = createClassicalDetector({
  baseline: true,
  detectorId: 'classical-v1 (pre-bg-fix, pre-G-005)',
  legacyBgInterpTypo: true,
  enableOverlapSplit: false,
})

async function runSuite(
  items: readonly { photo: PhotoLabel; image: ImageData }[],
): Promise<{
  legacyAll: DatasetEvaluationReport
  legacyRoute: DatasetEvaluationReport
  classicalV1PreBgAndG005: DatasetEvaluationReport
  classicalV1Pre: DatasetEvaluationReport
  production: DatasetEvaluationReport
  classicalV1: DatasetEvaluationReport
}> {
  const allEntries: { photo: PhotoLabel; result: DetectionResult }[] = []
  for (const { photo, image } of items) {
    const result = await legacyClassicalDetector.detect(image, {
      color: fallbackTargetColor(photo),
      sensitivity: 0.55,
      includeOtherColors: true,
      metersPerPixel: photo.knownMeasurement?.metersPerPixel ?? null,
      wallAngleDeg: photo.wallAngleDeg ?? undefined,
    })
    allEntries.push({ photo, result })
  }

  const routeEntries: { photo: PhotoLabel; result: DetectionResult }[] = []
  for (const { photo, image } of items) {
    if (!photo.targetColor) continue
    const filteredPhoto = filterPhotoToTargetColor(photo)
    if (!filteredPhoto.holds.some((h) => h.routeId != null)) continue
    const result = await legacyClassicalDetector.detect(image, {
      color: photo.targetColor,
      sensitivity: 0.55,
      includeOtherColors: false,
      metersPerPixel: photo.knownMeasurement?.metersPerPixel ?? null,
      wallAngleDeg: photo.wallAngleDeg ?? undefined,
    })
    routeEntries.push({ photo: filteredPhoto, result })
  }

  const v1PreBgAndG005Entries: { photo: PhotoLabel; result: DetectionResult }[] = []
  const v1PreEntries: { photo: PhotoLabel; result: DetectionResult }[] = []
  const productionEntries: { photo: PhotoLabel; result: DetectionResult }[] = []
  const v1Entries: { photo: PhotoLabel; result: DetectionResult }[] = []
  for (const { photo, image } of items) {
    const preBgResult = await preBgAndG005Detector.detect(image, {
      color: null,
      sensitivity: 0.55,
      metersPerPixel: photo.knownMeasurement?.metersPerPixel ?? null,
      wallAngleDeg: photo.wallAngleDeg ?? undefined,
    })
    v1PreBgAndG005Entries.push({ photo, result: preBgResult })

    const result = await baseline.detect(image, {
      color: null,
      sensitivity: 0.55,
      metersPerPixel: photo.knownMeasurement?.metersPerPixel ?? null,
      wallAngleDeg: photo.wallAngleDeg ?? undefined,
    })
    const preRoutes = groupHoldsIntoRoutes(result.holds, {
      floorV: result.wall.floorV,
      imageHeight: image.height,
      metersPerPixel: photo.knownMeasurement?.metersPerPixel ?? null,
      enableOverlapSplit: false,
    })
    v1PreEntries.push({
      photo,
      result: { ...result, detectorId: 'classical-v1 (pre-G-005)', routes: preRoutes },
    })
    v1Entries.push({ photo, result })
    productionEntries.push({
      photo,
      result: await classicalDetector.detect(image, {
        color: null,
        sensitivity: 0.55,
        metersPerPixel: photo.knownMeasurement?.metersPerPixel ?? null,
        wallAngleDeg: photo.wallAngleDeg ?? undefined,
      }),
    })
  }

  return {
    legacyAll: evaluateDataset('classical-v0 (all holds)', allEntries),
    legacyRoute: evaluateDataset('classical-v0 (route color, filtered)', routeEntries),
    classicalV1PreBgAndG005: evaluateDataset(
      'classical-v1 (pre-bg-fix, pre-G-005, color: null)',
      v1PreBgAndG005Entries,
    ),
    classicalV1Pre: evaluateDataset('classical-v1 (pre-G-005, color: null)', v1PreEntries),
    production: evaluateDataset('classical-v1 (production, color: null)', productionEntries),
    classicalV1: evaluateDataset('classical-v1 (G-005, color: null)', v1Entries),
  }
}

describe('G-001 synthetic baseline runner', () => {
  it('scores color-filtered legacy ground truth only on the requested color', () => {
    const { photo } = buildSyntheticFixtures().find((f) => f.photo.id === 'syn-ambig-similar-hues')!
    const red = photo.holds.filter((h) => h.routeId === 'r-red')
    const perfect: DetectionResult = {
      detectorId: 'classical-v0',
      holds: red.map((h) => ({
        id: h.id,
        center: h.center,
        radius: h.radius,
        outline: h.outline,
        color: h.color,
        score: 1,
        types: [{ type: h.type, p: 1 }],
        facing: null,
        usage: { hand: true, foot: true },
      })),
      routes: [
        {
          id: 'route-1',
          color: red[0]!.color,
          holdIds: red.map((h) => h.id),
          startIds: red.filter((h) => h.isStart).map((h) => h.id),
          finishIds: red.filter((h) => h.isFinish).map((h) => h.id),
          confidence: 1,
        },
      ],
      wall: { floorV: 0.88, angleDeg: null, metersPerPixel: null, homography: null },
      warnings: [],
      ms: 1,
    }

    expect(evaluatePhoto(filterPhotoToTargetColor(photo), perfect)).toMatchObject({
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
    // Unfiltered scoring penalizes correctly excluded orange and pink routes.
    expect(evaluatePhoto(photo, perfect)).toMatchObject({
      tp: 5,
      fn: 9,
      routeEvaluated: 3,
      startEvaluated: 3,
      finishEvaluated: 3,
    })
  })

  it('matches pre-G-005 grouping identically on non-overlapping fixtures and splits overlapping same-color routes', async () => {
    const fixtures = buildSyntheticFixtures()
    for (const { photo, image } of fixtures) {
      const result = await baseline.detect(image, {
        color: null,
        sensitivity: 0.55,
        metersPerPixel: photo.knownMeasurement?.metersPerPixel ?? null,
        wallAngleDeg: photo.wallAngleDeg ?? undefined,
      })
      const preRoutes = groupHoldsIntoRoutes(result.holds, {
        floorV: result.wall.floorV,
        imageHeight: image.height,
        metersPerPixel: photo.knownMeasurement?.metersPerPixel ?? null,
        enableOverlapSplit: false,
      })
      if (photo.id === 'syn-overlap-same-color') {
        expect(preRoutes).toHaveLength(1)
        expect(result.routes).toHaveLength(2)
      } else {
        expect(preRoutes).toEqual(result.routes)
      }
    }
  })

  it('runs deterministic baseline on labeled synthetic fixtures for legacy, pre-G-005, and G-005', async () => {
    const fixtures = buildSyntheticFixtures()
    const items = fixtures.map((f) => ({ photo: f.photo, image: f.image }))

    const run1 = await runSuite(items)
    const run2 = await runSuite(items)

    console.log('\n=== SYNTHETIC BASELINE: classical-v0 (ALL HOLDS, color hint + includeOtherColors) ===')
    console.log(formatEvaluationTable(run1.legacyAll))

    console.log('\n=== SYNTHETIC BASELINE: classical-v0 (ROUTE COLOR, ground-truth route color, filtered labels) ===')
    console.log(formatEvaluationTable(run1.legacyRoute))

    console.log('\n=== SYNTHETIC BASELINE: classical-v1 (PRE-BG-FIX, PRE-G-005, NO COLOR INPUT, gB[i11] + enableOverlapSplit: false) ===')
    console.log(formatEvaluationTable(run1.classicalV1PreBgAndG005))

    console.log('\n=== SYNTHETIC BASELINE: classical-v1 (PRE-G-005, NO COLOR INPUT, enableOverlapSplit: false) ===')
    console.log(formatEvaluationTable(run1.classicalV1Pre))

    console.log('\n=== SYNTHETIC BASELINE: classical-v1 (G-005, NO COLOR INPUT) ===')
    console.log(formatEvaluationTable(run1.classicalV1))
    console.log(formatEvaluationTable(run1.production))

    console.log('\n=== SYNTHETIC BG-FIX COMPARISON: pre-bg-fix -> post-bg-fix (both enableOverlapSplit: false) ===')
    console.log(formatComparison(run1.classicalV1PreBgAndG005, run1.classicalV1Pre))

    console.log('\n=== SYNTHETIC GROUPING COMPARISON: pre-G-005 -> G-005 (identical detected holds) ===')
    console.log(formatComparison(run1.classicalV1Pre, run1.classicalV1))

    expect(run1.production.splitLeaks).toEqual([])
    expect(accuracySnapshot(run1.production.overall)).toEqual(accuracySnapshot(run2.production.overall))
    expect(run1.legacyAll.splitLeaks).toEqual([])
    expect(run1.legacyRoute.splitLeaks).toEqual([])
    expect(run1.classicalV1PreBgAndG005.splitLeaks).toEqual([])
    expect(run1.classicalV1Pre.splitLeaks).toEqual([])
    expect(run1.classicalV1.splitLeaks).toEqual([])

    expect(run1.legacyRoute.overall.photos).toBe(5)
    expect(run1.legacyRoute.overall.tp + run1.legacyRoute.overall.fn).toBe(30)
    expect(run1.legacyRoute.overall.routeEvaluated).toBe(6)
    expect(run1.legacyRoute.overall.startEvaluated).toBe(6)
    expect(run1.legacyRoute.overall.finishEvaluated).toBe(6)

    expect(run1.classicalV1PreBgAndG005.overall.photos).toBe(fixtures.length)
    expect(run1.classicalV1Pre.overall.photos).toBe(fixtures.length)
    expect(run1.classicalV1.overall.photos).toBe(fixtures.length)

    // G-005 improves overlapping same-color route F1 with no regressions elsewhere.
    for (let i = 0; i < fixtures.length; i++) {
      const pre = run1.classicalV1Pre.perPhoto[i]!
      const post = run1.classicalV1.perPhoto[i]!
      expect(post.f1).toBeGreaterThanOrEqual(pre.f1 - 1e-9)
      expect(post.routeF1 ?? 0).toBeGreaterThanOrEqual((pre.routeF1 ?? 0) - 1e-9)
      expect(post.startCorrect).toBeGreaterThanOrEqual(pre.startCorrect)
      expect(post.finishCorrect).toBeGreaterThanOrEqual(pre.finishCorrect)
      if (pre.photoId === 'syn-overlap-same-color') {
        expect(pre.routeF1).not.toBeNull()
        expect(post.routeF1).not.toBeNull()
        expect(pre.routeF1!).toBeCloseTo(0.667, 3)
        expect(post.routeF1!).toBeCloseTo(1.0, 3)
        expect(pre.finishCorrect).toBe(1)
        expect(pre.finishEvaluated).toBe(2)
        expect(post.finishCorrect).toBe(2)
        expect(post.finishEvaluated).toBe(2)
        expect(post.routeF1!).toBeGreaterThan(pre.routeF1!)
      }
    }

    // Fixed synthetic accuracy assertions from Citadel's `npm run check` (exit 0,
    // 2026-12-27) on commit ffa79d3. These are synthetic, not real-photo, results;
    // starts remain weak (1/11 unfiltered, 1/6 color-filtered). Timings are not
    // asserted.
    const expectedOverall: Record<
      keyof typeof run1,
      {
        tp: number
        fp: number
        fn: number
        routeF1: number
        startCorrect: number
        startEvaluated: number
        finishCorrect: number
        finishEvaluated: number
      }
    > = {
      legacyAll: {
        tp: 39,
        fp: 0,
        fn: 13,
        routeF1: 0.364,
        startCorrect: 1,
        startEvaluated: 11,
        finishCorrect: 3,
        finishEvaluated: 11,
      },
      legacyRoute: {
        tp: 30,
        fp: 0,
        fn: 0,
        routeF1: 0.889,
        startCorrect: 1,
        startEvaluated: 6,
        finishCorrect: 5,
        finishEvaluated: 6,
      },
      classicalV1PreBgAndG005: {
        tp: 52,
        fp: 4,
        fn: 0,
        routeF1: 0.939,
        startCorrect: 1,
        startEvaluated: 11,
        finishCorrect: 10,
        finishEvaluated: 11,
      },
      classicalV1Pre: {
        tp: 52,
        fp: 4,
        fn: 0,
        routeF1: 0.939,
        startCorrect: 1,
        startEvaluated: 11,
        finishCorrect: 10,
        finishEvaluated: 11,
      },
      // Production on the five fixtures after multi-scale segmentation.
      production: {
        tp: 52,
        fp: 0,
        fn: 0,
        routeF1: 1,
        startCorrect: 1,
        startEvaluated: 11,
        finishCorrect: 11,
        finishEvaluated: 11,
      },
      classicalV1: {
        tp: 52,
        fp: 4,
        fn: 0,
        routeF1: 1.0,
        startCorrect: 1,
        startEvaluated: 11,
        finishCorrect: 11,
        finishEvaluated: 11,
      },
    }

    for (const [key, expected] of Object.entries(expectedOverall) as [
      keyof typeof run1,
      (typeof expectedOverall)[keyof typeof run1],
    ][]) {
      const actual = run1[key].overall
      expect(actual.tp, `${key}.tp`).toBe(expected.tp)
      expect(actual.fp, `${key}.fp`).toBe(expected.fp)
      expect(actual.fn, `${key}.fn`).toBe(expected.fn)
      expect(actual.routeF1, `${key}.routeF1`).not.toBeNull()
      expect(actual.routeF1!, `${key}.routeF1`).toBeCloseTo(expected.routeF1, 3)
      expect(actual.startCorrect, `${key}.startCorrect`).toBe(expected.startCorrect)
      expect(actual.startEvaluated, `${key}.startEvaluated`).toBe(expected.startEvaluated)
      expect(actual.finishCorrect, `${key}.finishCorrect`).toBe(expected.finishCorrect)
      expect(actual.finishEvaluated, `${key}.finishEvaluated`).toBe(expected.finishEvaluated)
    }

    // Determinism check: two runs produce identical accuracy metrics.
    expect(accuracySnapshot(run1.legacyAll.overall)).toEqual(accuracySnapshot(run2.legacyAll.overall))
    expect(accuracySnapshot(run1.legacyRoute.overall)).toEqual(accuracySnapshot(run2.legacyRoute.overall))
    expect(accuracySnapshot(run1.classicalV1PreBgAndG005.overall)).toEqual(
      accuracySnapshot(run2.classicalV1PreBgAndG005.overall),
    )
    expect(accuracySnapshot(run1.classicalV1Pre.overall)).toEqual(accuracySnapshot(run2.classicalV1Pre.overall))
    expect(accuracySnapshot(run1.classicalV1.overall)).toEqual(accuracySnapshot(run2.classicalV1.overall))
  })
})

describe('G-001 real-photo evaluation runner', () => {
  it('runs on local real-photo manifest when present, or reports not run', async () => {
    const manifestRelOrAbs = process.env.CRUX_EVAL_MANIFEST ?? DEFAULT_REAL_MANIFEST
    const manifestPath = path.resolve(manifestRelOrAbs)

    if (!fs.existsSync(manifestPath)) {
      console.log(
        `\n=== REAL-PHOTO EVALUATION: NOT RUN (manifest not found at ${manifestRelOrAbs}) ===`,
      )
      return
    }

    const manifestDir = path.dirname(manifestPath)
    const raw = JSON.parse(fs.readFileSync(manifestPath, 'utf8'))
    const manifest = DatasetManifestSchema.parse(raw)
    const items = manifest.photos.map((photo) => ({
      photo,
      image: loadRgba(manifestDir, photo.id),
    }))

    const reports = await runSuite(items)

    console.log('\n=== REAL-PHOTO: classical-v0 (ALL HOLDS, color hint + includeOtherColors) ===')
    console.log(formatEvaluationTable(reports.legacyAll))

    console.log('\n=== REAL-PHOTO: classical-v0 (ROUTE COLOR, ground-truth route color, filtered labels) ===')
    console.log(formatEvaluationTable(reports.legacyRoute))

    console.log('\n=== REAL-PHOTO: classical-v1 (PRE-BG-FIX, PRE-G-005, NO COLOR INPUT) ===')
    console.log(formatEvaluationTable(reports.classicalV1PreBgAndG005))

    console.log('\n=== REAL-PHOTO: classical-v1 (PRE-G-005, NO COLOR INPUT, enableOverlapSplit: false) ===')
    console.log(formatEvaluationTable(reports.classicalV1Pre))

    console.log('\n=== REAL-PHOTO: classical-v1 (G-005, NO COLOR INPUT) ===')
    console.log(formatEvaluationTable(reports.classicalV1))
    console.log(formatEvaluationTable(reports.production))

    console.log('\n=== REAL-PHOTO BG-FIX COMPARISON: pre-bg-fix -> post-bg-fix (both enableOverlapSplit: false) ===')
    console.log(formatComparison(reports.classicalV1PreBgAndG005, reports.classicalV1Pre))

    console.log('\n=== REAL-PHOTO GROUPING COMPARISON: pre-G-005 -> G-005 (identical detected holds) ===')
    console.log(formatComparison(reports.classicalV1Pre, reports.classicalV1))

    expect(reports.production.splitLeaks).toEqual([])
    expect(reports.production.overall.photos).toBe(manifest.photos.length)
    expect(reports.legacyAll.splitLeaks).toEqual([])
    expect(reports.classicalV1.overall.photos).toBe(manifest.photos.length)
  })
})

// The evaluation buffers can be smaller than a phone import. Time the same
// scenes at import size separately, without using resampled pixels for scoring.
it('times 2400 px input separately when a real manifest is supplied', async () => {
  const file = process.env.CRUX_EVAL_MANIFEST
  if (!file || !fs.existsSync(file)) return
  const manifest = DatasetManifestSchema.parse(JSON.parse(fs.readFileSync(file, 'utf8')))
  const times: number[] = []
  for (const photo of manifest.photos) {
    const source = loadRgba(path.dirname(file), photo.id)
    const scale = 2400 / Math.max(source.width, source.height)
    const width = Math.round(source.width * scale)
    const height = Math.round(source.height * scale)
    const data = new Uint8ClampedArray(width * height * 4)
    const input = new Uint32Array(source.data.buffer, source.data.byteOffset, source.width * source.height)
    const output = new Uint32Array(data.buffer)
    for (let y = 0; y < height; y++) {
      const row = Math.floor(y * source.height / height) * source.width
      for (let x = 0; x < width; x++) {
        output[y * width + x] = input[row + Math.floor(x * source.width / width)]
      }
    }
    const image = { width, height, data, colorSpace: 'srgb' } as ImageData
    const result = await classicalDetector.detect(image, { color: null, sensitivity: 0.55 })
    expect(result.warnings.some(w => w.includes('failed'))).toBe(false)
    times.push(result.ms)
    console.log('2400px', photo.id, result.ms.toFixed(1))
  }
  console.log('2400px mean', (times.reduce((a, b) => a + b, 0) / times.length).toFixed(1))
})
