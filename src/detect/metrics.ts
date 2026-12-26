import { z } from 'zod'
import { HOLD_TYPES } from '../model/schema'
import {
  COLOR_NAMES,
  type DetectRequest,
  type DetectedHold,
  type DetectionResult,
  type HoldDetector,
} from '../contracts/detection'

const unit = z.number().finite().min(0).max(1)
const hexColor = z.string().regex(/^#[0-9a-f]{6}$/i)

export const PointSchema = z.object({ u: unit, v: unit })
export type EvalPoint = z.infer<typeof PointSchema>

export const HoldLabelSchema = z.object({
  id: z.string().min(1),
  center: PointSchema,
  /** Fraction of image width. */
  radius: z.number().finite().gt(0).max(0.5),
  outline: z.array(PointSchema).min(3).nullable(),
  type: z.enum(HOLD_TYPES),
  facingDeg: z.number().finite().min(0).lt(360).nullable(),
  routeId: z.string().min(1).nullable(),
  isStart: z.boolean(),
  isFinish: z.boolean(),
  color: hexColor.nullable(),
})
export type HoldLabel = z.infer<typeof HoldLabelSchema>

export const KnownMeasurementSchema = z.object({
  description: z.string().min(1),
  metersPerPixel: z.number().finite().gt(0),
})

export const TargetColorSchema = z.union([
  z.enum(COLOR_NAMES),
  z.object({
    rgb: z.object({
      r: z.number().finite().min(0).max(255),
      g: z.number().finite().min(0).max(255),
      b: z.number().finite().min(0).max(255),
    }),
    tolerance: z.number().finite().gt(0).optional(),
  }),
])

export const PhotoLabelSchema = z.object({
  id: z.string().min(1),
  imagePath: z.string().min(1),
  /** Original image dimensions for accurate circle/mask aspect ratio. */
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  gym: z.string().min(1),
  /** Split strictly by gym, never by photo. */
  split: z.enum(['tune', 'holdout']),
  lighting: z.string().min(1),
  wallAngleDeg: z.number().finite().min(-45).max(90).nullable(),
  knownMeasurement: KnownMeasurementSchema.nullable(),
  /** Ground-truth color hint for color-conditioned baselines (e.g. classical-v0). */
  targetColor: TargetColorSchema.nullable(),
  holds: z.array(HoldLabelSchema),
  notes: z.string().optional(),
})
export type PhotoLabel = z.infer<typeof PhotoLabelSchema>

export const DatasetManifestSchema = z.object({
  version: z.literal(1),
  name: z.string().min(1),
  photos: z.array(PhotoLabelSchema),
})
export type DatasetManifest = z.infer<typeof DatasetManifestSchema>

/** Returns gym names that appear in both 'tune' and 'holdout' splits (data leakage). */
export function findGymSplitLeaks(photos: readonly PhotoLabel[]): string[] {
  const splitsByGym = new Map<string, Set<'tune' | 'holdout'>>()
  for (const photo of photos) {
    const key = photo.gym.trim().toLowerCase()
    const set = splitsByGym.get(key) ?? new Set<'tune' | 'holdout'>()
    set.add(photo.split)
    splitsByGym.set(key, set)
  }
  const leaks: string[] = []
  for (const [gym, splits] of splitsByGym) {
    if (splits.size > 1) leaks.push(gym)
  }
  return leaks.sort()
}

interface Shape {
  center: EvalPoint
  radius: number
  outline: EvalPoint[] | null
}

function pointInPolygon(u: number, v: number, poly: readonly EvalPoint[]): boolean {
  let inside = false
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const pi = poly[i]!
    const pj = poly[j]!
    const intersects =
      pi.v > v !== pj.v > v && u < ((pj.u - pi.u) * (v - pi.v)) / (pj.v - pi.v) + pi.u
    if (intersects) inside = !inside
  }
  return inside
}

function shapeBounds(s: Shape, aspect: number) {
  if (s.outline && s.outline.length >= 3) {
    let minU = Infinity
    let maxU = -Infinity
    let minV = Infinity
    let maxV = -Infinity
    for (const p of s.outline) {
      if (p.u < minU) minU = p.u
      if (p.u > maxU) maxU = p.u
      if (p.v < minV) minV = p.v
      if (p.v > maxV) maxV = p.v
    }
    return { minU, maxU, minV, maxV }
  }
  const ry = s.radius * aspect
  return {
    minU: s.center.u - s.radius,
    maxU: s.center.u + s.radius,
    minV: s.center.v - ry,
    maxV: s.center.v + ry,
  }
}

