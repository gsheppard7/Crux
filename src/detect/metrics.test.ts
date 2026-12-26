import { describe, expect, it } from 'vitest'
import { DetectionResultSchema, type DetectedHold, type DetectionResult } from '../contracts/detection'
import { legacyClassicalDetector } from './legacyDetector'
import {
  DatasetManifestSchema,
  evaluateDataset,
  evaluatePhoto,
  findGymSplitLeaks,
  formatEvaluationTable,
  holdMaskIoU,
  runDetectorBenchmark,
  type HoldLabel,
  type PhotoLabel,
} from './metrics'
import { createImageData } from './segment'

function makeLabel(overrides: Partial<HoldLabel> & Pick<HoldLabel, 'id' | 'center'>): HoldLabel {
  return {
    radius: 0.05,
    outline: null,
    type: 'jug',
    facingDeg: 0,
    routeId: 'r1',
    isStart: false,
    isFinish: false,
    color: '#ec4899',
    ...overrides,
  }
}

function makePred(overrides: Partial<DetectedHold> & Pick<DetectedHold, 'id' | 'center'>): DetectedHold {
  return {
    radius: 0.05,
    outline: null,
    color: '#ec4899',
    score: 0.8,
    types: [{ type: 'jug', p: 0.8 }],
    facing: { deg: 0, confidence: 0.6 },
    usage: { hand: true, foot: true },
    ...overrides,
  }
}

function makePhoto(holds: HoldLabel[], overrides: Partial<PhotoLabel> = {}): PhotoLabel {
  return {
    id: 'photo-1',
    imagePath: 'gym-a/wall-1.jpg',
    width: 1000,
    height: 1000,
    gym: 'Gym A',
    split: 'holdout',
    lighting: 'even',
    wallAngleDeg: 0,
    knownMeasurement: null,
    targetColor: 'pink',
    holds,
    ...overrides,
  }
}

function makeResult(
  holds: DetectedHold[],
  routes: DetectionResult['routes'] = [],
  ms = 12,
): DetectionResult {
  return {
    detectorId: 'test-detector',
    holds,
    routes,
    wall: { floorV: null, angleDeg: null, metersPerPixel: null, homography: null },
    warnings: [],
    ms,
  }
}

describe('holdMaskIoU', () => {
  it('returns 1 for identical circles and 0 for disjoint circles', () => {
    const a = { center: { u: 0.5, v: 0.5 }, radius: 0.05, outline: null }
    const b = { center: { u: 0.2, v: 0.2 }, radius: 0.05, outline: null }
    expect(holdMaskIoU(a, a)).toBeCloseTo(1, 3)
    expect(holdMaskIoU(a, b)).toBe(0)
  })

  it('computes polygon IoU accurately and accounts for image aspect ratio', () => {
    const sq = [
      { u: 0.4, v: 0.4 },
      { u: 0.6, v: 0.4 },
      { u: 0.6, v: 0.6 },
      { u: 0.4, v: 0.6 },
    ]
    const shifted = [
      { u: 0.5, v: 0.4 },
      { u: 0.7, v: 0.4 },
      { u: 0.7, v: 0.6 },
      { u: 0.5, v: 0.6 },
    ]
    // Intersection width 0.1, union width 0.3 → IoU = 1/3.
    const iou = holdMaskIoU(
      { center: { u: 0.5, v: 0.5 }, radius: 0.1, outline: sq },
      { center: { u: 0.6, v: 0.5 }, radius: 0.1, outline: shifted },
      1,
      60,
    )
    expect(iou).toBeCloseTo(1 / 3, 1)
  })
})

