import 'fake-indexeddb/auto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import App from './App'
import type { DetectedHold, DetectionResult } from './contracts/detection'
import { loadImageData, runDetector } from './integration/runDetector'
import { readImageFile } from './lib/imageFile'
import { createEmptyRoute, createHold } from './model/route'
import type { Route, RouteImage } from './model/schema'
import { serializeRoute } from './model/serialize'
import { sampleRoutes } from './samples/sampleRoutes'
import { DRAFT_STORAGE_KEY } from './state/useRouteEditor'
import { stubMediaQueries } from './test/media'

vi.mock('./integration/runDetector', () => ({ loadImageData: vi.fn(), runDetector: vi.fn() }))
vi.mock('./lib/imageFile', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./lib/imageFile')>()),
  readImageFile: vi.fn(),
}))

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

/** Up to two routes of two holds each. */
const detection = (routes: 0 | 1 | 2): DetectionResult => ({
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
  [
    'the holds are cleared',
    () => {
      fireEvent.click(screen.getByRole('button', { name: 'More actions' }))
      fireEvent.click(screen.getByRole('button', { name: 'Clear holds' }))
    },
  ],
  ['the wall angle changes', () => void fireEvent.change(screen.getByLabelText('Wall angle degrees'), { target: { value: '20' } })],
]

const goTo = (step: string) =>
  fireEvent.click(within(screen.getByRole('navigation', { name: 'Studio steps' })).getByRole('button', { name: step }))

/** Tap Detect again and let its promises settle. */
const runDetection = () =>
  act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Detect again' }))
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
const holdCount = () => Number(/\((\d+)\)/.exec(screen.getByText(/^Holds \(\d+\)/).textContent ?? '')?.[1])
const proposals = () => screen.queryByRole('list', { name: 'Route proposals' })

const photo = (name: string): RouteImage => ({ name, width: 1000, height: 1000, dataUrl: `data:image/png;base64,${btoa(name)}` })

beforeEach(() => {
  vi.mocked(loadImageData).mockReset().mockResolvedValue({ width: 1, height: 1 } as ImageData)
  vi.mocked(runDetector).mockReset()
  vi.mocked(readImageFile)
    .mockReset()
    .mockImplementation(async (file) => photo(file.name))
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

const pause = (ms: number) => act(() => new Promise<void>((resolve) => setTimeout(resolve, ms)))
/**
 * Let a chosen photo appear, then wait longer than the short delay before a
 * scan. These are two steps because `act` only renders when it ends, and the
 * delay starts once the photo has rendered.
 */
const settle = async () => {
  await pause(0)
  await pause(120)
}
const jpeg = (name: string) => new File(['x'], name, { type: 'image/jpeg' })
const choosePhoto = async (name = 'new.jpg') => {
  fireEvent.change(screen.getByTestId('image-input'), { target: { files: [jpeg(name)] } })
  await settle()
}
const emptyClimb = () => createEmptyRoute({ id: 'auto', image: photo('old.jpg') })
const undo = () => fireEvent.click(screen.getByRole('button', { name: /Undo/ }))
const redo = () => fireEvent.click(screen.getByRole('button', { name: /Redo/ }))
const shownPhoto = () => screen.getByAltText('Wall photo').getAttribute('src')

describe.each<[string, string[] | null]>([
  ['desktop', null],
  ['a phone', ['max-width', 'coarse']],
])('scanning a new photo on %s', (_name, media) => {
  beforeEach(() => stubMediaQueries(media))
  afterEach(() => stubMediaQueries(null))

  it('finds and applies the holds once, without another tap', async () => {
    vi.mocked(runDetector).mockResolvedValue(detection(1))
    render(<App initialRoute={emptyClimb} />)
    await choosePhoto()
    // The holds of the other route are kept too, but outside this one.
    expect(holdCount()).toBe(4)
    expect(screen.getByText('2 holds on route')).toBeVisible()
    expect(vi.mocked(runDetector).mock.calls[0][2]).toMatchObject({ color: null, includeOtherColors: true })
    expect(screen.getByRole('radio', { name: 'Feet follow hands', hidden: true })).toHaveAttribute('aria-checked', 'true')
    goTo('Beta')
    expect(screen.getByRole('button', { name: /Find beta/ })).toBeEnabled()
    await settle()
    expect(runDetector).toHaveBeenCalledTimes(1)
  })

  it('scans a dropped photo', async () => {
    vi.mocked(runDetector).mockResolvedValue(detection(1))
    render(<App initialRoute={emptyClimb} />)
    fireEvent.drop(screen.getByRole('application', { name: 'Hold annotation canvas' }), { dataTransfer: { files: [jpeg('drop.jpg')] } })
    await settle()
    expect(holdCount()).toBe(4)
    expect(runDetector).toHaveBeenCalledTimes(1)
  })

  it('scans a new route started from a photo', async () => {
    vi.mocked(runDetector).mockResolvedValue(detection(1))
    render(<App initialRoute={climb} />)
    await choosePhoto()
    expect(runDetector).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'New route from photo' }))
    await settle()
    expect(holdCount()).toBe(4)
    expect(runDetector).toHaveBeenCalledTimes(1)
  })

  it('does not scan a photo put back under existing holds', async () => {
    render(<App initialRoute={climb} />)
    await choosePhoto()
    fireEvent.click(screen.getByRole('button', { name: 'Keep 1 holds' }))
    await settle()
    expect(shownPhoto()).toBe(photo('new.jpg').dataUrl)
    expect(holdCount()).toBe(1)
    expect(runDetector).not.toHaveBeenCalled()
  })

  it('shows progress, then says when there is a choice of routes', async () => {
    let finish: (r: DetectionResult) => void = () => {}
    vi.mocked(runDetector).mockReturnValue(new Promise((resolve) => (finish = resolve)))
    render(<App initialRoute={emptyClimb} />)
    await choosePhoto()
    expect(screen.getByText('Finding holds…')).toBeVisible()
    expect(screen.getByTestId('scan-veil')).toBeInTheDocument()
    await act(async () => finish(detection(2)))
    expect(screen.queryByTestId('scan-veil')).not.toBeInTheDocument()
    expect(screen.getByText(/Best match selected/)).toBeVisible()
  })

  it.each<[string, () => void]>([
    ['No route found', () => vi.mocked(runDetector).mockResolvedValue(detection(0))],
    ['Scan failed', () => vi.mocked(runDetector).mockRejectedValue(new Error('broken'))],
  ])('offers another try after “%s”', async (title, prepare) => {
    prepare()
    render(<App initialRoute={emptyClimb} />)
    await choosePhoto()
    expect(screen.getByText(title)).toBeVisible()
    expect(holdCount()).toBe(0)
    expect(screen.getByRole('button', { name: 'Detect again' })).toBeEnabled()
    expect(screen.getByRole('button', { name: 'Add holds by tapping' })).toBeEnabled()
  })

  it('does not scan again on undo or redo', async () => {
    vi.mocked(runDetector).mockResolvedValue(detection(1))
    render(<App initialRoute={emptyClimb} />)
    await choosePhoto()
    undo()
    await settle()
    expect(holdCount()).toBe(0)
    expect(shownPhoto()).toBe(photo('new.jpg').dataUrl)
    undo()
    await settle()
    expect(shownPhoto()).toBe(photo('old.jpg').dataUrl)
    redo()
    await settle()
    expect(runDetector).toHaveBeenCalledTimes(1)
  })

  it('drops a scan when its photo is undone, and does not restart it on redo', async () => {
    let finish: (r: DetectionResult) => void = () => {}
    vi.mocked(runDetector).mockReturnValue(new Promise((resolve) => (finish = resolve)))
    render(<App initialRoute={emptyClimb} />)
    await choosePhoto()
    undo()
    await act(async () => finish(detection(1)))
    expect(holdCount()).toBe(0)
    redo()
    await settle()
    expect(shownPhoto()).toBe(photo('new.jpg').dataUrl)
    expect(holdCount()).toBe(0)
    expect(runDetector).toHaveBeenCalledTimes(1)
  })

  it('discards a scan when the wall settings change, and does not restart it when that is undone', async () => {
    let finish: (r: DetectionResult) => void = () => {}
    vi.mocked(runDetector).mockReturnValue(new Promise((resolve) => (finish = resolve)))
    render(<App initialRoute={emptyClimb} />)
    await choosePhoto()
    expect(runDetector).toHaveBeenCalledTimes(1)
    const angle = () => screen.getByLabelText<HTMLInputElement>('Wall angle degrees').value
    const original = angle()
    fireEvent.change(screen.getByLabelText('Wall angle degrees'), { target: { value: '20' } })
    expect(angle()).toBe('20')
    await settle()
    expect(screen.queryByTestId('scan-veil')).not.toBeInTheDocument()
    undo()
    expect(angle()).toBe(original)
    await settle()
    await act(async () => finish(detection(1)))
    expect(shownPhoto()).toBe(photo('new.jpg').dataUrl)
    expect(holdCount()).toBe(0)
    expect(screen.queryByText(/^Found/)).not.toBeInTheDocument()
    expect(runDetector).toHaveBeenCalledTimes(1)
  })

  it('keeps a running scan through a wall edit that changes nothing', async () => {
    let finish: (r: DetectionResult) => void = () => {}
    vi.mocked(runDetector).mockReturnValue(new Promise((resolve) => (finish = resolve)))
    render(<App initialRoute={emptyClimb} />)
    await choosePhoto()
    fireEvent.click(screen.getByRole('radio', { name: 'Vertical', hidden: true }))
    await settle()
    await act(async () => finish(detection(1)))
    expect(holdCount()).toBe(4)
    expect(runDetector).toHaveBeenCalledTimes(1)
  })

  it('discards a scan that finishes after another climb was opened', async () => {
    let finish: (r: DetectionResult) => void = () => {}
    vi.mocked(runDetector).mockReturnValue(new Promise((resolve) => (finish = resolve)))
    render(<App initialRoute={emptyClimb} />)
    await choosePhoto()
    fireEvent.change(screen.getByLabelText('Load sample route'), { target: { value: sampleRoutes[0].id } })
    expect(holdCount()).toBe(12)
    await act(async () => finish(detection(1)))
    expect(holdCount()).toBe(12)
  })

  it('does not scan the photo of a restored draft', async () => {
    localStorage.setItem(DRAFT_STORAGE_KEY, serializeRoute({ ...emptyClimb(), id: 'auto-draft' }, { embedImage: true }))
    render(<App />)
    await settle()
    expect(shownPhoto()).toBe(photo('old.jpg').dataUrl)
    expect(screen.getByText('No holds yet')).toBeVisible()
    expect(runDetector).not.toHaveBeenCalled()
  })
})
