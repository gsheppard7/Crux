import { useState } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import type { DetectedHold, DetectionResult, RouteProposal } from '../contracts/detection'
import type { Rgb } from '../integration/holdColor'
import { chooseColorRoute } from '../integration/holdTools'
import { loadImageData, runDetector } from '../integration/runDetector'
import { createEmptyRoute, createHold, mergeDetected, moveHold } from '../model/route'
import type { Hold, Route } from '../model/schema'
import { DetectPanel } from './DetectPanel'

vi.mock('../integration/runDetector', () => ({ loadImageData: vi.fn(), runDetector: vi.fn() }))

const PINK = '#ec4899'
const BLUE = '#3b82f6'

const detected = (id: string, u: number, v: number, color: string): DetectedHold => ({
  id,
  center: { u, v },
  radius: 0.03,
  outline: null,
  color,
  score: 0.9,
  types: [{ type: 'jug', p: 0.5 }],
  facing: null,
  usage: { hand: true, foot: true },
})

const PINK_ROUTE: RouteProposal = { id: 'route-1', color: PINK, holdIds: ['p1', 'p2', 'p3'], startIds: ['p1'], finishIds: ['p3'], confidence: 0.92 }
const BLUE_ROUTE: RouteProposal = { id: 'route-2', color: BLUE, holdIds: ['b1', 'b2'], startIds: ['b1'], finishIds: ['b2'], confidence: 0.71 }

const detection = (routes: RouteProposal[]): DetectionResult => ({
  detectorId: 'fake',
  holds: [
    detected('p1', 0.2, 0.8, PINK),
    detected('p2', 0.25, 0.5, PINK),
    detected('p3', 0.3, 0.2, PINK),
    detected('b1', 0.8, 0.7, BLUE),
    detected('b2', 0.7, 0.3, BLUE),
  ],
  routes,
  wall: { floorV: 0.9, angleDeg: null, metersPerPixel: null, homography: null },
  warnings: [],
  ms: 1,
})

const photo = (dataUrl: string) => ({ name: 'wall.jpg', width: 1000, height: 1000, dataUrl })
const emptyRoute = (): Route => createEmptyRoute({ image: photo('data:one'), id: 'climb-1' })

let current: Route
let update: (fn: (r: Route) => Route) => void
const applied = vi.fn()

function Harness({ initial, sampledColor = null }: { initial: Route; sampledColor?: Rgb | null }) {
  const [route, setRoute] = useState(initial)
  const [revision, setRevision] = useState(0)
  return (
    <>
      <DetectPanel
        route={route}
        revision={revision}
        onApply={(holds, floorV, replace, { startHoldIds, finishHoldIds }) => {
          applied()
          setRoute((r) => mergeDetected(r, { holds, floorV, startHoldIds, finishHoldIds }, replace))
        }}
        onChooseColor={(ids) => setRoute((r) => chooseColorRoute(r, ids))}
        pickMode={false}
        onRequestPick={() => {}}
        sampledColor={sampledColor}
        onClearSample={() => {}}
      />
      <Probe route={route} onUpdate={setRoute} />
      <button type="button" onClick={() => setRevision((n) => n + 1)}>
        Mark replaced
      </button>
    </>
  )
}

function capture(route: Route, onUpdate: typeof update) {
  current = route
  update = onUpdate
}

/** Hands the current route to the test. */
function Probe({ route, onUpdate }: { route: Route; onUpdate: typeof update }) {
  return (
    <button type="button" onClick={() => capture(route, onUpdate)}>
      Probe
    </button>
  )
}

function readRoute(): Route {
  fireEvent.click(screen.getByRole('button', { name: 'Probe' }))
  return current
}

function changeRoute(fn: (r: Route) => Route) {
  readRoute()
  act(() => update(fn))
}

/** Open an edited copy of the climb: same ID and photo, one hold of the user's own. */
function replaceWithEditedCopy() {
  changeRoute((r) => ({ ...r, holds: [createHold({ id: 'copy', label: '1', u: 0.5, v: 0.5 })] }))
  fireEvent.click(screen.getByRole('button', { name: 'Mark replaced' }))
}