describe('evaluatePhoto', () => {
  it('reports 0 precision, recall, and F1 when there are no detections', () => {
    const photo = makePhoto([
      makeLabel({ id: 'l1', center: { u: 0.3, v: 0.5 }, isStart: true }),
      makeLabel({ id: 'l2', center: { u: 0.7, v: 0.2 }, isFinish: true }),
    ])
    const res = evaluatePhoto(photo, makeResult([]))
    expect(res.tp).toBe(0)
    expect(res.fp).toBe(0)
    expect(res.fn).toBe(2)
    expect(res.precision).toBe(0)
    expect(res.recall).toBe(0)
    expect(res.f1).toBe(0)
    expect(res.meanMaskIoU).toBe(0)
    expect(res.typeAccuracy).toBe(0)
    expect(res.routeF1).toBe(0)
  })

  it('counts duplicate detections on the same ground-truth hold as 1 TP and 1 FP', () => {
    const photo = makePhoto([makeLabel({ id: 'l1', center: { u: 0.5, v: 0.5 }, radius: 0.06 })])
    const result = makeResult(
      [
        makePred({ id: 'p1', center: { u: 0.5, v: 0.5 }, radius: 0.06 }),
        makePred({ id: 'p2', center: { u: 0.51, v: 0.5 }, radius: 0.06 }),
      ],
      [
        {
          id: 'prop-1',
          color: '#ec4899',
          holdIds: ['p1', 'p2'],
          startIds: [],
          finishIds: [],
          confidence: 0.8,
        },
      ],
    )
    const res = evaluatePhoto(photo, result)
    expect(res.tp).toBe(1)
    expect(res.fp).toBe(1)
    expect(res.fn).toBe(0)
    expect(res.precision).toBeCloseTo(0.5, 4)
    expect(res.recall).toBeCloseTo(1, 4)
    expect(res.f1).toBeCloseTo(2 / 3, 4)
    // Route proposal includes duplicate FP hold, lowering route-membership F1.
    expect(res.routeF1).toBeCloseTo(2 / 3, 4)
  })

  it('computes type accuracy ignoring unknown labels and evaluates route start/finish', () => {
    const photo = makePhoto([
      makeLabel({ id: 'l1', center: { u: 0.2, v: 0.7 }, type: 'jug', isStart: true }),
      makeLabel({ id: 'l2', center: { u: 0.5, v: 0.4 }, type: 'crimp' }),
      makeLabel({ id: 'l3', center: { u: 0.8, v: 0.2 }, type: 'unknown', isFinish: true }),
    ])
    const result = makeResult(
      [
        makePred({ id: 'p1', center: { u: 0.2, v: 0.7 }, types: [{ type: 'jug', p: 0.7 }] }),
        makePred({ id: 'p2', center: { u: 0.5, v: 0.4 }, types: [{ type: 'edge', p: 0.6 }] }),
        makePred({ id: 'p3', center: { u: 0.8, v: 0.2 }, types: [{ type: 'sloper', p: 0.4 }] }),
      ],
      [
        {
          id: 'prop-1',
          color: '#ec4899',
          holdIds: ['p1', 'p2', 'p3'],
          startIds: ['p1'],
          finishIds: ['p3'],
          confidence: 0.9,
        },
      ],
    )
    const res = evaluatePhoto(photo, result)
    expect(res.tp).toBe(3)
    expect(res.typeEvaluated).toBe(2)
    expect(res.typeCorrect).toBe(1)
    expect(res.typeAccuracy).toBeCloseTo(0.5, 4)
    expect(res.routeF1).toBeCloseTo(1, 4)
    expect(res.startCorrect).toBe(1)
    expect(res.finishCorrect).toBe(1)
  })

  it('rejects matches below the IoU 0.5 threshold', () => {
    const photo = makePhoto([makeLabel({ id: 'l1', center: { u: 0.5, v: 0.5 }, radius: 0.05 })])
    const result = makeResult([makePred({ id: 'p1', center: { u: 0.55, v: 0.5 }, radius: 0.05 })])
    const res = evaluatePhoto(photo, result)
    expect(res.tp).toBe(0)
    expect(res.fp).toBe(1)
    expect(res.fn).toBe(1)
  })

  it('uses separate denominators for start and finish accuracy on mixed labeled and unlabeled routes', () => {
    const photo = makePhoto([
      // Route r1: both start and finish labeled (both predicted correctly)
      makeLabel({ id: 'r1-s', routeId: 'r1', center: { u: 0.15, v: 0.8 }, isStart: true }),
      makeLabel({ id: 'r1-f', routeId: 'r1', center: { u: 0.15, v: 0.2 }, isFinish: true }),
      // Route r2: start labeled only (predicted wrong start)
      makeLabel({ id: 'r2-s', routeId: 'r2', center: { u: 0.38, v: 0.8 }, isStart: true }),
      makeLabel({ id: 'r2-m', routeId: 'r2', center: { u: 0.38, v: 0.2 } }),
      // Route r3: finish labeled only (predicted correctly)
      makeLabel({ id: 'r3-m', routeId: 'r3', center: { u: 0.62, v: 0.8 } }),
      makeLabel({ id: 'r3-f', routeId: 'r3', center: { u: 0.62, v: 0.2 }, isFinish: true }),
      // Route r4: neither start nor finish labeled
      makeLabel({ id: 'r4-a', routeId: 'r4', center: { u: 0.85, v: 0.8 } }),
      makeLabel({ id: 'r4-b', routeId: 'r4', center: { u: 0.85, v: 0.2 } }),
    ])
    const result = makeResult(
      [
        makePred({ id: 'p1s', center: { u: 0.15, v: 0.8 } }),
        makePred({ id: 'p1f', center: { u: 0.15, v: 0.2 } }),
        makePred({ id: 'p2s', center: { u: 0.38, v: 0.8 } }),
        makePred({ id: 'p2m', center: { u: 0.38, v: 0.2 } }),
        makePred({ id: 'p3m', center: { u: 0.62, v: 0.8 } }),
        makePred({ id: 'p3f', center: { u: 0.62, v: 0.2 } }),
        makePred({ id: 'p4a', center: { u: 0.85, v: 0.8 } }),
        makePred({ id: 'p4b', center: { u: 0.85, v: 0.2 } }),
      ],
      [
        { id: 'pr1', color: '#ec4899', holdIds: ['p1s', 'p1f'], startIds: ['p1s'], finishIds: ['p1f'], confidence: 0.9 },
        { id: 'pr2', color: '#ec4899', holdIds: ['p2s', 'p2m'], startIds: ['p2m'], finishIds: ['p2m'], confidence: 0.9 },
        { id: 'pr3', color: '#ec4899', holdIds: ['p3m', 'p3f'], startIds: ['p3m'], finishIds: ['p3f'], confidence: 0.9 },
        { id: 'pr4', color: '#ec4899', holdIds: ['p4a', 'p4b'], startIds: ['p4a'], finishIds: ['p4b'], confidence: 0.9 },
      ],
    )

    const res = evaluatePhoto(photo, result)
    expect(res.routeEvaluated).toBe(4)
    expect(res.startEvaluated).toBe(2)
    expect(res.startCorrect).toBe(1)
    expect(res.startAccuracy).toBeCloseTo(0.5, 4)
    expect(res.finishEvaluated).toBe(2)
    expect(res.finishCorrect).toBe(2)
    expect(res.finishAccuracy).toBeCloseTo(1.0, 4)

    const report = evaluateDataset('mock', [{ photo, result }])
    expect(report.overall.routeEvaluated).toBe(4)
    expect(report.overall.startEvaluated).toBe(2)
    expect(report.overall.startCorrect).toBe(1)
    expect(report.overall.startAccuracy).toBeCloseTo(0.5, 4)
    expect(report.overall.finishEvaluated).toBe(2)
    expect(report.overall.finishCorrect).toBe(2)
    expect(report.overall.finishAccuracy).toBeCloseTo(1.0, 4)

    const table = formatEvaluationTable(report)
    expect(table).toContain('Start (c/n)')
    expect(table).toContain('Finish (c/n)')
    expect(table).toContain('50.0% (1/2)')
    expect(table).toContain('100.0% (2/2)')
  })

  it('returns null start and finish accuracy when routes have no endpoint labels at all', () => {
    const photo = makePhoto([
      makeLabel({ id: 'l1', routeId: 'r1', center: { u: 0.3, v: 0.7 }, isStart: false, isFinish: false }),
      makeLabel({ id: 'l2', routeId: 'r1', center: { u: 0.7, v: 0.3 }, isStart: false, isFinish: false }),
    ])
    const result = makeResult(
      [
        makePred({ id: 'p1', center: { u: 0.3, v: 0.7 } }),
        makePred({ id: 'p2', center: { u: 0.7, v: 0.3 } }),
      ],
      [
        {
          id: 'prop-1',
          color: '#ec4899',
          holdIds: ['p1', 'p2'],
          startIds: ['p1'],
          finishIds: ['p2'],
          confidence: 0.8,
        },
      ],
    )

    const res = evaluatePhoto(photo, result)
    expect(res.routeEvaluated).toBe(1)
    expect(res.startEvaluated).toBe(0)
    expect(res.startCorrect).toBe(0)
    expect(res.startAccuracy).toBeNull()
    expect(res.finishEvaluated).toBe(0)
    expect(res.finishCorrect).toBe(0)
    expect(res.finishAccuracy).toBeNull()

    const report = evaluateDataset('mock', [{ photo, result }])
    expect(report.overall.startEvaluated).toBe(0)
    expect(report.overall.startAccuracy).toBeNull()
    expect(report.overall.finishEvaluated).toBe(0)
    expect(report.overall.finishAccuracy).toBeNull()

    const table = formatEvaluationTable(report)
    expect(table).toContain('- (0/0)')
    expect(table).not.toContain('0.0% (0/0)')
  })

  it('aggregates separate start and finish denominators across photos with mixed endpoint coverage', () => {
    const pStartOnly = makePhoto(
      [
        makeLabel({ id: 'a1', routeId: 'ra', center: { u: 0.3, v: 0.7 }, isStart: true }),
        makeLabel({ id: 'a2', routeId: 'ra', center: { u: 0.7, v: 0.3 } }),
      ],
      { id: 'start-only', gym: 'Gym S', split: 'tune' },
    )
    const pFinishOnly = makePhoto(
      [
        makeLabel({ id: 'b1', routeId: 'rb', center: { u: 0.3, v: 0.7 } }),
        makeLabel({ id: 'b2', routeId: 'rb', center: { u: 0.7, v: 0.3 }, isFinish: true }),
      ],
      { id: 'finish-only', gym: 'Gym F', split: 'holdout' },
    )
    const pUnlabeled = makePhoto(
      [
        makeLabel({ id: 'c1', routeId: 'rc', center: { u: 0.3, v: 0.7 } }),
        makeLabel({ id: 'c2', routeId: 'rc', center: { u: 0.7, v: 0.3 } }),
      ],
      { id: 'no-endpoints', gym: 'Gym U', split: 'holdout' },
    )

    const report = evaluateDataset('mock', [
      {
        photo: pStartOnly,
        result: makeResult(
          [makePred({ id: 'pa1', center: { u: 0.3, v: 0.7 } }), makePred({ id: 'pa2', center: { u: 0.7, v: 0.3 } })],
          [{ id: 'r1', color: '#ec4899', holdIds: ['pa1', 'pa2'], startIds: ['pa1'], finishIds: [], confidence: 0.9 }],
        ),
      },
      {
        photo: pFinishOnly,
        result: makeResult(
          [makePred({ id: 'pb1', center: { u: 0.3, v: 0.7 } }), makePred({ id: 'pb2', center: { u: 0.7, v: 0.3 } })],
          [{ id: 'r2', color: '#ec4899', holdIds: ['pb1', 'pb2'], startIds: [], finishIds: ['pb1'], confidence: 0.9 }],
        ),
      },
      {
        photo: pUnlabeled,
        result: makeResult(
          [makePred({ id: 'pc1', center: { u: 0.3, v: 0.7 } }), makePred({ id: 'pc2', center: { u: 0.7, v: 0.3 } })],
          [{ id: 'r3', color: '#ec4899', holdIds: ['pc1', 'pc2'], startIds: ['pc1'], finishIds: ['pc2'], confidence: 0.9 }],
        ),
      },
    ])

    expect(report.bySplit.tune!.startEvaluated).toBe(1)
    expect(report.bySplit.tune!.startAccuracy).toBeCloseTo(1, 4)
    expect(report.bySplit.tune!.finishEvaluated).toBe(0)
    expect(report.bySplit.tune!.finishAccuracy).toBeNull()

    expect(report.bySplit.holdout!.routeEvaluated).toBe(2)
    expect(report.bySplit.holdout!.startEvaluated).toBe(0)
    expect(report.bySplit.holdout!.startAccuracy).toBeNull()
    expect(report.bySplit.holdout!.finishEvaluated).toBe(1)
    expect(report.bySplit.holdout!.finishAccuracy).toBeCloseTo(0, 4)

    expect(report.overall.routeEvaluated).toBe(3)
    expect(report.overall.startEvaluated).toBe(1)
    expect(report.overall.startAccuracy).toBeCloseTo(1, 4)
    expect(report.overall.finishEvaluated).toBe(1)
    expect(report.overall.finishAccuracy).toBeCloseTo(0, 4)
  })

  it('returns null route and endpoint metrics when there are no labeled routes at all', () => {
    const photo = makePhoto([
      makeLabel({ id: 'u1', routeId: null, center: { u: 0.5, v: 0.5 } }),
    ])
    const res = evaluatePhoto(photo, makeResult([]))
    expect(res.routeEvaluated).toBe(0)
    expect(res.routeF1).toBeNull()
    expect(res.startEvaluated).toBe(0)
    expect(res.startAccuracy).toBeNull()
    expect(res.finishEvaluated).toBe(0)
    expect(res.finishAccuracy).toBeNull()
  })
})

