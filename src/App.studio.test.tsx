import 'fake-indexeddb/auto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import App from './App'
import { DEFAULT_CLIMBER, loadClimber } from './climber/profile'
import type { DetectedHold, DetectionResult } from './contracts/detection'
import { loadImageData, runDetector } from './integration/runDetector'
import { readImageFile } from './lib/imageFile'
import { listClimbs, loadClimb } from './lib/library'
import { createEmptyRoute, createHold, setWall } from './model/route'
import type { Route, RouteImage } from './model/schema'
import { planBeta } from './planner/search'
import { sampleRoutes } from './samples/sampleRoutes'
import { planOf, shortClimb, withPlan } from './test/climb'
import { stubMediaQueries } from './test/media'

vi.mock('./integration/runDetector', () => ({ loadImageData: vi.fn(), runDetector: vi.fn() }))
vi.mock('./lib/imageFile', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./lib/imageFile')>()),
  readImageFile: vi.fn(),
}))

const PINK = '#ec4899'
const BLUE = '#3b82f6'
const STEPS = ['Holds', 'Size', 'Beta', 'Post'] as const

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

/** Two pink holds, which are the proposed route, and two blue ones. */
const detection = (): DetectionResult => ({
  detectorId: 'fake',
  holds: [detected('p1', 0.2, 0.8, PINK), detected('p2', 0.2, 0.2, PINK), detected('b1', 0.8, 0.8, BLUE), detected('b2', 0.8, 0.2, BLUE)],
  routes: [{ id: 'pink', color: PINK, holdIds: ['p1', 'p2'], startIds: ['p1'], finishIds: ['p2'], confidence: 0.9 }],
  wall: { floorV: null, angleDeg: null, metersPerPixel: null, homography: null },
  warnings: [],
  ms: 1,
})

const photo = (name: string): RouteImage => ({ name, width: 1000, height: 1000, dataUrl: `data:image/png;base64,${btoa(name)}` })
const blank = (id: string) => createEmptyRoute({ id, image: { name: '', width: 1200, height: 1600, dataUrl: null } })
const sample = () => sampleRoutes[0].load()

const pause = (ms: number) => act(() => new Promise<void>((resolve) => setTimeout(resolve, ms)))
/** Open a blank climb and choose a photo, which is then scanned. */
async function scanPhoto(id: string) {
  const view = render(<App initialRoute={() => blank(id)} />)
  fireEvent.change(screen.getByTestId('image-input'), { target: { files: [new File(['x'], `${id}.jpg`, { type: 'image/jpeg' })] } })
  // Two steps, because the short delay before the scan starts once the photo has rendered.
  await pause(0)
  await pause(120)
  expect(runDetector).toHaveBeenCalledTimes(1)
  return view
}

const goTo = (step: (typeof STEPS)[number]) =>
  fireEvent.click(within(screen.getByRole('navigation', { name: 'Studio steps' })).getByRole('button', { name: step }))
const click = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }))
const canvas = () => screen.getByRole('application', { name: 'Hold annotation canvas' })
const markers = () => [...canvas().querySelectorAll<SVGGElement>('[data-testid^="hold-"][data-role]')]
/** For each hold, in the order they were found, whether it is in the route. */
const inRoute = () => markers().map((m) => m.dataset.role !== 'off-route')
const holdCount = () => Number(/\((\d+)\)/.exec(screen.getByText(/^Holds \(\d+\)/).textContent ?? '')?.[1])
const hideApp = () => void fireEvent(window, new Event('pagehide'))

function touch(type: 'pointerDown' | 'pointerMove' | 'pointerUp', pointerId: number, x: number, y: number, target: Element = canvas()) {
  fireEvent[type](target, { pointerId, pointerType: 'touch', button: 0, clientX: x, clientY: y })
}
/** Tap and let the shape of a new hold be found. */
const tap = (x: number, y: number, target?: Element) =>
  act(async () => {
    touch('pointerDown', 1, x, y, target)
    touch('pointerUp', 1, x, y)
  })
/** Tap the hold at this place in the list, where it is drawn. */
const tapHold = (index: number) => {
  const target = markers()[index].querySelector('circle')!
  return tap(Number(target.getAttribute('cx')), Number(target.getAttribute('cy')), target)
}