/** Tap Detect again and let its promises settle. */
async function detect() {
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Detect again' }))
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
}

/** The color sheet. A detection closes it. */
const openColor = () => fireEvent.click(screen.getByRole('button', { name: /^Route color/, expanded: false }))

const positions = (holds: Hold[]) => holds.map((h) => h.u)
const positionsOf = (route: Route, ids: string[]) => positions(route.holds.filter((h) => ids.includes(h.id)))
const proposals = () => within(screen.getByRole('list', { name: 'Route proposals' })).getAllByRole('button')

beforeEach(() => {
  applied.mockReset()
  vi.mocked(loadImageData).mockReset().mockResolvedValue({ width: 1, height: 1 } as ImageData)
  vi.mocked(runDetector).mockReset()
})

describe('choosing a proposal', () => {
  it('waits for a choice, then applies the second proposal with its start and finish', async () => {
    vi.mocked(runDetector).mockResolvedValue(detection([PINK_ROUTE, BLUE_ROUTE]))
    render(<Harness initial={emptyRoute()} />)
    await detect()

    expect(applied).not.toHaveBeenCalled()
    expect(proposals()).toHaveLength(2)
    expect(proposals()[0]).toHaveTextContent(/Pink · 3 holds.*about 92% confidence/)
    expect(proposals()[1]).toHaveTextContent(/Blue · 2 holds.*starts right, finishes right.*about 71% confidence \(low\)/)
    expect(screen.getByText(/not measured accuracy/)).toBeInTheDocument()

    fireEvent.click(proposals()[1])
    const route = readRoute()
    expect(positions(route.holds)).toEqual([0.8, 0.7])
    expect(route.holds.every((h) => h.inRoute && h.source === 'model')).toBe(true)
    expect(positionsOf(route, route.startHoldIds)).toEqual([0.8])
    expect(positionsOf(route, route.finishHoldIds)).toEqual([0.7])
    expect(route.wall.floorV).toBe(0.9)
    expect(applied).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('list', { name: 'Route proposals' })).not.toBeInTheDocument()
  })

  it('leaves the route alone when the user keeps the current holds', async () => {
    vi.mocked(runDetector).mockResolvedValue(detection([PINK_ROUTE, BLUE_ROUTE]))
    const initial = emptyRoute()
    render(<Harness initial={initial} />)
    await detect()
    fireEvent.click(screen.getByRole('button', { name: 'Keep current holds' }))
    expect(screen.queryByRole('list', { name: 'Route proposals' })).not.toBeInTheDocument()
    expect(readRoute()).toEqual(initial)
  })

  it('applies a single proposal without another step', async () => {
    vi.mocked(runDetector).mockResolvedValue(detection([PINK_ROUTE]))
    render(<Harness initial={emptyRoute()} />)
    await detect()
    expect(positions(readRoute().holds)).toEqual([0.2, 0.25, 0.3])
    expect(screen.getByText(/2 holds outside it left out/)).toBeInTheDocument()
    expect(screen.queryByText(/Low confidence/)).not.toBeInTheDocument()
  })

  it('keeps holds outside the route as off-route when asked', async () => {
    vi.mocked(runDetector).mockResolvedValue(detection([PINK_ROUTE]))
    render(<Harness initial={emptyRoute()} />)
    openColor()
    fireEvent.click(screen.getByRole('button', { name: 'Advanced settings' }))
    fireEvent.click(screen.getByRole('checkbox', { name: 'Include holds outside the route' }))
    await detect()
    expect(readRoute().holds.map((h) => h.inRoute)).toEqual([true, true, true, false, false])
  })

  it('keeps them without asking when feet follow hands, because they cannot become footholds', async () => {
    vi.mocked(runDetector).mockResolvedValue(detection([PINK_ROUTE]))
    render(<Harness initial={{ ...emptyRoute(), footRule: 'route-only' }} />)
    await detect()
    expect(vi.mocked(runDetector).mock.lastCall?.[2].includeOtherColors).toBe(true)
    expect(readRoute().holds.map((h) => h.inRoute)).toEqual([true, true, true, false, false])
  })

  it('warns when the applied proposal has low confidence', async () => {
    vi.mocked(runDetector).mockResolvedValue(detection([BLUE_ROUTE]))
    render(<Harness initial={emptyRoute()} />)
    await detect()
    expect(screen.getByText(/Low confidence/)).toBeInTheDocument()
  })
})

