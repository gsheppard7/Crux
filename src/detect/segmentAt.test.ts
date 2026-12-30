import { describe, expect, it } from 'vitest'
import { DetectedHoldSchema } from '../contracts/detection'
import { hexToRgb } from './color'
import { createImageData } from './segment'
import { segmentHoldAt } from './segmentAt'

const wall = () => createImageData(360, 240, hexToRgb('#a6a6a6'))

function disc(image: ImageData, x: number, y: number, radius: number, color: string) {
  const { r, g, b } = hexToRgb(color)
  for (let py = Math.max(0, y - radius); py <= Math.min(image.height - 1, y + radius); py++) {
    for (let px = Math.max(0, x - radius); px <= Math.min(image.width - 1, x + radius); px++) {
      if ((px - x) ** 2 + (py - y) ** 2 <= radius ** 2) {
        image.data.set([r, g, b, 255], (py * image.width + px) * 4)
      }
    }
  }
}

describe('segmentHoldAt', () => {
  it.each(['#eb3570', '#19191a', '#9a9a9a'])('outlines a centered %s hold and returns its actual color', (color) => {
    const image = wall()
    disc(image, 180, 120, 16, color)
    const hold = DetectedHoldSchema.parse(segmentHoldAt(image, { u: 0.5, v: 0.5 }))
    expect(hold.color).toBe(color)
    expect(hold.radius * image.width).toBeCloseTo(16.5)
    expect(hold.outline!.length).toBeGreaterThan(10)
    expect(hold.types.length).toBeGreaterThan(0)
  })

  it('snaps from just outside the edge without painting over the wall', () => {
    const image = wall()
    disc(image, 90, 120, 14, '#ffc21f')
    const point = { u: 107 / 360, v: 0.5 }
    const result = segmentHoldAt(image, point, { color: '#ffc21f' })
    expect(result?.center.u).toBeCloseTo(0.25, 2)
    expect(result?.color).toBe('#ffc21f')
    expect(segmentHoldAt(image, { u: 0.25, v: 0.5 }, { maxRadius: 0.02 })).toBeNull()
  })

  it.each(['#1440dd', '#aa0033'])('keeps the tapped hold separate from a touching %s neighbor', (color) => {
    const image = wall()
    disc(image, 180, 120, 12, '#aa0033')
    disc(image, 204, 120, 12, color)
    const result = segmentHoldAt(image, { u: 0.5, v: 0.5 })
    expect(result?.center.u).toBeCloseTo(0.5, 2)
    expect(result?.color).toBe('#aa0033')
    expect(Math.max(...result!.outline!.map(p => p.u * image.width))).toBeLessThan(194)
  })

  it('returns null on a blank wall or outside the image', () => {
    expect(segmentHoldAt(wall(), { u: 0.5, v: 0.5 })).toBeNull()
    expect(segmentHoldAt(wall(), { u: 0, v: 1 })).toBeNull()
    expect(segmentHoldAt(wall(), { u: -1, v: 0 })).toBeNull()
  })

  it('clips a real contour at the left photo edge', () => {
    const image = wall()
    disc(image, 3, 90, 15, '#0363ad')
    const hold = DetectedHoldSchema.parse(segmentHoldAt(image, { u: 0, v: 90 / 240 }))
    expect(hold.center.u).toBeLessThan(0.04)
    expect(Math.min(...hold.outline!.map(p => p.u))).toBeLessThan(0.003)
  })

  it('uses width for the radius and separate axes on a 2400 px portrait, deterministically', () => {
    const image = createImageData(1200, 2400, hexToRgb('#777777'))
    disc(image, 300, 1800, 49, '#2266dd')
    const point = { u: 0.25, v: 0.75 }
    const hold = DetectedHoldSchema.parse(segmentHoldAt(image, point))
    expect(hold.center.u).toBeCloseTo(0.25, 2)
    expect(hold.center.v).toBeCloseTo(0.75, 2)
    expect(hold.radius).toBeCloseTo(49 / 1200, 2)
    expect(segmentHoldAt(image, point)).toEqual(hold)
  })
})
