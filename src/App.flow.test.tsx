import 'fake-indexeddb/auto'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor, within, type RenderResult } from '@testing-library/react'
import { contactTarget } from './avatar/skeleton'
import { DEFAULT_CLIMBER } from './climber/profile'
import type { DetectMessage } from './integration/detectWorker'
import { createImageData } from './detect/segment'
import { listClimbs, loadClimb } from './lib/library'
import { listVideoIds, loadVideo } from './media/videoStore'
import { betasFromSession } from './model/session'
import { buildContext } from './planner/context'
import { createPlanHandler, type PlanAnswer, type PlanMessage } from './planner/planner.worker'
import { planBeta } from './planner/search'
import { LIMBS } from './planner/types'
import { sampleRoutes } from './samples/sampleRoutes'
import { Crux } from './social/Crux'
import { localBoard } from './social/store'
import { stubMediaQueries } from './test/media'
import { cloneSharingBlobs, stubVideoDecoder } from './test/video'
import { InProcessWorker } from './test/worker'

/*
 * The whole way from a photo to a post, with the real app, detector, planner
 * and storage. Only what jsdom lacks is stubbed: decoding images and videos,
 * and workers. The worker stub runs the real worker code.
 */

type Rgb = readonly [number, number, number]
const PINK: Rgb = [235, 53, 112]
const BLUE: Rgb = [40, 100, 225]
/** So close to the wall that detection misses it, but a tap on it finds its shape. */
const FAINT: Rgb = [154, 154, 154]

const WIDTH = 360
const HEIGHT = 640
/** In pixels. The photo shows 4.5 m of wall at the default scale, so this is a ladder of good holds with two low ones for the feet. */
const PINK_HOLDS = [
  [121, 597],
  [178, 583],
  [121, 427],
  [171, 427],
  [135, 327],
  [156, 242],
  [135, 156],
  [149, 85],
] as const
const BLUE_HOLDS = [
  [40, 520],
  [40, 400],
  [40, 250],
] as const
const MISSED = { u: 290 / WIDTH, v: 300 / HEIGHT }

function wallPixels(): ImageData {
  const image = createImageData(WIDTH, HEIGHT, { r: 166, g: 166, b: 166 })
  const disc = (cx: number, cy: number, radius: number, color: Rgb) => {
    for (let y = cy - radius; y <= cy + radius; y++) {
      for (let x = cx - radius; x <= cx + radius; x++) {
        if ((x - cx) ** 2 + (y - cy) ** 2 <= radius ** 2) image.data.set(color, (y * WIDTH + x) * 4)
      }
    }
  }
  for (const [x, y] of PINK_HOLDS) disc(x, y, 12, PINK)
  for (const [x, y] of BLUE_HOLDS) disc(x, y, 12, BLUE)
  disc(290, 300, 16, FAINT)
  return image
}

const PHOTO = `data:image/jpeg;base64,${btoa('the wall photo')}`

/** Decodes every image to the wall photo. */
class DecodedImage {
  onload: (() => void) | null = null
  onerror: (() => void) | null = null
  readonly width = WIDTH
  readonly height = HEIGHT
  readonly naturalWidth = WIDTH
  readonly naturalHeight = HEIGHT
  set src(_url: string) {
    queueMicrotask(() => this.onload?.())
  }
}

const clone = globalThis.structuredClone

let workerFails = false
class DetectWorker extends InProcessWorker {
  override postMessage(message: DetectMessage, transfer?: Transferable[]) {
    if (workerFails && message.kind === 'detect') this.crash()
    else super.postMessage(message, transfer)
  }
}
/** Runs the real planner worker code in the same thread, cloning messages like a browser. */
class PlanWorker {
  onmessage: ((e: { data: PlanAnswer }) => void) | null = null
  onerror: ((e: { preventDefault: () => void }) => void) | null = null
  onmessageerror: (() => void) | null = null
  terminated = false
  private readonly handle = createPlanHandler((answer) => this.answer(clone(answer)))

  constructor() {
    this.answer({ kind: 'ready' })
  }

  postMessage(message: PlanMessage) {
    const copy = clone(message)
    setTimeout(() => {
      if (!this.terminated) this.handle(copy)
    }, 0)
  }

