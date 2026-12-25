import { describe, expect, it } from 'vitest'
import { applyHomography, computeHomography4Pt, estimateWallFromGrid, type Point2D } from './wall'

describe('wall perspective and scale (G-007)', () => {
  it('recovers a known projective warp accurately from synthetic grid correspondences', () => {
    // True warp: grid -> angled image view (perspective foreshortening at top).
    const gridCorners: [Point2D, Point2D, Point2D, Point2D] = [
      { x: 0, y: 0 },
      { x: 4, y: 0 },
      { x: 4, y: 4 },
      { x: 0, y: 4 },
    ]
    const imgCorners: [Point2D, Point2D, Point2D, Point2D] = [
      { x: 260, y: 120 },
      { x: 740, y: 135 },
      { x: 860, y: 820 },
      { x: 140, y: 810 },
    ]
    const forward = computeHomography4Pt(gridCorners, imgCorners)
    expect(forward).not.toBeNull()

    const gridPoints: Point2D[] = []
    const imagePoints: Point2D[] = []
    for (let gy = 0; gy <= 4; gy++) {
      for (let gx = 0; gx <= 4; gx++) {
        const gp = { x: gx, y: gy }
        const ip = applyHomography(forward!, gp)!
        gridPoints.push(gp)
        imagePoints.push(ip)
      }
    }

    const est = estimateWallFromGrid({
      imagePoints,
      gridPoints,
      metersPerGridUnit: 0.2,
    })
    expect(est.homography).not.toBeNull()
    expect(est.metersPerPixel).not.toBeNull()
    // Reproject an interior point and check accuracy.
    const testPt = applyHomography(forward!, { x: 2, y: 2 })!
    const recovered = applyHomography(est.homography!, testPt)!
    expect(recovered.x).toBeCloseTo(2, 4)
    expect(recovered.y).toBeCloseTo(2, 4)
    // Scale sanity: ~0.2 m per grid cell across ~150 px spacing.
    expect(est.metersPerPixel!.value).toBeGreaterThan(0.001)
    expect(est.metersPerPixel!.value).toBeLessThan(0.002)
  })

  it('returns null homography and scale when evidence is weak or missing', () => {
    // Fewer than 4 points
    expect(
      estimateWallFromGrid({
        imagePoints: [
          { x: 10, y: 10 },
          { x: 20, y: 10 },
        ],
        gridPoints: [
          { x: 0, y: 0 },
          { x: 1, y: 0 },
        ],
      }),
    ).toEqual({ homography: null, metersPerPixel: null })

    // Heavily corrupted / inconsistent points (no real grid)
    const bad = estimateWallFromGrid({
      imagePoints: [
        { x: 0, y: 0 },
        { x: 100, y: 5 },
        { x: 105, y: 100 },
        { x: 3, y: 98 },
        { x: 92, y: 12 }, // wildly wrong interior point
      ],
      gridPoints: [
        { x: 0, y: 0 },
        { x: 2, y: 0 },
        { x: 2, y: 2 },
        { x: 0, y: 2 },
        { x: 1, y: 1 },
      ],
    })
    expect(bad).toEqual({ homography: null, metersPerPixel: null })
  })
})