describe('dataset splits, manifest, and formatting', () => {
  it('detects gym split leakage between tune and holdout', () => {
    const p1 = makePhoto([], { id: 'a1', gym: 'Apex Gym', split: 'tune' })
    const p2 = makePhoto([], { id: 'a2', gym: ' apex gym ', split: 'holdout' })
    const p3 = makePhoto([], { id: 'b1', gym: 'Boulder Co', split: 'holdout' })
    expect(findGymSplitLeaks([p1, p2, p3])).toEqual(['apex gym'])
    expect(findGymSplitLeaks([p1, p3])).toEqual([])
  })

  it('validates manifest schema and formats a per-photo and overall table', () => {
    const manifest = DatasetManifestSchema.parse({
      version: 1,
      name: 'smoke',
      photos: [
        makePhoto([makeLabel({ id: 'l1', center: { u: 0.5, v: 0.5 } })], { id: 't1', gym: 'Gym T', split: 'tune' }),
        makePhoto([makeLabel({ id: 'l2', center: { u: 0.5, v: 0.5 } })], { id: 'h1', gym: 'Gym H', split: 'holdout' }),
      ],
    })
    const report = evaluateDataset('mock', [
      { photo: manifest.photos[0]!, result: makeResult([makePred({ id: 'p1', center: { u: 0.5, v: 0.5 } })]) },
      { photo: manifest.photos[1]!, result: makeResult([]) },
    ])
    const table = formatEvaluationTable(report)
    expect(table).toContain('Detector: mock')
    expect(table).toContain('SPLIT: tune')
    expect(table).toContain('SPLIT: holdout')
    expect(table).toContain('OVERALL')
    expect(report.splitLeaks).toEqual([])
  })
})