  terminate() {
    this.terminated = true
  }

  private answer(data: PlanAnswer) {
    setTimeout(() => {
      if (!this.terminated) this.onmessage?.({ data })
    }, 0)
  }
}
/** Routes each module worker URL to the matching in-process worker so InProcessWorker.started tracks detection workers only. */
class AppWorker {
  constructor(url: string | URL) {
    return (String(url).includes('planner.worker') ? new PlanWorker() : new DetectWorker()) as unknown as AppWorker
  }
}
/** How many times a worker was asked for this. */
const asked = (kind: DetectMessage['kind']) => InProcessWorker.started.flatMap((w) => w.received).filter((k) => k === kind).length

let view: RenderResult

const LONG = { timeout: 5000 }
const click = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }))
const tab = (name: 'Feed' | 'Climb' | 'Saved' | 'Profile') =>
  fireEvent.click(within(screen.getByRole('navigation', { name: 'Main' })).getByRole('button', { name }))
const goTo = (step: 'Holds' | 'Size' | 'Beta' | 'Post') =>
  fireEvent.click(within(screen.getByRole('navigation', { name: 'Studio steps' })).getByRole('button', { name: step }))
const canvas = () => screen.getByRole('application', { name: 'Hold annotation canvas' })
const markers = () => [...canvas().querySelectorAll<SVGGElement>('[data-testid^="hold-"][data-role]')]
const inRoute = () => markers().filter((m) => m.dataset.role !== 'off-route').length

function press(x: number, y: number, target: Element) {
  const at = { pointerId: 1, pointerType: 'touch', button: 0, clientX: x, clientY: y }
  fireEvent.pointerDown(target, at)
  fireEvent.pointerUp(canvas(), at)
}
/** Tap the photo at a normalized point. */
function tapPhoto({ u, v }: { u: number; v: number }) {
  const { left, top, width, height } = screen.getByAltText('Wall photo').style
  press(parseFloat(left) + u * parseFloat(width), parseFloat(top) + v * parseFloat(height), canvas())
}
function tapHold(marker: SVGGElement) {
  const target = marker.querySelector('circle')!
  press(Number(target.getAttribute('cx')), Number(target.getAttribute('cy')), target)
}

async function start() {
  view = render(<Crux />)
  fireEvent.change(await screen.findByLabelText('Your climber name'), { target: { value: 'Ada' } })
  click('Create profile')
  await screen.findByRole('navigation', { name: 'Main' })
}
/** As when iOS stops the app and the user opens it again: only what was stored is left. */
async function restart() {
  view.unmount()
  view = render(<Crux />)
  fireEvent.click(await screen.findByRole('button', { name: /^Ada/ }))
  await screen.findByRole('navigation', { name: 'Main' })
}
/** Choose a photo in the studio and wait for its holds. */
async function importPhoto() {
  tab('Climb')
  fireEvent.change(screen.getByTestId('image-input'), { target: { files: [new File(['x'], 'wall.jpg', { type: 'image/jpeg' })] } })
  expect(await screen.findByText(`${PINK_HOLDS.length} holds on route`, {}, { timeout: 15_000 })).toBeVisible()
}
const draft = (name: string) => screen.findByRole('button', { name: `Open draft ${name}` }, LONG)
const progress = (row: HTMLElement) =>
  within(row)
    .getAllByRole('img')
    .flatMap((chip) => chip.getAttribute('aria-label') ?? [])
/** Open a draft from the user's own profile. */
async function openDraft(name: string) {
  tab('Profile')
  fireEvent.click(await draft(name))
  expect(await screen.findByRole('button', { name: `Routes on this photo: ${name}` }, LONG)).toBeVisible()
}
const chooseVideo = () =>
  fireEvent.change(screen.getByLabelText('Video file'), { target: { files: [new File(['climb'], 'send.mov', { type: 'video/quicktime' })] } })