describe('protecting existing work', () => {
  it('changes nothing when there are no proposals', async () => {
    vi.mocked(runDetector).mockResolvedValue(detection([]))
    const manual = createHold({ id: 'mine', label: '1', u: 0.5, v: 0.5 })
    const auto = createHold({ id: 'auto', label: '2', u: 0.6, v: 0.6, source: 'model' })
    const initial: Route = { ...emptyRoute(), holds: [manual, auto], startHoldIds: ['mine'], finishHoldIds: ['auto'] }
    render(<Harness initial={initial} />)
    await detect()
    expect(screen.getByText(/No route found, so your holds were not changed/)).toBeInTheDocument()
    expect(applied).not.toHaveBeenCalled()
    expect(readRoute()).toEqual(initial)
  })

  it('keeps a corrected hold when detection runs again', async () => {
    vi.mocked(runDetector).mockResolvedValue(detection([PINK_ROUTE]))
    render(<Harness initial={emptyRoute()} />)
    await detect()
    const id = readRoute().holds[1].id
    changeRoute((r) => moveHold(r, id, { u: 0.255, v: 0.505 }))
    await detect()

    const route = readRoute()
    expect(applied).toHaveBeenCalledTimes(2)
    expect(route.holds).toHaveLength(3)
    expect(route.holds.find((h) => h.id === id)).toMatchObject({ u: 0.255, v: 0.505, source: 'manual' })
  })

  it.each<[string, (r: Route) => Route]>([
    ['photo', (r) => ({ ...r, image: photo('data:two') })],
    ['climb', (r) => ({ ...r, id: 'climb-2' })],
  ])('discards a result that arrives after the %s changed', async (_name, change) => {
    let finish: (r: DetectionResult) => void = () => {}
    vi.mocked(runDetector).mockReturnValue(new Promise((resolve) => (finish = resolve)))
    render(<Harness initial={emptyRoute()} />)
    await detect()
    changeRoute(change)
    await act(async () => finish(detection([PINK_ROUTE])))

    expect(applied).not.toHaveBeenCalled()
    expect(readRoute().holds).toEqual([])
    expect(screen.getByText(/changed during detection/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Detect again' })).toBeEnabled()
  })

  it.each<[string, (r: Route) => Route]>([
    ['photo', (r) => ({ ...r, image: photo('data:two') })],
    ['climb', (r) => ({ ...r, id: 'climb-2' })],
  ])('withdraws waiting choices when the %s changes', async (_name, change) => {
    vi.mocked(runDetector).mockResolvedValue(detection([PINK_ROUTE, BLUE_ROUTE]))
    render(<Harness initial={emptyRoute()} />)
    await detect()
    expect(proposals()).toHaveLength(2)
    changeRoute(change)
    expect(screen.queryByRole('list', { name: 'Route proposals' })).not.toBeInTheDocument()

    // Going back to the first photo and climb must not bring the old choices back.
    changeRoute(emptyRoute)
    expect(screen.queryByRole('list', { name: 'Route proposals' })).not.toBeInTheDocument()
  })

  it('discards a result when the climb changed and changed back during detection', async () => {
    let finish: (r: DetectionResult) => void = () => {}
    vi.mocked(runDetector).mockReturnValue(new Promise((resolve) => (finish = resolve)))
    render(<Harness initial={emptyRoute()} />)
    await detect()
    changeRoute((r) => ({ ...r, id: 'climb-2' }))
    changeRoute(emptyRoute)
    await act(async () => finish(detection([PINK_ROUTE])))

    expect(applied).not.toHaveBeenCalled()
    expect(readRoute().holds).toEqual([])
    expect(screen.getByText(/changed during detection/)).toBeInTheDocument()
  })
})

describe('replacing the climb with an edited copy that shares its ID and photo', () => {
  it('discards a detection that was still running', async () => {
    let finish: (r: DetectionResult) => void = () => {}
    vi.mocked(runDetector).mockReturnValue(new Promise((resolve) => (finish = resolve)))
    render(<Harness initial={emptyRoute()} />)
    await detect()
    replaceWithEditedCopy()
    await act(async () => finish(detection([PINK_ROUTE])))

    expect(applied).not.toHaveBeenCalled()
    expect(readRoute().holds.map((h) => h.id)).toEqual(['copy'])
    expect(screen.getByText(/changed during detection/)).toBeInTheDocument()
  })

  it('withdraws choices already shown, which an ordinary edit does not', async () => {
    vi.mocked(runDetector).mockResolvedValue(detection([PINK_ROUTE, BLUE_ROUTE]))
    render(<Harness initial={emptyRoute()} />)
    await detect()
    changeRoute((r) => ({ ...r, name: 'Renamed' }))
    expect(proposals()).toHaveLength(2)
    replaceWithEditedCopy()
    expect(screen.queryByRole('list', { name: 'Route proposals' })).not.toBeInTheDocument()
    expect(applied).not.toHaveBeenCalled()
  })
})

describe('advanced settings', () => {
  it('stay behind a disclosure and keep their values when it closes', async () => {
    vi.mocked(runDetector).mockResolvedValue(detection([]))
    render(<Harness initial={emptyRoute()} />)
    expect(screen.queryByRole('slider', { name: /Sensitivity/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument()

    openColor()
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument()
    const disclosure = screen.getByRole('button', { name: 'Advanced settings', expanded: false })
    fireEvent.click(disclosure)
    fireEvent.change(screen.getByRole('slider', { name: /Sensitivity/ }), { target: { value: '0.8' } })
    fireEvent.click(disclosure)
    expect(screen.queryByRole('slider', { name: /Sensitivity/ })).not.toBeInTheDocument()

    await detect()
    expect(vi.mocked(runDetector).mock.lastCall?.[2].sensitivity).toBe(0.8)
  })
})

describe('color filter', () => {
  const requestedColor = () => vi.mocked(runDetector).mock.lastCall?.[2].color

  it('searches every color by default, and one color when picked', async () => {
    vi.mocked(runDetector).mockResolvedValue(detection([]))
    render(<Harness initial={emptyRoute()} />)
    await detect()
    expect(requestedColor()).toBeNull()

    openColor()
    fireEvent.click(screen.getByRole('option', { name: 'Pink' }))
    expect(screen.getByRole('button', { name: 'Route color: Pink' })).toBeInTheDocument()
    await detect()
    expect(requestedColor()).toBe('pink')

    openColor()
    fireEvent.click(screen.getByRole('option', { name: 'Any color' }))
    await detect()
    expect(requestedColor()).toBeNull()
  })

  it('makes holds that are already on the photo the route, without another detection', async () => {
    vi.mocked(runDetector).mockResolvedValue(detection([PINK_ROUTE]))
    render(<Harness initial={{ ...emptyRoute(), footRule: 'route-only' }} />)
    await detect()
    const before = readRoute()
    openColor()
    fireEvent.click(screen.getByRole('option', { name: 'Blue' }))

    const route = readRoute()
    expect(positions(route.holds.filter((h) => h.inRoute))).toEqual([0.8, 0.7])
    expect(route.holds.map((h) => h.id)).toEqual(before.holds.map((h) => h.id))
    expect(runDetector).toHaveBeenCalledTimes(1)

    // A color that is not there changes nothing. Detect again can look for it.
    fireEvent.click(screen.getByRole('option', { name: 'Green' }))
    expect(readRoute()).toEqual(route)
    expect(screen.getByText(/No holds of this color on the photo yet/)).toBeInTheDocument()
    expect(runDetector).toHaveBeenCalledTimes(1)
  })

  it('uses a color sampled from the photo', async () => {
    vi.mocked(runDetector).mockResolvedValue(detection([]))
    const rgb = { r: 10, g: 20, b: 200 }
    render(<Harness initial={emptyRoute()} sampledColor={rgb} />)
    await detect()
    expect(requestedColor()).toEqual({ rgb, tolerance: 18 })
  })
})