beforeEach(() => {
  stubMediaQueries(['max-width', 'coarse'])
  vi.mocked(loadImageData).mockReset().mockResolvedValue({ width: 1, height: 1 } as ImageData)
  vi.mocked(runDetector).mockReset().mockResolvedValue(detection())
  vi.mocked(readImageFile)
    .mockReset()
    .mockImplementation(async (file) => photo(file.name))
})
afterEach(() => {
  stubMediaQueries(null)
  vi.unstubAllGlobals()
})

describe('steps', () => {
  const CONTROLS: Record<(typeof STEPS)[number], RegExp[]> = {
    Holds: [/^Route color/, /^Detect again/, /^Add holds by tapping/, /^Outline a hold/],
    Size: [/^Smaller climber/, /^Bigger climber/, /^Climber height/, /^Looks right/],
    Beta: [/^Find beta/, /^Climber ·/],
    Post: [/^Post this climb/],
  }

  it('shows only the controls of the current step, over a canvas that stays mounted', () => {
    render(<App initialRoute={sample} onPost={() => {}} />)
    const stage = screen.getByTestId('editor-canvas')
    const wall = screen.getByAltText('Wall photo')
    const style = wall.getAttribute('style')
    for (const step of [...STEPS, 'Holds'] as const) {
      goTo(step)
      expect(screen.getAllByRole('toolbar').map((bar) => bar.getAttribute('aria-label'))).toEqual([`${step} controls`])
      const names = within(screen.getByRole('toolbar'))
        .getAllByRole('button')
        .map((b) => b.getAttribute('aria-label') ?? b.textContent ?? '')
      expect(names).toHaveLength(CONTROLS[step].length)
      CONTROLS[step].forEach((name, i) => expect(names[i]).toMatch(name))
      expect(screen.getByRole('button', { current: 'step' })).toHaveTextContent(step)
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()

      expect(screen.getByTestId('editor-canvas')).toBe(stage)
      expect(screen.getByAltText('Wall photo')).toBe(wall)
      expect(wall.getAttribute('style')).toBe(style)
    }
  })

  it('keeps zoom, undo and redo in every step', async () => {
    render(<App initialRoute={sample} />)
    await tap(400, 300)
    expect(holdCount()).toBe(13)
    for (const step of STEPS) {
      goTo(step)
      click('Undo')
      expect(holdCount()).toBe(12)
      click('Redo')
      expect(holdCount()).toBe(13)
      const width = () => parseFloat(screen.getByAltText('Wall photo').style.width)
      const fitted = width()
      click('Zoom in')
      expect(width()).toBeGreaterThan(fitted)
      click('Fit')
      expect(width()).toBeCloseTo(fitted, 3)
    }
  })

  it('reopens a draft at the step where it was left, without another scan', async () => {
    const { unmount } = await scanPhoto('reopen-step')
    goTo('Size')
    hideApp()
    unmount()
    render(<App />)
    await pause(120)
    expect(screen.getByRole('toolbar', { name: 'Size controls' })).toBeInTheDocument()
    expect(holdCount()).toBe(4)
    expect(runDetector).toHaveBeenCalledTimes(1)
  })

  it('posts the open route, even when the size and beta are not set', async () => {
    const onPost = vi.fn<(route: Route) => void>()
    render(<App initialRoute={() => blank('post-early')} onPost={onPost} />)
    goTo('Post')
    expect(screen.getByRole('button', { name: 'Post this climb' })).toBeDisabled()
    fireEvent.change(screen.getByTestId('image-input'), { target: { files: [new File(['x'], 'post.jpg', { type: 'image/jpeg' })] } })
    await pause(0)
    await pause(120)
    goTo('Post')
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Pink line' } })
    fireEvent.change(screen.getByLabelText('Grade'), { target: { value: 'V4' } })
    expect(screen.getByText(/Not set yet: the climber’s size, a current beta/)).toBeVisible()
    click('Post this climb')
    expect(onPost).toHaveBeenCalledTimes(1)
    const [posted] = onPost.mock.calls[0]
    expect(posted).toMatchObject({ id: 'post-early', name: 'Pink line', grade: 'V4', wall: { scaleSource: 'default' } })
    expect(posted.holds).toHaveLength(4)
    // The climber belongs to the posted route.
    expect(posted.session?.climber.name).toBe(loadClimber().name)
  })
})