beforeEach(async () => {
  workerFails = false
  stubMediaQueries(['max-width', 'coarse'])
  vi.stubGlobal('Worker', AppWorker)
  vi.stubGlobal('Image', DecodedImage)
  vi.stubGlobal('structuredClone', cloneSharingBlobs)
  stubVideoDecoder()
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage: vi.fn(), getImageData: wallPixels } as never)
  vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue(PHOTO)
  vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:test')
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
  for (const name of ['crux', 'crux-community', 'crux-media']) {
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.deleteDatabase(name)
      request.onsuccess = () => resolve()
      request.onerror = () => reject(request.error)
    })
  }
})
afterEach(() => {
  view.unmount()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  stubMediaQueries(null)
  Reflect.deleteProperty(navigator, 'storage')
})

it('takes a climb from a photo to a two-page post, across two restarts', async () => {
  await start()
  await importPhoto()
  expect(markers()).toHaveLength(PINK_HOLDS.length + BLUE_HOLDS.length)

  // A missed hold needs one tap, and gets its real shape.
  tapPhoto(MISSED)
  expect(screen.getByText('9 holds on route')).toBeVisible()
  await waitFor(() => expect(markers().at(-1)!.querySelector('polygon')).not.toBeNull())
  // A wrong one goes out, and back in, with one tap each. Not the start or finish, which would have to be chosen again.
  const middle = markers().findIndex((m) => m.dataset.role === 'route')
  tapHold(markers()[middle])
  expect(inRoute()).toBe(8)
  expect(markers()[middle].dataset.role).toBe('off-route')
  tapHold(markers()[middle])
  expect(inRoute()).toBe(9)

  goTo('Size')
  expect(screen.getByTestId('climber-figure')).toBeInTheDocument()
  click('Looks right')
  click('Find beta')
  expect(await screen.findByRole('group', { name: 'Beta player' }, { timeout: 30_000 })).toBeVisible()

  // The draft is on the user's profile while the studio stays open behind it.
  tab('Profile')
  // An earlier autosave can already have the thumbnail while the beta is still being saved.
  await waitFor(() => {
    const row = screen.getByRole('button', { name: 'Open draft wall' })
    expect(row.querySelector('img')).toHaveAttribute('src', PHOTO)
    expect(progress(row)).toEqual(['Holds: done', 'Size: done', 'Beta: done', 'Video: not done'])
  }, LONG)
  tab('Climb')

  // A second route on the same photo starts with every hold, without looking for them again.
  click('Routes on this photo: wall')
  click('New route')
  expect(await screen.findByRole('button', { name: 'Routes on this photo: Route 2' }, LONG)).toBeVisible()
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  expect(markers()).toHaveLength(12)
  expect(inRoute()).toBe(0)
  tapHold(markers()[0])
  expect(screen.getByText('1 hold on route')).toBeVisible()
  expect(asked('photo')).toBe(1)
  expect(asked('detect')).toBe(1)
  expect(asked('segment')).toBe(1)

  tab('Profile')
  await draft('Route 2')
  await restart()

  // It resumes at the step where it was left, with its beta.
  await openDraft('wall')
  expect(screen.getByRole('toolbar', { name: 'Beta controls' })).toBeVisible()
  expect(screen.getByRole('group', { name: 'Beta player' })).toBeVisible()
  goTo('Holds')
  expect(inRoute()).toBe(9)
  expect(markers().at(-1)!.querySelector('polygon')).not.toBeNull()

  goTo('Post')
  chooseVideo()
  expect(await screen.findByText('send.mov', {}, LONG)).toBeVisible()
  tab('Profile')
  await waitFor(async () => expect(progress(await draft('wall'))).toContain('Video: done'), LONG)
  await restart()

  await openDraft('wall')
  expect(screen.getByRole('toolbar', { name: 'Post controls' })).toBeVisible()
  expect(await screen.findByText('send.mov')).toBeVisible()
  click('Post this climb')
  const dialog = screen.getByRole('dialog', { name: 'New post' })
  expect(within(dialog).getByText('send.mov')).toBeInTheDocument()
  fireEvent.click(within(dialog).getByRole('button', { name: 'Post climb' }))

  // Page 1 is the beta, and a swipe shows the video.
  const card = await screen.findByRole('article', { name: 'wall' }, LONG)
  expect(within(card).getByAltText('Wall photo of wall')).toHaveAttribute('src', PHOTO)
  expect(within(card).getByRole('button', { name: 'Beta photo' })).toHaveAttribute('aria-current', 'true')
  const pages = within(card).getByRole('group', { name: 'Pages' })
  Object.defineProperty(pages, 'clientWidth', { configurable: true, value: 360 })
  pages.scrollLeft = 360
  fireEvent.scroll(pages)
  expect(within(card).getByRole('button', { name: 'Climb video' })).toHaveAttribute('aria-current', 'true')
  expect(await within(card).findByLabelText('Video of wall')).toBeInTheDocument()

  // The posted climb is no longer a draft. The other route still is.
  tab('Profile')
  await draft('Route 2')
  await waitFor(() => expect(screen.queryByRole('button', { name: 'Open draft wall' })).not.toBeInTheDocument(), LONG)
  const [post] = (await localBoard()).posts
  expect(post.moves.length).toBeGreaterThan(0)
  const saved = (await listClimbs()).find((c) => c.name === 'wall')!
  expect(saved.postId).toBe(post.id)
  // The climb and its post share the one stored video.
  expect((await loadClimb(saved.id)).video).toEqual(post.video)
  expect(await loadVideo(post.video!.id)).not.toBeNull()
}, 90_000)