describe('legacyClassicalDetector contract + determinism', () => {
  it('returns an empty result with a warning when color is null', async () => {
    const img = createImageData(120, 160, { r: 210, g: 200, b: 190 })
    const res = await legacyClassicalDetector.detect(img, { color: null })
    expect(DetectionResultSchema.safeParse(res).success).toBe(true)
    expect(res.holds).toHaveLength(0)
    expect(res.warnings.length).toBeGreaterThan(0)
  })

  it('produces identical deterministic metrics across two runs', async () => {
    const W = 240
    const H = 320
    const data = createImageData(W, H, { r: 210, g: 195, b: 175 })
    const drawDot = (cx: number, cy: number, r: number) => {
      for (let y = Math.floor(cy - r); y <= Math.ceil(cy + r); y++) {
        for (let x = Math.floor(cx - r); x <= Math.ceil(cx + r); x++) {
          if (Math.hypot(x - cx, y - cy) > r) continue
          const i = (y * W + x) * 4
          data.data[i] = 236
          data.data[i + 1] = 72
          data.data[i + 2] = 153
          data.data[i + 3] = 255
        }
      }
    }
    drawDot(W * 0.35, H * 0.6, 12)
    drawDot(W * 0.65, H * 0.3, 12)

    const photo = makePhoto(
      [
        makeLabel({ id: 'h1', center: { u: 0.35, v: 0.6 }, radius: 12 / W, isStart: true }),
        makeLabel({ id: 'h2', center: { u: 0.65, v: 0.3 }, radius: 12 / W, isFinish: true }),
      ],
      { width: W, height: H, targetColor: 'pink' },
    )

    const cases = [{ photo, image: data, request: { color: 'pink' as const, sensitivity: 0.6 } }]
    const r1 = await runDetectorBenchmark(legacyClassicalDetector, cases)
    const r2 = await runDetectorBenchmark(legacyClassicalDetector, cases)

    expect(r1.overall.tp).toBe(2)
    expect(r1.overall.f1).toBeCloseTo(1, 4)
    expect(r1.overall.tp).toBe(r2.overall.tp)
    expect(r1.overall.fp).toBe(r2.overall.fp)
    expect(r1.overall.fn).toBe(r2.overall.fn)
    expect(r1.overall.meanMaskIoU).toBeCloseTo(r2.overall.meanMaskIoU, 6)
    expect(r1.overall.typeAccuracy).toBeCloseTo(r2.overall.typeAccuracy, 6)
    expect(r1.overall.routeF1).toBeCloseTo(r2.overall.routeF1 ?? -1, 6)
  })
})
