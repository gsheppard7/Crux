/* global process */
import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { classicalDetector } from '../../src/detect/detector'
import { legacyClassicalDetector } from '../../src/detect/legacyDetector'
import {
  DatasetManifestSchema,
  evaluateDataset,
  formatEvaluationTable,
  type PhotoLabel,
} from '../../src/detect/metrics'

const manifestEnv = process.env.CRUX_EVAL_MANIFEST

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

describe.skipIf(!manifestEnv)('G-001 real-photo evaluation runner', () => {
  it('runs classical-v0 baseline on all-holds and route-only modes', async () => {
    const manifestPath = path.resolve(manifestEnv!)
    const manifestDir = path.dirname(manifestPath)
    const raw = JSON.parse(fs.readFileSync(manifestPath, 'utf8'))
    const manifest = DatasetManifestSchema.parse(raw)

    // Mode A: all-hold detection (give detector a real color hint + includeOtherColors: true)
    const allEntries = []
    for (const photo of manifest.photos) {
      const image = loadRgba(manifestDir, photo.id)
      const result = await legacyClassicalDetector.detect(image, {
        color: fallbackTargetColor(photo),
        sensitivity: 0.55,
        includeOtherColors: true,
        metersPerPixel: photo.knownMeasurement?.metersPerPixel ?? null,
        wallAngleDeg: photo.wallAngleDeg ?? undefined,
      })
      allEntries.push({ photo, result })
    }
    const allReport = evaluateDataset('classical-v0 (all holds)', allEntries)
    console.log('\n=== BASELINE: ALL HOLDS (color hint + includeOtherColors) ===')
    console.log(formatEvaluationTable(allReport))

    // Mode B: route-only (only photos with route_id annotations, giving correct route color)
    const routeEntries = []
    for (const photo of manifest.photos) {
      if (!photo.targetColor || !photo.holds.some((h) => h.routeId != null)) continue
      const image = loadRgba(manifestDir, photo.id)
      const result = await legacyClassicalDetector.detect(image, {
        color: photo.targetColor,
        sensitivity: 0.55,
        includeOtherColors: false,
        metersPerPixel: photo.knownMeasurement?.metersPerPixel ?? null,
        wallAngleDeg: photo.wallAngleDeg ?? undefined,
      })
      routeEntries.push({ photo, result })
    }
    const routeReport = evaluateDataset('classical-v0 (route color)', routeEntries)
    console.log('\n=== BASELINE: ROUTE MEMBERSHIP (ground-truth route color) ===')
    console.log(formatEvaluationTable(routeReport))

    // Mode C: classical-v1 (G-003) with NO color input (color: null)
    const v1Entries = []
    for (const photo of manifest.photos) {
      const image = loadRgba(manifestDir, photo.id)
      const result = await classicalDetector.detect(image, {
        color: null,
        sensitivity: 0.55,
        metersPerPixel: photo.knownMeasurement?.metersPerPixel ?? null,
        wallAngleDeg: photo.wallAngleDeg ?? undefined,
      })
      v1Entries.push({ photo, result })
    }
    const v1Report = evaluateDataset('classical-v1 (color: null)', v1Entries)
    console.log('\n=== G-003: classical-v1 (NO COLOR INPUT) ===')
    console.log(formatEvaluationTable(v1Report))

    expect(allReport.splitLeaks).toEqual([])
    expect(v1Report.overall.photos).toBe(manifest.photos.length)
  })
})
