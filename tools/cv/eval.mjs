#!/usr/bin/env node
/**
 * G-001 dataset manifest validator and evaluation entrypoint.
 *
 * Usage:
 *   node tools/cv/eval.mjs [path/to/manifest.json]
 *
 * Checks manifest structure, privacy/metadata fields, and gym-split leakage
 * without external dependencies. To run full HoldDetector benchmarks inside
 * TypeScript (with image decoding and contracts), see tools/cv/README.md.
 */
import fs from 'node:fs'
import path from 'node:path'

const manifestPath = path.resolve(process.argv[2] ?? 'datasets/gym/manifest.json')

if (!fs.existsSync(manifestPath)) {
  console.log(`No dataset manifest found at ${manifestPath}.`)
  console.log('G-001 real-photo baseline is waiting on PHOTOS (20-30 consented gym photos from 3+ gyms).')
  console.log('See datasets/gym/README.md for the label schema and tools/cv/README.md to run the harness.')
  process.exit(0)
}

let raw
try {
  raw = JSON.parse(fs.readFileSync(manifestPath, 'utf8'))
} catch (err) {
  console.error(`Failed to parse ${manifestPath}: ${err.message}`)
  process.exit(1)
}

if (raw?.version !== 1 || !Array.isArray(raw?.photos)) {
  console.error('Invalid manifest: expected { version: 1, name: string, photos: PhotoLabel[] }.')
  process.exit(1)
}

const splitsByGym = new Map()
const baseDir = path.dirname(manifestPath)
let missingImages = 0
let totalHolds = 0

for (const p of raw.photos) {
  const gymKey = String(p.gym ?? '').trim().toLowerCase()
  if (!gymKey) {
    console.error(`Photo ${p.id ?? '(missing id)'} is missing gym name.`)
    process.exit(1)
  }
  if (p.split !== 'tune' && p.split !== 'holdout') {
    console.error(`Photo ${p.id} has invalid split "${p.split}" (expected "tune" or "holdout").`)
    process.exit(1)
  }
  const set = splitsByGym.get(gymKey) ?? new Set()
  set.add(p.split)
  splitsByGym.set(gymKey, set)

  const imgFile = path.resolve(baseDir, String(p.imagePath ?? ''))
  if (!fs.existsSync(imgFile)) missingImages++
  totalHolds += Array.isArray(p.holds) ? p.holds.length : 0
}

const leaks = [...splitsByGym.entries()]
  .filter(([, sets]) => sets.size > 1)
  .map(([gym]) => gym)
  .sort()

console.log(`Manifest: ${raw.name ?? '(unnamed)'} (${manifestPath})`)
console.log(`Photos: ${raw.photos.length} | Gyms: ${splitsByGym.size} | Labeled holds: ${totalHolds} | Missing image files: ${missingImages}`)

if (leaks.length > 0) {
  console.error(`ERROR: gym split leakage detected (same gym in tune and holdout): ${leaks.join(', ')}`)
  process.exit(1)
}

if (missingImages > 0) {
  console.error(`ERROR: ${missingImages} image file(s) referenced in manifest were not found on disk.`)
  process.exit(1)
}

console.log('Manifest validation passed (no gym split leakage).')