function containsPoint(s: Shape, u: number, v: number, aspect: number): boolean {
  if (s.outline && s.outline.length >= 3) return pointInPolygon(u, v, s.outline)
  const du = (u - s.center.u) / s.radius
  const dv = (v - s.center.v) / (s.radius * aspect)
  return du * du + dv * dv <= 1
}

/**
 * Deterministic rasterized mask IoU in normalized (u, v) coordinates.
 * Works identically in Node and browsers without requiring a canvas context.
 */
export function holdMaskIoU(pred: Shape, label: Shape, aspect = 1, gridSize = 48): number {
  const safeAspect = Number.isFinite(aspect) && aspect > 0 ? aspect : 1
  const bp = shapeBounds(pred, safeAspect)
  const bl = shapeBounds(label, safeAspect)

  // Fast reject when bounding boxes do not overlap.
  if (bp.maxU <= bl.minU || bl.maxU <= bp.minU || bp.maxV <= bl.minV || bl.maxV <= bp.minV) {
    return 0
  }

  const minU = Math.min(bp.minU, bl.minU)
  const maxU = Math.max(bp.maxU, bl.maxU)
  const minV = Math.min(bp.minV, bl.minV)
  const maxV = Math.max(bp.maxV, bl.maxV)
  const w = maxU - minU
  const h = maxV - minV
  if (w <= 0 || h <= 0) return 0

  let intersection = 0
  let union = 0
  const n = Math.max(8, Math.round(gridSize))
  for (let iy = 0; iy < n; iy++) {
    const v = minV + ((iy + 0.5) / n) * h
    for (let ix = 0; ix < n; ix++) {
      const u = minU + ((ix + 0.5) / n) * w
      const inP = containsPoint(pred, u, v, safeAspect)
      const inL = containsPoint(label, u, v, safeAspect)
      if (inP || inL) {
        union++
        if (inP && inL) intersection++
      }
    }
  }
  return union === 0 ? 0 : intersection / union
}

export interface HoldMatch {
  predIndex: number
  labelIndex: number
  iou: number
}

export interface PhotoEvaluation {
  photoId: string
  gym: string
  split: 'tune' | 'holdout'
  lighting: string
  tp: number
  fp: number
  fn: number
  precision: number
  recall: number
  f1: number
  meanMaskIoU: number
  typeCorrect: number
  typeEvaluated: number
  typeAccuracy: number
  routeF1: number | null
  routeEvaluated: number
  startCorrect: number
  startEvaluated: number
  startAccuracy: number | null
  finishCorrect: number
  finishEvaluated: number
  finishAccuracy: number | null
  ms: number
  warnings: string[]
  matches: HoldMatch[]
}

export interface AggregateMetrics {
  photos: number
  tp: number
  fp: number
  fn: number
  precision: number
  recall: number
  f1: number
  meanMaskIoU: number
  typeCorrect: number
  typeEvaluated: number
  typeAccuracy: number
  routeF1: number | null
  routeEvaluated: number
  startCorrect: number
  startEvaluated: number
  startAccuracy: number | null
  finishCorrect: number
  finishEvaluated: number
  finishAccuracy: number | null
  meanMs: number
  totalMs: number
}

export interface DatasetEvaluationReport {
  detectorId: string
  iouThreshold: number
  splitLeaks: string[]
  perPhoto: PhotoEvaluation[]
  bySplit: {
    tune: AggregateMetrics | null
    holdout: AggregateMetrics | null
  }
  overall: AggregateMetrics
}

function f1FromCounts(tp: number, fp: number, fn: number): { precision: number; recall: number; f1: number } {
  const precision = tp + fp === 0 ? 0 : tp / (tp + fp)
  const recall = tp + fn === 0 ? 0 : tp / (tp + fn)
  const f1 = precision + recall === 0 ? 0 : (2 * precision * recall) / (precision + recall)
  return { precision, recall, f1 }
}