it('corrects a nested hold, posts the second beta, and replays it after a restart', async () => {
  // The drawn wall is not sure to have two clearly different ways up, but one of the samples does.
  const sample = sampleRoutes.find((s) => {
    const plan = planBeta(s.load(), DEFAULT_CLIMBER, { timeBudgetMs: 60_000 })
    return plan.ok && plan.betas.length > 1
  })!
  const small = sample.load().holds.find((h) => /:[hb]5$/.test(h.id))!
  await start()
  tab('Climb')
  click('Open climbs')
  const row = within(await screen.findByRole('list', { name: 'Sample routes' }))
    .getAllByRole('listitem')
    .find((li) => li.textContent?.includes(sample.name))!
  fireEvent.click(within(row).getByRole('button', { name: 'Open' }))
  expect(await screen.findByRole('button', { name: `Routes on this photo: ${sample.name}` }, LONG)).toBeVisible()

  // Outline a large hold around a small one.
  const known = new Set(markers().map((m) => m.dataset.testid))
  const holdsBefore = inRoute()
  click('Outline a hold')
  for (const [du, dv] of [[-0.06, -0.045], [0.06, -0.045], [0.06, 0.045], [-0.06, 0.045]]) tapPhoto({ u: small.u + du, v: small.v + dv })
  click('Finish')
  expect(inRoute()).toBe(holdsBefore + 1)
  const largeId = markers().find((m) => !known.has(m.dataset.testid))!.dataset.testid!.slice('hold-'.length)
  // With open feet, the plan could still stand on it.
  fireEvent.click(screen.getByRole('checkbox', { name: 'Feet' }))
  click(/^Close Hold/)

  // A tap on the small one can mean both, so it asks, and only the chosen one changes.
  const role = (id: string) => screen.getByTestId(`hold-${id}`).dataset.role
  tapHold(markers().find((m) => m.dataset.testid === `hold-${small.id}`)!)
  const choices = within(screen.getByRole('menu', { name: 'Which hold?' })).getAllByRole('menuitem')
  expect(choices.flatMap((c) => c.dataset.choice ?? [])).toEqual([small.id, largeId])
  expect(inRoute()).toBe(holdsBefore + 1)
  fireEvent.click(choices.find((c) => c.dataset.choice === largeId)!)
  expect([role(small.id), role(largeId)]).toEqual(['route', 'off-route'])
  expect(inRoute()).toBe(holdsBefore)

  goTo('Beta')
  click('Find beta')
  expect(await screen.findByRole('group', { name: 'Beta player' }, { timeout: 30_000 })).toBeVisible()
  click('Details')
  const options = () => within(screen.getByRole('dialog', { name: 'Beta details' })).getAllByRole('button').filter((b) => b.hasAttribute('aria-pressed'))
  expect(options().length).toBeGreaterThan(1)
  fireEvent.click(options()[1])
  expect(options().map((b) => b.getAttribute('aria-pressed')).slice(0, 2)).toEqual(['false', 'true'])

  goTo('Post')
  click('Post this climb')
  fireEvent.click(within(screen.getByRole('dialog', { name: 'New post' })).getByRole('button', { name: 'Post climb' }))
  await screen.findByRole('article', { name: sample.name }, LONG)
  const [post] = (await localBoard()).posts
  const savedClimb = async () => (await listClimbs()).find((c) => c.postId === post.id)
  await waitFor(async () => expect(await savedClimb()).toBeDefined(), LONG)
  await restart()

  // What the stored climb says is what the stored post shows.
  const saved = await loadClimb((await savedClimb())!.id)
  expect(saved.holds.find((h) => h.id === largeId)).toMatchObject({ inRoute: false, allowFoot: false })
  expect(saved.holds.find((h) => h.id === small.id)).toMatchObject({ u: small.u, v: small.v, inRoute: true })
  expect(saved.session?.betaIndex).toBe(1)
  const betas = betasFromSession(saved.session)
  const { steps } = betas[1]
  const titles = steps.map((s) => s.title)
  expect(titles).not.toEqual(betas[0].steps.map((s) => s.title))
  const ctx = buildContext(saved, saved.session!.climber)

  const card = within(await screen.findByRole('article', { name: sample.name }, LONG))
  fireEvent.click(card.getByRole('button', { name: 'View beta' }))
  let last = ''
  for (const [i, step] of steps.entries()) {
    if (i > 0) fireEvent.click(card.getByRole('button', { name: 'Next step' }))
    expect(card.getByText(`Step ${i + 1} of ${steps.length}`)).toBeInTheDocument()
    expect(card.getByTestId('replay-note').textContent).toBe(titles[i])
    const drawn = card.getByTestId('avatar-overlay').innerHTML
    expect(drawn, `step ${i}`).not.toBe(last)
    last = drawn
    for (const limb of LIMBS) {
      const target = contactTarget(ctx, step.contacts, limb)
      if (!target) continue
      const circle = [...card.getByTestId(`avatar-${limb}`).querySelectorAll('circle')].at(-1)!
      const [, , width, height] = circle.closest('svg')!.getAttribute('viewBox')!.split(' ').map(Number)
      const at = ctx.frame.toWall({ u: Number(circle.getAttribute('cx')) / width, v: Number(circle.getAttribute('cy')) / height })
      // The hand or foot is on its hold, to 6 mm.
      expect(Math.hypot(at.x - target.x, at.y - target.y), `step ${i} ${limb}`).toBeLessThan(0.006)
    }
  }
  expect(card.getByRole('button', { name: 'Next step' })).toBeDisabled()
}, 120_000)