describe('fixing holds', () => {
  it('adds a hold to the route with one tap, as one undo step', async () => {
    await scanPhoto('tap-add')
    expect(inRoute()).toEqual([true, true, false, false])
    await tap(400, 300)
    expect(inRoute()).toEqual([true, true, false, false, true])
    expect(screen.getByText('3 holds on route')).toBeVisible()
    click('Undo')
    expect(inRoute()).toEqual([true, true, false, false])
    // The step before it is the scan, so the tap was only one.
    click('Undo')
    expect(holdCount()).toBe(0)
  })

  it('keeps a hold in the route when the tap that added it was a double tap', async () => {
    await scanPhoto('tap-double')
    await tap(400, 300)
    await tapHold(4)
    expect(inRoute()).toEqual([true, true, false, false, true])
    // A later tap is meant.
    await pause(400)
    await tapHold(4)
    expect(inRoute()).toEqual([true, true, false, false, false])
  })

  it('puts a hold in or out with one tap each, and opens details only when asked', async () => {
    await scanPhoto('tap-toggle')
    await tapHold(2)
    expect(inRoute()).toEqual([true, true, true, false])
    await tapHold(0)
    expect(inRoute()).toEqual([false, true, true, false])
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    click('Undo')
    expect(inRoute()).toEqual([true, true, true, false])
    click('Undo')
    expect(inRoute()).toEqual([true, true, false, false])
    expect(holdCount()).toBe(4)

    await tapHold(2)
    click(/^Details for hold/)
    expect(screen.getByRole('dialog', { name: /^Hold / })).toBeVisible()
    click(/^Close Hold/)
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('adds and changes nothing on a drag or a pinch', async () => {
    await scanPhoto('no-tap')
    await act(async () => {
      touch('pointerDown', 1, 400, 300)
      touch('pointerMove', 1, 440, 320)
      touch('pointerUp', 1, 440, 320)
      touch('pointerDown', 1, 380, 300)
      touch('pointerDown', 2, 440, 300)
      touch('pointerMove', 2, 500, 300)
      touch('pointerUp', 2, 500, 300)
      touch('pointerUp', 1, 380, 300)
    })
    expect(inRoute()).toEqual([true, true, false, false])
    click('Undo')
    expect(holdCount()).toBe(0)
  })

  it('keeps corrections when the holds are detected again', async () => {
    await scanPhoto('redetect')
    await tapHold(0) // Pink, now out.
    await tapHold(2) // Blue, now in.
    await tap(400, 300) // Missed by the detector.
    await act(async () => {
      click('Detect again')
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
    expect(runDetector).toHaveBeenCalledTimes(2)
    expect(holdCount()).toBe(5)
    // The other pink hold, the blue one that was added, and the new one.
    expect(screen.getByText('3 holds on route')).toBeVisible()
  })

  it('makes another color the route without another detection, as one undo step', async () => {
    await scanPhoto('recolor')
    click(/^Route color/)
    fireEvent.click(screen.getByRole('option', { name: 'Blue' }))
    expect(inRoute()).toEqual([false, false, true, true])
    click('Undo')
    expect(inRoute()).toEqual([true, true, false, false])
    expect(runDetector).toHaveBeenCalledTimes(1)
  })
})

describe('overlapping holds', () => {
  /** A small hold in the middle of a volume. */
  const stacked = (): Route => ({
    ...createEmptyRoute({ id: 'stacked', image: photo('stacked') }),
    holds: [
      createHold({ id: 'small', label: '1', u: 0.5, v: 0.5, radius: 0.02 }),
      createHold({ id: 'volume', label: '2', u: 0.5, v: 0.5, radius: 0.15, type: 'volume' }),
    ],
  })
  const chooser = () => screen.queryByRole('menu', { name: 'Which hold?' })
  const undo = () => screen.getByRole('button', { name: 'Undo' })

  it.each([
    ['1', [false, true]],
    ['2', [true, false]],
  ])('changes only hold %s once it is chosen, as one undo step', async (label, after) => {
    render(<App initialRoute={stacked} />)
    await tapHold(1)
    expect(chooser()).toBeVisible()
    expect(inRoute()).toEqual([true, true])
    expect(undo()).toBeDisabled()
    fireEvent.click(screen.getByRole('menuitem', { name: new RegExp(`^Hold ${label},`) }))
    expect(inRoute()).toEqual(after)
    fireEvent.click(undo())
    expect(inRoute()).toEqual([true, true])
    expect(undo()).toBeDisabled()
  })

  it('never edits the open hold from the keyboard while another one is highlighted', async () => {
    render(<App initialRoute={stacked} />)
    fireEvent.keyDown(canvas(), { key: 'PageUp' })
    fireEvent.keyDown(canvas(), { key: 'Enter', shiftKey: true })
    expect(screen.getByRole('dialog', { name: 'Hold 2' })).toBeVisible()
    await tapHold(1)
    expect(screen.getByTestId('highlight-small')).toHaveAttribute('data-focused', 'true')
    for (const key of ['Delete', 'r', 's', 'ArrowUp']) fireEvent.keyDown(window, { key })
    expect(holdCount()).toBe(2)
    expect(undo()).toBeDisabled()
  })

  it.each<[string, (el: Element) => void]>([
    [
      'pressed',
      (el) => {
        for (const type of ['pointerDown', 'mouseDown', 'pointerUp', 'mouseUp', 'click'] as const) fireEvent[type](el)
      },
    ],
    ['clicked by a screen reader', (el) => void fireEvent.click(el)],
  ])('deletes nothing when Delete of the open hold is %s while another one is highlighted', async (_name, use) => {
    render(<App initialRoute={stacked} />)
    fireEvent.keyDown(canvas(), { key: 'PageUp' })
    fireEvent.keyDown(canvas(), { key: 'Enter', shiftKey: true })
    await tapHold(1)
    expect(screen.getByTestId('highlight-small')).toHaveAttribute('data-focused', 'true')
    const remove = within(screen.getByRole('dialog', { name: 'Hold 2' })).getByRole('button', { name: 'Delete' })
    use(remove)
    expect(chooser()).not.toBeInTheDocument()
    expect(holdCount()).toBe(2)
    expect(undo()).toBeDisabled()

    // The question is gone, so the same button now means the open hold.
    use(remove)
    expect(holdCount()).toBe(1)
    expect(markers()[0]).toHaveAttribute('data-testid', 'hold-small')
  })

  it('drops the question when the step or the route changes', async () => {
    render(<App initialRoute={stacked} />)
    await tapHold(1)
    goTo('Size')
    expect(chooser()).not.toBeInTheDocument()
    goTo('Holds')
    expect(chooser()).not.toBeInTheDocument()

    await tapHold(1)
    fireEvent.click(screen.getByRole('menuitem', { name: /^Hold 1,/ }))
    await tapHold(1)
    expect(chooser()).toBeInTheDocument()
    fireEvent.click(undo())
    expect(chooser()).not.toBeInTheDocument()
    expect(inRoute()).toEqual([true, true])
  })
})

describe('checking uncertain holds', () => {
  it('keeps a long hold label clear of the button on the left', async () => {
    const route = (): Route => ({
      ...createEmptyRoute({ id: 'long-label', image: photo('long-label') }),
      holds: [createHold({ id: 'long', label: 'W'.repeat(40), u: 0.5, v: 0.5 })],
    })
    render(<App initialRoute={route} />)
    await tapHold(0)
    expect(within(screen.getByRole('button', { name: /^Details for hold/ })).getByText(/· Details$/)).toHaveClass('truncate')
    // jsdom has no layout, so check that the rule leaves the left half free.
    const fs = await vi.importActual<{ readFileSync: (path: string, encoding: 'utf8') => string }>('node:fs')
    expect(/\.studio-details \{([^}]*)\}/.exec(fs.readFileSync('src/components/studio.css', 'utf8'))![1]).toContain('max-width: calc(50% - 18px)')
  })

  const highlighted = () => [...canvas().querySelectorAll<SVGGElement>('[data-testid^="highlight-"]')].map((el) => el.dataset.testid!.slice('highlight-'.length))
  const idOf = (index: number) => markers()[index].dataset.testid!.slice('hold-'.length)

  it('highlights each on the photo, one tap apart, and deletes the one on show', async () => {
    await scanPhoto('check-holds')
    const [first, second] = [idOf(0), idOf(1)]
    click('Check 2 uncertain holds')
    expect(highlighted()).toEqual([first])
    // Clear of the sheet, which covers up to 280 px of the 600 px canvas.
    expect(Number(markers()[0].querySelector('circle')!.getAttribute('cy'))).toBeLessThan(600 - 280)
    click('Next')
    expect(highlighted()).toEqual([second])
    click('Delete')
    expect(holdCount()).toBe(3)
    expect(highlighted()).toEqual([first])
    click('Undo')
    expect(holdCount()).toBe(4)
    expect(highlighted()).toEqual([second])
    goTo('Size')
    expect(highlighted()).toEqual([])
  })
})

describe('a saved beta', () => {
  const position = () => Number(screen.getByRole<HTMLInputElement>('slider', { name: 'Playback position' }).value)

  it('stands still while another tab is open, and goes on from there', () => {
    let frames: FrameRequestCallback[] = []
    vi.stubGlobal('requestAnimationFrame', (run: FrameRequestCallback) => frames.push(run))
    vi.stubGlobal('cancelAnimationFrame', () => (frames = []))
    const runFrames = (now: number) =>
      act(() => {
        const due = frames
        frames = []
        for (const run of due) run(now)
      })
    const route = withPlan(shortClimb(), planBeta(shortClimb(), DEFAULT_CLIMBER))
    const load = () => route
    const { rerender } = render(<App initialRoute={load} active />)
    goTo('Beta')
    click('Play')
    runFrames(0)
    runFrames(250)
    const before = position()
    expect(before).toBeGreaterThan(0)

    rerender(<App initialRoute={load} active={false} />)
    runFrames(500)
    runFrames(750)
    expect(position()).toBe(before)

    rerender(<App initialRoute={load} active />)
    runFrames(60_000)
    expect(position()).toBe(before)
    runFrames(60_250)
    expect(position()).toBeGreaterThan(before)
  })

  it.each([
    ['no list of betas', { ok: true, warnings: [] }],
    ['a step without contacts', { ok: true, warnings: [], stats: { expanded: 0, ms: 0 }, betas: [{ id: 'b', label: 'B', caveats: [], steps: [{ index: 0 }] }] }],
  ])('does not stop the app from opening when it has %s', (_name, plan) => {
    const route = withPlan(shortClimb(), planOf())
    render(<App initialRoute={() => ({ ...route, session: { ...route.session!, plan } })} onPost={() => {}} />)
    goTo('Beta')
    expect(screen.queryByRole('group', { name: 'Beta player' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Find beta' })).toBeEnabled()
    goTo('Post')
    expect(screen.getByRole('button', { name: 'Post this climb' })).toBeEnabled()
    goTo('Holds')
    expect(markers()).toHaveLength(5)
  })
})

describe('size', () => {
  const figureHeight = () => Number(screen.getByTestId('climber-figure').dataset.heightPx)

  it('sets the wall scale from the climber, in steps that undo takes back', async () => {
    const id = 'size-climb'
    await scanPhoto(id)
    expect(screen.queryByTestId('climber-figure')).not.toBeInTheDocument()
    goTo('Size')
    const start = figureHeight()
    expect(start).toBeLessThanOrEqual(0.45 * 1000)
    // Seeing the figure sets nothing yet.
    expect(screen.queryByText(/from the climber’s height/)).not.toBeInTheDocument()

    click('Bigger climber')
    expect(figureHeight()).toBeCloseTo(start * 1.05, 3)
    expect(screen.getByText(/from the climber’s height/)).toBeInTheDocument()
    click('Undo')
    expect(figureHeight()).toBeCloseTo(start, 6)
    expect(screen.queryByText(/from the climber’s height/)).not.toBeInTheDocument()
    click('Redo')

    const height = figureHeight()
    click('Looks right')
    expect(screen.getByRole('toolbar', { name: 'Beta controls' })).toBeInTheDocument()
    hideApp()
    await waitFor(async () => expect((await loadClimb(id)).studio).toMatchObject({ step: 'beta', sizeSet: true }))
    const { wall } = await loadClimb(id)
    expect(wall.scaleSource).toBe('climber')
    expect(wall.metersPerPixel).toBeCloseTo(loadClimber().heightM / height, 9)
  })

  it('keeps an exact wall size when the climber looks right on it', async () => {
    const id = 'size-exact'
    const route = setWall({ ...sample(), id }, { metersPerPixel: 0.004, scaleSource: 'wall-width' })
    render(<App initialRoute={() => route} />)
    goTo('Size')
    click('Looks right')
    hideApp()
    await waitFor(async () => expect((await loadClimb(id)).studio?.sizeSet).toBe(true))
    expect((await loadClimb(id)).wall).toEqual(route.wall)
  })

  it('offers nothing to size before there is a photo', () => {
    render(<App initialRoute={() => blank('size-blank')} />)
    goTo('Size')
    expect(screen.queryByTestId('climber-figure')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Looks right' })).toBeDisabled()
  })
})

describe('routes on one photo', () => {
  const openRoutes = async () => {
    click(/^Routes on this photo: /)
    return within(await screen.findByRole('list', { name: 'Routes on this photo' }))
  }
  const names = () =>
    within(screen.getByRole('list', { name: 'Routes on this photo' }))
      .getAllByRole('button', { name: /^Open / })
      .map((b) => b.getAttribute('aria-label')!.slice('Open '.length))
      .sort()
  /** The route is open and the sheet has closed. */
  const opened = async (name: string) => {
    expect(await screen.findByRole('button', { name: `Routes on this photo: ${name}` }, { timeout: 3000 })).toBeInTheDocument()
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  }

  it('creates, renames, switches, duplicates and deletes routes without reading or scanning the photo again', async () => {
    await scanPhoto('routes')
    const wall = screen.getByAltText('Wall photo').getAttribute('src')
    await openRoutes()
    expect(names()).toEqual(['routes'])
    fireEvent.change(screen.getByLabelText('Name of the open route'), { target: { value: 'Pink line' } })
    expect(names()).toEqual(['Pink line'])

    // A new route has the same holds, with none of them in it yet.
    click('New route')
    await opened('Route 2')
    expect(inRoute()).toEqual([false, false, false, false])
    click(/^Route color/)
    fireEvent.click(screen.getByRole('option', { name: 'Blue' }))
    click('Close Route color')
    expect(inRoute()).toEqual([false, false, true, true])

    // Switching saves the route that is left.
    const list = await openRoutes()
    fireEvent.click(list.getByRole('button', { name: 'Open Pink line' }))
    await opened('Pink line')
    expect(inRoute()).toEqual([true, true, false, false])
    const saved = (await listClimbs()).find((c) => c.name === 'Route 2')!
    expect((await loadClimb(saved.id)).holds.map((h) => h.inRoute)).toEqual([false, false, true, true])

    await openRoutes()
    click('Duplicate')
    await opened('Pink line copy')
    expect(inRoute()).toEqual([true, true, false, false])

    await openRoutes()
    expect(names()).toEqual(['Pink line', 'Pink line copy', 'Route 2'])
    click('Delete Route 2')
    expect(names()).toContain('Route 2') // Asks first.
    click('Really delete Route 2')
    await waitFor(() => expect(names()).toEqual(['Pink line', 'Pink line copy']))

    // Deleting the open route opens another one of the photo.
    click('Delete Pink line copy')
    click('Really delete Pink line copy')
    await waitFor(() => expect(names()).toEqual(['Pink line']))
    click('Close')
    await opened('Pink line')
    expect(screen.getByAltText('Wall photo')).toHaveAttribute('src', wall)
    expect(inRoute()).toEqual([true, true, false, false])

    expect(runDetector).toHaveBeenCalledTimes(1)
    expect(readImageFile).toHaveBeenCalledTimes(1)
  }, 20_000)
})