function setF1(predicted: ReadonlySet<string>, truth: ReadonlySet<string>): number {
  let tp = 0
  for (const id of predicted) {
    if (truth.has(id)) tp++
  }
  const fp = predicted.size - tp
  const fn = truth.size - tp
  return f1FromCounts(tp, fp, fn).f1
}

function setsEqual(a: ReadonlySet<string>, b: ReadonlySet<string>): boolean {
  if (a.size !== b.size) return false
  for (const id of a) {
    if (!b.has(id)) return false
  }
  return true
}

export interface EvaluateOptions {
  iouThreshold?: number
  gridSize?: number
}

export function evaluatePhoto(
  photo: PhotoLabel,
  result: DetectionResult,
  options: EvaluateOptions = {},
): PhotoEvaluation {
  const iouThreshold = options.iouThreshold ?? 0.5
  const gridSize = options.gridSize ?? 48
  const aspect = photo.width / photo.height

  const preds: readonly DetectedHold[] = result.holds
  const labels: readonly HoldLabel[] = photo.holds

  // Build candidate pairs sorted deterministically by IoU desc.
  const candidates: HoldMatch[] = []
  for (let pi = 0; pi < preds.length; pi++) {
    for (let li = 0; li < labels.length; li++) {
      const iou = holdMaskIoU(preds[pi]!, labels[li]!, aspect, gridSize)
      if (iou >= iouThreshold) candidates.push({ predIndex: pi, labelIndex: li, iou })
    }
  }
  candidates.sort((a, b) => b.iou - a.iou || a.predIndex - b.predIndex || a.labelIndex - b.labelIndex)

  const usedPred = new Set<number>()
  const usedLabel = new Set<number>()
  const matches: HoldMatch[] = []
  for (const c of candidates) {
    if (usedPred.has(c.predIndex) || usedLabel.has(c.labelIndex)) continue
    usedPred.add(c.predIndex)
    usedLabel.add(c.labelIndex)
    matches.push(c)
  }

  const tp = matches.length
  const fp = preds.length - tp
  const fn = labels.length - tp
  const { precision, recall, f1 } = f1FromCounts(tp, fp, fn)
  const meanMaskIoU = tp === 0 ? 0 : matches.reduce((sum, m) => sum + m.iou, 0) / tp

  let typeCorrect = 0
  let typeEvaluated = 0
  const predIdToLabelId = new Map<string, string>()
  for (const m of matches) {
    const pred = preds[m.predIndex]!
    const label = labels[m.labelIndex]!
    predIdToLabelId.set(pred.id, label.id)
    if (label.type !== 'unknown') {
      typeEvaluated++
      if (pred.types[0]?.type === label.type) typeCorrect++
    }
  }
  const typeAccuracy = typeEvaluated === 0 ? 0 : typeCorrect / typeEvaluated

  // Route-membership F1: for each ground-truth route, take the best matching proposal
  // after mapping matched predicted hold ids to ground-truth hold ids.
  const gtRoutes = new Map<string, { members: Set<string>; starts: Set<string>; finishes: Set<string> }>()
  for (const label of labels) {
    if (!label.routeId) continue
    const entry = gtRoutes.get(label.routeId) ?? {
      members: new Set<string>(),
      starts: new Set<string>(),
      finishes: new Set<string>(),
    }
    entry.members.add(label.id)
    if (label.isStart) entry.starts.add(label.id)
    if (label.isFinish) entry.finishes.add(label.id)
    gtRoutes.set(label.routeId, entry)
  }

  let routeF1Sum = 0
  let routeEvaluated = 0
  let startCorrect = 0
  let startEvaluated = 0
  let finishCorrect = 0
  let finishEvaluated = 0
  for (const [, gt] of gtRoutes) {
    routeEvaluated++
    let bestF1 = 0
    let bestStarts = new Set<string>()
    let bestFinishes = new Set<string>()
    for (const proposal of result.routes) {
      // Unmatched predicted hold IDs stay as synthetic fp tokens so extra false-positive
      // holds inside a proposal correctly lower route-membership precision.
      const mappedMembers = new Set(
        proposal.holdIds.map((pid) => predIdToLabelId.get(pid) ?? `__fp__:${pid}`),
      )
      const score = setF1(mappedMembers, gt.members)
      if (score > bestF1) {
        bestF1 = score
        bestStarts = new Set(proposal.startIds.map((pid) => predIdToLabelId.get(pid) ?? `__fp__:${pid}`))
        bestFinishes = new Set(proposal.finishIds.map((pid) => predIdToLabelId.get(pid) ?? `__fp__:${pid}`))
      }
    }
    routeF1Sum += bestF1
    if (gt.starts.size > 0) {
      startEvaluated++
      if (setsEqual(bestStarts, gt.starts)) startCorrect++
    }
    if (gt.finishes.size > 0) {
      finishEvaluated++
      if (setsEqual(bestFinishes, gt.finishes)) finishCorrect++
    }
  }

  return {
    photoId: photo.id,
    gym: photo.gym,
    split: photo.split,
    lighting: photo.lighting,
    tp,
    fp,
    fn,
    precision,
    recall,
    f1,
    meanMaskIoU,
    typeCorrect,
    typeEvaluated,
    typeAccuracy,
    routeF1: routeEvaluated === 0 ? null : routeF1Sum / routeEvaluated,
    routeEvaluated,
    startCorrect,
    startEvaluated,
    startAccuracy: startEvaluated === 0 ? null : startCorrect / startEvaluated,
    finishCorrect,
    finishEvaluated,
    finishAccuracy: finishEvaluated === 0 ? null : finishCorrect / finishEvaluated,
    ms: result.ms,
    warnings: result.warnings,
    matches,
  }
}