it('keeps the draft when there is no room for its video', async () => {
  await start()
  await importPhoto()
  goTo('Post')
  Object.defineProperty(navigator, 'storage', { configurable: true, value: { estimate: async () => ({ quota: 100, usage: 98 }) } })
  chooseVideo()
  expect(await screen.findByRole('alert')).toHaveTextContent('not enough free storage')
  expect(screen.getByLabelText('Name')).toHaveValue('wall')
  expect(await listVideoIds()).toEqual([])

  tab('Profile')
  expect(progress(await draft('wall'))).toEqual(['Holds: done', 'Size: not done', 'Beta: not done', 'Video: not done'])
  await waitFor(async () => expect((await listClimbs())[0].step).toBe('post'), LONG)
  await restart()
  await openDraft('wall')
  expect(screen.getByRole('toolbar', { name: 'Post controls' })).toBeVisible()
  goTo('Holds')
  expect(inRoute()).toBe(PINK_HOLDS.length)

  // With room again, the same draft takes the video.
  Reflect.deleteProperty(navigator, 'storage')
  goTo('Post')
  chooseVideo()
  expect(await screen.findByText('send.mov', {}, LONG)).toBeVisible()
}, 40_000)

// Last, because the app does not start another worker after one has failed.
it('still finds the holds and the shape of a tapped one when the worker fails', async () => {
  workerFails = true
  await start()
  await importPhoto()
  expect(InProcessWorker.started.length).toBeGreaterThan(0)
  expect(InProcessWorker.started.every((worker) => worker.terminated)).toBe(true)

  await act(async () => tapPhoto(MISSED))
  expect(screen.getByText('9 holds on route')).toBeVisible()
  await waitFor(() => expect(markers().at(-1)!.querySelector('polygon')).not.toBeNull())
}, 40_000)
