import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen } from '@testing-library/react'
import App from './App'
import type { DetectedHold, DetectionResult } from './contracts/detection'
import { loadImageData, runDetector } from './integration/runDetector'
import { createEmptyRoute, createHold } from './model/route'
import type { Route } from './model/schema'

vi.mock('./integration/runDetector', () => ({ loadImageData: vi.fn(), runDetector: vi.fn() }))

const detected = (id: string, u: number, v: number): DetectedHold => ({
  id,
  center: { u, v },
  radius: 0.03,
  outline: null,
  color: '#ec4899',
  score: 0.9,
  types: [{ type: 'jug', p: 0.5 }],
  facing: null,
  usage: { hand: true, foot: true },
})

/** One or two routes of two holds each. */
const detection = (routes: 1 | 2): DetectionResult => ({
  detectorId: 'fake',
  holds: [detected('a1', 0.2, 0.8), detected('a2', 0.2, 0.2), detected('b1', 0.8, 0.8), detected('b2', 0.8, 0.2)],
  routes: ['a', 'b'].slice(0, routes).map((r) => ({
    id: r,
    color: '#ec4899',
    holdIds: [`${r}1`, `${r}2`],
    startIds: [`${r}1`],
    finishIds: [`${r}2`],
    confidence: 0.9,
  })),
  wall: { floorV: 0.95, angleDeg: null, metersPerPixel: null, homography: null },
  warnings: [],
  ms: 1,
})

const climb = (): Route => ({
  ...createEmptyRoute({ id: 'detect', image: { name: 'wall.jpg', width: 1000, height: 1000, dataUrl: 'data:image/png;base64,AAAA' } }),
  holds: [createHold({ id: 'mine', label: '1', u: 0.5, v: 0.5 })],
})

const EDITS: [string, () => void][] = [
  ['the holds are cleared', () => void fireEvent.click(screen.getByRole('button', { name: 'Clear holds' }))],
  ['the wall angle changes', () => void fireEvent.change(screen.getByLabelText('Wall angle degrees'), { target: { value: '20' } })],
]

/** Click Run detection and let its promises settle. */
const runDetection = () =>
  act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Run detection' }))
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
const holdCount = () => Number(/\((\d+)\)/.exec(screen.getByText(/^Holds \(\d+\)/).textContent ?? '')?.[1])
const proposals = () => screen.queryByRole('list', { name: 'Route proposals' })

beforeEach(() => {
  vi.mocked(loadImageData).mockReset().mockResolvedValue({ width: 1, height: 1 } as ImageData)
  vi.mocked(runDetector).mockReset()
})

describe('editing the route while a detection is pending', () => {
  it.each(EDITS)('discards a running detection when %s', async (_name, edit) => {
    let finish: (r: DetectionResult) => void = () => {}
    vi.mocked(runDetector).mockReturnValue(new Promise((resolve) => (finish = resolve)))
    render(<App initialRoute={climb} />)
    await runDetection()
    edit()
    const before = holdCount()
    await act(async () => finish(detection(1)))
    expect(holdCount()).toBe(before)
    expect(screen.getByText(/changed during detection/)).toBeInTheDocument()
  })

  it.each(EDITS)('withdraws the route choices when %s', async (_name, edit) => {
    vi.mocked(runDetector).mockResolvedValue(detection(2))
    render(<App initialRoute={climb} />)
    await runDetection()
    expect(proposals()).toBeInTheDocument()
    edit()
    expect(proposals()).not.toBeInTheDocument()
  })

  it('keeps the summary after applying a result, which itself changes holds and the floor', async () => {
    vi.mocked(runDetector).mockResolvedValue(detection(1))
    render(<App initialRoute={climb} />)
    await runDetection()
    expect(holdCount()).toBe(3)
    // The second run also replaces the holds found by the first.
    await runDetection()
    expect(holdCount()).toBe(3)
    expect(screen.getByText(/2 holds outside it left out/)).toBeInTheDocument()
  })
})