function aggregatePhotos(evals: readonly PhotoEvaluation[]): AggregateMetrics {
  const tp = evals.reduce((s, e) => s + e.tp, 0)
  const fp = evals.reduce((s, e) => s + e.fp, 0)
  const fn = evals.reduce((s, e) => s + e.fn, 0)
  const { precision, recall, f1 } = f1FromCounts(tp, fp, fn)
  const meanMaskIoU = tp === 0 ? 0 : evals.reduce((s, e) => s + e.meanMaskIoU * e.tp, 0) / tp
  const typeCorrect = evals.reduce((s, e) => s + e.typeCorrect, 0)
  const typeEvaluated = evals.reduce((s, e) => s + e.typeEvaluated, 0)
  const routeEvaluated = evals.reduce((s, e) => s + e.routeEvaluated, 0)
  const routeF1 =
    routeEvaluated === 0
      ? null
      : evals.reduce((s, e) => s + (e.routeF1 ?? 0) * e.routeEvaluated, 0) / routeEvaluated
  const startCorrect = evals.reduce((s, e) => s + e.startCorrect, 0)
  const startEvaluated = evals.reduce((s, e) => s + e.startEvaluated, 0)
  const finishCorrect = evals.reduce((s, e) => s + e.finishCorrect, 0)
  const finishEvaluated = evals.reduce((s, e) => s + e.finishEvaluated, 0)
  const totalMs = evals.reduce((s, e) => s + e.ms, 0)

  return {
    photos: evals.length,
    tp,
    fp,
    fn,
    precision,
    recall,
    f1,
    meanMaskIoU,
    typeCorrect,
    typeEvaluated,
    typeAccuracy: typeEvaluated === 0 ? 0 : typeCorrect / typeEvaluated,
    routeF1,
    routeEvaluated,
    startCorrect,
    startEvaluated,
    startAccuracy: startEvaluated === 0 ? null : startCorrect / startEvaluated,
    finishCorrect,
    finishEvaluated,
    finishAccuracy: finishEvaluated === 0 ? null : finishCorrect / finishEvaluated,
    meanMs: evals.length === 0 ? 0 : totalMs / evals.length,
    totalMs,
  }
}

export function evaluateDataset(
  detectorId: string,
  entries: readonly { photo: PhotoLabel; result: DetectionResult }[],
  options: EvaluateOptions = {},
): DatasetEvaluationReport {
  const iouThreshold = options.iouThreshold ?? 0.5
  const perPhoto = entries.map((e) => evaluatePhoto(e.photo, e.result, options))
  const tune = perPhoto.filter((e) => e.split === 'tune')
  const holdout = perPhoto.filter((e) => e.split === 'holdout')

  return {
    detectorId,
    iouThreshold,
    splitLeaks: findGymSplitLeaks(entries.map((e) => e.photo)),
    perPhoto,
    bySplit: {
      tune: tune.length > 0 ? aggregatePhotos(tune) : null,
      holdout: holdout.length > 0 ? aggregatePhotos(holdout) : null,
    },
    overall: aggregatePhotos(perPhoto),
  }
}

