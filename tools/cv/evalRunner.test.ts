/* global process */
import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { type DetectionResult } from '../../src/contracts/detection'
import { classicalDetector } from '../../src/detect/detector'
import { buildSyntheticFixtures } from '../../src/detect/fixtures/synthetic'
import { legacyClassicalDetector } from '../../src/detect/legacyDetector'
import {
  DatasetManifestSchema,
  evaluateDataset,
  formatEvaluationTable,
  type AggregateMetrics,
  type DatasetEvaluationReport,
  type PhotoLabel,
} from '../../src/detect/metrics'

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

function hexToRgb(hex: string): { r: number; g: number; b: number } {
  const h = hex.replace('#', '')
  return {
    r: parseInt(h.slice(0, 2), 16),
    g: parseInt(h.slice(2, 4), 16),
    b: parseInt(h.slice(4, 6), 16),
  }
}

function fallbackTargetColor(photo: PhotoLabel) {
  if (photo.targetColor) return photo.targetColor
  const withColor = photo.holds.find((h) => h.color != null)
  if (withColor?.color) return { rgb: hexToRgb(withColor.color), tolerance: 24 }
  return 'orange' as const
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

async function runSuite(
  items: readonly { photo: PhotoLabel; image: ImageData }[],
): Promise<{
  legacyAll: DatasetEvaluationReport
  legacyRoute: DatasetEvaluationReport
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
    if (!photo.targetColor || !photo.holds.some((h) => h.routeId != null)) continue
    const result = await legacyClassicalDetector.detect(image, {
      color: photo.targetColor,
      sensitivity: 0.55,
      includeOtherColors: false,
      metersPerPixel: photo.knownMeasurement?.metersPerPixel ?? null,
      wallAngleDeg: photo.wallAngleDeg ?? undefined,
    })
    routeEntries.push({ photo, result })
  }

  const v1Entries: { photo: PhotoLabel; result: DetectionResult }[] = []
  for (const { photo, image } of items) {
    const result = await classicalDetector.detect(image, {
      color: null,
      sensitivity: 0.55,
      metersPerPixel: photo.knownMeasurement?.metersPerPixel ?? null,
      wallAngleDeg: photo.wallAngleDeg ?? undefined,
    })
    v1Entries.push({ photo, result })
  }

  return {
    legacyAll: evaluateDataset('classical-v0 (all holds)', allEntries),
    legacyRoute: evaluateDataset('classical-v0 (route color)', routeEntries),
    classicalV1: evaluateDataset('classical-v1 (color: null)', v1Entries),
  }
}

describe('G-001 synthetic baseline runner', () => {
  it('runs deterministic baseline on labeled synthetic fixtures for legacy and classical-v1', async () => {
    const fixtures = buildSyntheticFixtures()
    const items = fixtures.map((f) => ({ photo: f.photo, image: f.image }))

    const run1 = await runSuite(items)
    const run2 = await runSuite(items)

    console.log('\n=== SYNTHETIC BASELINE: classical-v0 (ALL HOLDS, color hint + includeOtherColors) ===')
    console.log(formatEvaluationTable(run1.legacyAll))

    console.log('\n=== SYNTHETIC BASELINE: classical-v0 (ROUTE COLOR, ground-truth route color) ===')
    console.log(formatEvaluationTable(run1.legacyRoute))

    console.log('\n=== SYNTHETIC BASELINE: classical-v1 (NO COLOR INPUT) ===')
    console.log(formatEvaluationTable(run1.classicalV1))

    expect(run1.legacyAll.splitLeaks).toEqual([])
    expect(run1.legacyRoute.splitLeaks).toEqual([])
    expect(run1.classicalV1.splitLeaks).toEqual([])
    expect(run1.classicalV1.overall.photos).toBe(fixtures.length)

    // Determinism check: two runs produce identical accuracy metrics.
    expect(accuracySnapshot(run1.legacyAll.overall)).toEqual(accuracySnapshot(run2.legacyAll.overall))
    expect(accuracySnapshot(run1.legacyRoute.overall)).toEqual(accuracySnapshot(run2.legacyRoute.overall))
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

    console.log('\n=== REAL-PHOTO: classical-v0 (ROUTE COLOR, ground-truth route color) ===')
    console.log(formatEvaluationTable(reports.legacyRoute))

    console.log('\n=== REAL-PHOTO: classical-v1 (NO COLOR INPUT) ===')
    console.log(formatEvaluationTable(reports.classicalV1))

    expect(reports.legacyAll.splitLeaks).toEqual([])
    expect(reports.classicalV1.overall.photos).toBe(manifest.photos.length)
  })
})