export interface BenchmarkCase {
  photo: PhotoLabel
  image: ImageData
  request: DetectRequest
}

export async function runDetectorBenchmark(
  detector: HoldDetector,
  cases: readonly BenchmarkCase[],
  options: EvaluateOptions = {},
): Promise<DatasetEvaluationReport> {
  const entries: { photo: PhotoLabel; result: DetectionResult }[] = []
  for (const c of cases) {
    const result = await detector.detect(c.image, c.request)
    entries.push({ photo: c.photo, result })
  }
  return evaluateDataset(detector.id, entries, options)
}

const pct = (n: number | null) => (n == null ? '   -  ' : `${(n * 100).toFixed(1).padStart(5)}%`)
const num3 = (n: number | null) => (n == null ? '  -  ' : n.toFixed(3).padStart(5))
const endpointFmt = (correct: number, evaluated: number, acc: number | null) => {
  const val = evaluated === 0 || acc == null ? '-' : `${(acc * 100).toFixed(1)}%`
  return `${val.padStart(6)} (${correct}/${evaluated})`.padEnd(14)
}

export function formatEvaluationTable(report: DatasetEvaluationReport): string {
  const lines: string[] = []
  const rule =
    '-----------------------+---------------+---------+------------+--------+--------+--------+-------+---------+---------+----------------+----------------+------'
  lines.push(`Detector: ${report.detectorId} | IoU >= ${report.iouThreshold.toFixed(2)}`)
  if (report.splitLeaks.length > 0) {
    lines.push(`WARNING: gym split leakage detected: ${report.splitLeaks.join(', ')}`)
  }
  lines.push(
    'Photo                  | Gym           | Split   | TP/FP/FN   |    P   |    R   |   F1   |  IoU  | TypeAcc | RouteF1 | Start (c/n)    | Finish (c/n)   |    ms',
  )
  lines.push(rule)
  for (const p of report.perPhoto) {
    const counts = `${p.tp}/${p.fp}/${p.fn}`.padEnd(10)
    lines.push(
      `${p.photoId.slice(0, 22).padEnd(22)} | ${p.gym.slice(0, 13).padEnd(13)} | ${p.split.padEnd(7)} | ${counts} | ${pct(p.precision)} | ${pct(p.recall)} | ${pct(p.f1)} | ${num3(p.meanMaskIoU)} | ${pct(p.typeEvaluated > 0 ? p.typeAccuracy : null).padStart(7)} | ${pct(p.routeF1).padStart(7)} | ${endpointFmt(p.startCorrect, p.startEvaluated, p.startAccuracy)} | ${endpointFmt(p.finishCorrect, p.finishEvaluated, p.finishAccuracy)} | ${p.ms.toFixed(1).padStart(5)}`,
    )
  }
  lines.push(rule)
  const addSummary = (label: string, m: AggregateMetrics) => {
    const counts = `${m.tp}/${m.fp}/${m.fn}`.padEnd(10)
    lines.push(
      `${label.padEnd(22)} | ${String(m.photos + ' photos').padEnd(13)} | ${'-'.padEnd(7)} | ${counts} | ${pct(m.precision)} | ${pct(m.recall)} | ${pct(m.f1)} | ${num3(m.meanMaskIoU)} | ${pct(m.typeEvaluated > 0 ? m.typeAccuracy : null).padStart(7)} | ${pct(m.routeF1).padStart(7)} | ${endpointFmt(m.startCorrect, m.startEvaluated, m.startAccuracy)} | ${endpointFmt(m.finishCorrect, m.finishEvaluated, m.finishAccuracy)} | ${m.meanMs.toFixed(1).padStart(5)}`,
    )
  }
  if (report.bySplit.tune) addSummary('SPLIT: tune', report.bySplit.tune)
  if (report.bySplit.holdout) addSummary('SPLIT: holdout', report.bySplit.holdout)
  addSummary('OVERALL', report.overall)
  return lines.join('\n')
}
