import 'fake-indexeddb/auto'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { contactTarget } from '../avatar/skeleton'
import { DEFAULT_CLIMBER, saveClimber } from '../climber/profile'
import { deleteClimb, saveClimb } from '../lib/library'
import type { VideoRef } from '../media/videoRef'
import { loadVideo } from '../media/videoStore'
import type { Route } from '../model/schema'
import { buildContext } from '../planner/context'
import { planBeta } from '../planner/search'
import { LIMBS, type Beta, type BetaStep, type Limb, type PlannerContext, type PlanResult } from '../planner/types'
import { sampleRoutes } from '../samples/sampleRoutes'
import { shortClimb, withPlan } from '../test/climb'
import { stubMediaQueries } from '../test/media'
import { Crux } from './Crux'
import { PostCard } from './PostCard'
import { emptyBoard, snapshot, type Post, type Profile } from './posts'
import { localBoard } from './store'

vi.mock('../integration/runDetector', () => ({ loadImageData: vi.fn(), runDetector: vi.fn() }))
vi.mock('../media/videoStore', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../media/videoStore')>()),
  loadVideo: vi.fn(),
}))

const ada: Profile = { id: 'user_ada', name: 'Ada', bio: '' }
const bo: Profile = { id: 'user_bo', name: 'Bo', bio: '' }
const LIMB_LABELS: Record<Limb, string> = { LH: 'Left hand', RH: 'Right hand', LF: 'Left foot', RF: 'Right foot' }
/** How far a drawn hand or foot may be from its contact. */
const CONTACT_TOLERANCE_M = 0.006

const button = (card: HTMLElement, name: string) => within(card).getByRole('button', { name })
const press = (card: HTMLElement, name: string) => fireEvent.click(button(card, name))
const slider = (card: HTMLElement) => within(card).getByRole<HTMLInputElement>('slider', { name: 'Replay position' })
const article = (name: string) => screen.getByRole('article', { name })

/** Where a hand or foot is drawn, as a share of the photo's width and height. */
function drawn(card: HTMLElement, limb: Limb): { u: number; v: number } {
  const circles = within(card).getByTestId(`avatar-${limb}`).querySelectorAll('circle')
  const circle = circles[circles.length - 1]
  const [, , width, height] = circle.closest('svg')!.getAttribute('viewBox')!.split(' ').map(Number)
  return { u: Number(circle.getAttribute('cx')) / width, v: Number(circle.getAttribute('cy')) / height }
}
/** Every line, joint and outline of the figure. */
const figure = (card: HTMLElement) => within(card).getByTestId('avatar-overlay').innerHTML

/** The pose, note, moving limb and highlighted hold all belong to step `i`, and it is settled. */
function expectStep(card: HTMLElement, steps: BetaStep[], i: number, ctx: PlannerContext, holds: Post['holds']) {
  const step = steps[i]
  expect(within(card).getByText(`Step ${i + 1} of ${steps.length}`)).toBeInTheDocument()
  expect(within(card).getByTestId('replay-note').textContent).toBe(step.title)
  expect(card.querySelector('.limb')?.textContent ?? null).toBe(step.limb && LIMB_LABELS[step.limb])
  for (const limb of LIMBS) {
    const state = step.limb === limb ? 'moving' : step.contacts[limb] ? 'planted' : 'free'
    expect(within(card).getByTestId(`avatar-${limb}`).dataset.contact).toBe(state)
    const target = contactTarget(ctx, step.contacts, limb)
    if (!target) continue
    const at = ctx.frame.toWall(drawn(card, limb))
    expect(Math.hypot(at.x - target.x, at.y - target.y), `step ${i} ${limb}`).toBeLessThan(CONTACT_TOLERANCE_M)
  }
  const contact = step.limb && step.contacts[step.limb]
  const id = typeof contact === 'string' ? contact.split('@')[0] : contact?.kind === 'hold' ? contact.id : null
  const hot = card.querySelectorAll<HTMLElement>('.marker.hot')
  expect(hot).toHaveLength(id ? 1 : 0)
  if (!id) return
  const hold = holds.find((h) => h.id === id)!
  expect(hot[0]).toHaveTextContent(hold.label)
  expect(parseFloat(hot[0].style.left)).toBeCloseTo(hold.u * 100, 3)
  expect(parseFloat(hot[0].style.top)).toBeCloseTo(hold.v * 100, 3)
}

const deleteDatabase = (name: string) =>
  new Promise<void>((resolve, reject) => {
    const request = indexedDB.deleteDatabase(name)
    request.onsuccess = () => resolve()
    request.onerror = () => reject(request.error)
  })

beforeEach(async () => {
  vi.mocked(loadVideo).mockReset().mockResolvedValue(null)
  await deleteDatabase('crux-community')
})
afterEach(() => {
  stubMediaQueries(null)
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('a beta posted from the studio', () => {
  let route: Route
  let betas: Beta[]

  beforeAll(() => {
    for (const sample of sampleRoutes) {
      const loaded: Route = {
        ...sample.load(),
        id: 'replay-climb',
        name: 'Replay climb',
        studio: { step: 'beta', sizeSet: true, figure: null, postId: null },
      }
      const plan = planBeta(loaded, DEFAULT_CLIMBER, { timeBudgetMs: 60_000 })
      if (!plan.ok || plan.betas.length < 2) continue
      route = withPlan(loaded, plan)
      betas = plan.betas
      return
    }
    throw new Error('No sample has two betas.')
  }, 120_000)

  it('is the chosen one, and anyone can step through it after a restart', async () => {
    await localBoard([
      { table: 'profiles', value: ada },
      { table: 'profiles', value: bo },
    ])
    await saveClimb(route, { thumbnail: false })
    const first = render(<Crux />)
    fireEvent.click(await screen.findByRole('button', { name: /^Ada/ }))
    fireEvent.click(await screen.findByRole('button', { name: 'Profile' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Open draft Replay climb' }, { timeout: 5000 }))
    await screen.findByRole('group', { name: 'Beta player' }, { timeout: 5000 })
    fireEvent.click(screen.getByRole('button', { name: 'Details' }))
    fireEvent.click(screen.getByRole('button', { name: betas[1].label }))
    expect(screen.getByRole('button', { name: betas[1].label })).toHaveAttribute('aria-pressed', 'true')
    fireEvent.click(within(screen.getByRole('navigation', { name: 'Studio steps' })).getByRole('button', { name: 'Post' }))
    fireEvent.click(screen.getByRole('button', { name: 'Post this climb' }))
    fireEvent.click(within(screen.getByRole('dialog', { name: 'New post' })).getByRole('button', { name: 'Post climb' }))
    await screen.findByRole('article', { name: 'Replay climb' }, { timeout: 5000 })
    first.unmount()

    // Nothing that the post was made from is left: another climber, another user, and no climb.
    localStorage.clear()
    saveClimber({ ...DEFAULT_CLIMBER, name: 'Tall', heightM: 2.1, wingspanM: 2.2 })
    await deleteClimb(route.id)
    render(<Crux />)
    fireEvent.click(await screen.findByRole('button', { name: /^Bo/ }))
    const card = await screen.findByRole('article', { name: 'Replay climb' })
    const [post] = (await localBoard()).posts
    const { steps } = betas[1]
    expect(post.moves.map((m) => m.title)).toEqual(steps.map((s) => s.title))
    expect(post.moves.map((m) => m.title)).not.toEqual(betas[0].steps.map((s) => s.title))

    press(card, 'View beta')
    const ctx = buildContext(route, DEFAULT_CLIMBER)
    const seen: string[] = []
    for (let i = 0; i < steps.length; i++) {
      if (i > 0) press(card, 'Next step')
      expectStep(card, steps, i, ctx, post.holds)
      if (i > 0) expect(figure(card), `step ${i}`).not.toBe(seen[i - 1])
      seen.push(figure(card))
    }
    expect(button(card, 'Next step')).toBeDisabled()
    for (let i = steps.length - 2; i >= 0; i--) {
      press(card, 'Previous step')
      expectStep(card, steps, i, ctx, post.holds)
      expect(figure(card)).toBe(seen[i])
    }
    expect(button(card, 'Previous step')).toBeDisabled()
  }, 60_000)
})

describe('the replay player', () => {
  const video: VideoRef = { id: 'video_1', name: 'send.mov', type: 'video/quicktime', size: 5, durationS: 12, width: 1080, height: 1920 }
  const route = shortClimb()
  let plan: PlanResult
  let steps: BetaStep[]
  let ctx: PlannerContext
  let post: Post

  let frames = new Map<number, FrameRequestCallback>()
  let now = 0
  /** Run the next animation frame of everything that plays, `ms` after the last one. */
  const nextFrame = (ms: number) =>
    act(() => {
      now += ms
      const due = [...frames.values()]
      frames.clear()
      for (const run of due) run(now)
    })
  /** Play for this long. The first frame only starts the clock. */
  const playFor = (ms: number) => {
    nextFrame(0)
    nextFrame(ms)
  }

  beforeAll(() => {
    plan = planBeta(route, DEFAULT_CLIMBER)
    if (!plan.ok) throw new Error(plan.reason)
    steps = plan.betas[0].steps
    ctx = buildContext(route, DEFAULT_CLIMBER)
    const made = snapshot(withPlan(route, plan), ada)
    // One second for each step, so that the times below are easy to follow.
    post = { ...made, title: 'First', replay: { ...made.replay!, steps: made.replay!.steps.map((s) => ({ ...s, duration: 1 })) } }
  })
  beforeEach(() => {
    frames = new Map()
    now = 0
    let id = 0
    vi.stubGlobal('requestAnimationFrame', (run: FrameRequestCallback) => {
      frames.set(++id, run)
      return id
    })
    vi.stubGlobal('cancelAnimationFrame', (handle: number) => void frames.delete(handle))
  })

  const open = (...posts: Post[]) => {
    render(
      <>
        {posts.map((p) => (
          <PostCard key={p.id} post={p} me={bo} board={emptyBoard} write={async () => true} visit={() => {}} notify={() => {}} />
        ))}
      </>,
    )
    const cards = posts.map((p) => article(p.title))
    for (const card of cards) press(card, 'View beta')
    return cards
  }

  it('plays, pauses and scrubs, with everything from one time', () => {
    const [card] = open(post)
    const start = figure(card)
    press(card, 'Play replay')
    playFor(1500)
    expect(Number(slider(card).value)).toBeCloseTo(1.5, 6)
    expect(within(card).getByTestId('replay-note').textContent).toBe(steps[1].title)
    expect(figure(card)).not.toBe(start)
    press(card, 'Pause replay')
    expect(frames.size).toBe(0)

    // From halfway through a move, Previous goes to the end of the step before it.
    press(card, 'Previous step')
    expectStep(card, steps, 0, ctx, post.holds)
    press(card, 'Play replay')
    playFor(100)
    fireEvent.change(slider(card), { target: { value: String(steps.length) } })
    expect(button(card, 'Play replay')).toBeInTheDocument()
    expectStep(card, steps, steps.length - 1, ctx, post.holds)
  })

  it('stops at the end, and plays again from the start', () => {
    const [card] = open(post)
    press(card, 'Play replay')
    playFor(steps.length * 1000 + 500)
    expectStep(card, steps, steps.length - 1, ctx, post.holds)
    press(card, 'Play replay')
    expectStep(card, steps, 0, ctx, post.holds)
  })

  it('takes as long over a step as the post says', () => {
    const slow = { ...post, replay: { ...post.replay!, steps: post.replay!.steps.map((s) => ({ ...s, duration: 4 })) } }
    const [card] = open(slow)
    press(card, 'Play replay')
    playFor(6000)
    expect(Number(slider(card).value)).toBeCloseTo(1.5, 6)
  })

  it('keeps two open posts apart', () => {
    const [first, second] = open(post, { ...post, id: 'post_2', title: 'Second' })
    const start = figure(second)
    press(first, 'Next step')
    expectStep(first, steps, 1, ctx, post.holds)
    expectStep(second, steps, 0, ctx, post.holds)
    expect(figure(second)).toBe(start)
    press(second, 'Play replay')
    playFor(1500)
    expect(button(first, 'Play replay')).toBeInTheDocument()
    expectStep(first, steps, 1, ctx, post.holds)
    expect(Number(slider(second).value)).toBeCloseTo(1.5, 6)
  })

  it('jumps between settled positions with reduced motion', () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
    stubMediaQueries(['prefers-reduced-motion'])
    const [card] = open(post)
    expect(slider(card).step).toBe('1')
    press(card, 'Play replay')
    expect(frames.size).toBe(0)
    act(() => void vi.advanceTimersByTime(1000))
    expectStep(card, steps, 0, ctx, post.holds)
    act(() => void vi.advanceTimersByTime(1000))
    expectStep(card, steps, 1, ctx, post.holds)
  })

  it('steps with the arrow keys without turning the page', () => {
    const [card] = open({ ...post, video })
    fireEvent.keyDown(slider(card), { key: 'ArrowRight' })
    expectStep(card, steps, 1, ctx, post.holds)
    fireEvent.keyDown(slider(card), { key: 'ArrowLeft' })
    expectStep(card, steps, 0, ctx, post.holds)
    fireEvent.keyDown(slider(card), { key: 'ArrowLeft' })
    expectStep(card, steps, 0, ctx, post.holds)
    fireEvent.keyDown(slider(card), { key: ' ' })
    expect(button(card, 'Pause replay')).toBeInTheDocument()
    expect(button(card, 'Beta photo')).toHaveAttribute('aria-current', 'true')
  })

  it('pauses on the video page, and returns to the photo to play', () => {
    const [card] = open({ ...post, video })
    const pages = within(card).getByRole('group', { name: 'Pages' })
    Object.defineProperty(pages, 'clientWidth', { configurable: true, value: 300 })
    press(card, 'Play replay')
    press(card, 'Climb video')
    expect(button(card, 'Play replay')).toBeInTheDocument()
    expect(frames.size).toBe(0)
    expect(pages.scrollLeft).toBe(300)
    press(card, 'Play replay')
    expect(pages.scrollLeft).toBe(0)
    // The first scroll events still report the video page, which must not pause it again.
    pages.scrollLeft = 290
    fireEvent.scroll(pages)
    expect(button(card, 'Pause replay')).toBeInTheDocument()
    pages.scrollLeft = 0
    fireEvent.scroll(pages)
    expect(button(card, 'Beta photo')).toHaveAttribute('aria-current', 'true')
    expect(button(card, 'Pause replay')).toBeInTheDocument()
  })

  it('pauses when the beta is hidden, the photo leaves the screen or the app goes to the background', () => {
    let see = (_ratio: number) => {}
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        constructor(callback: (entries: { intersectionRatio: number }[]) => void) {
          see = (intersectionRatio) => callback([{ intersectionRatio }])
        }
        observe() {}
        disconnect() {}
      },
    )
    const [card] = open(post)
    press(card, 'Play replay')
    act(() => see(0.8))
    expect(button(card, 'Pause replay')).toBeInTheDocument()
    act(() => see(0.1))
    expect(button(card, 'Play replay')).toBeInTheDocument()

    press(card, 'Play replay')
    fireEvent(window, new Event('pagehide'))
    expect(button(card, 'Play replay')).toBeInTheDocument()

    press(card, 'Play replay')
    press(card, 'Hide beta')
    expect(frames.size).toBe(0)
    expect(within(card).queryByTestId('avatar-overlay')).not.toBeInTheDocument()
    press(card, 'View beta')
    expect(button(card, 'Play replay')).toBeInTheDocument()
  })

  it('still plays when the photo or the video is missing', async () => {
    const [card, bare] = open({ ...post, video }, { ...post, id: 'post_2', title: 'No photo', photo: '' })
    expect(await within(card).findByText('This video is no longer on this device.')).toBeInTheDocument()
    fireEvent.error(within(card).getByAltText('Wall photo of First'))
    for (const each of [card, bare]) {
      expect(within(each).getByText('The wall photo cannot be shown.')).toBeInTheDocument()
      expect(each.querySelector<HTMLElement>('.no-photo')!.style.aspectRatio).toBe('1000 / 1500')
      press(each, 'Next step')
      expectStep(each, steps, 1, ctx, post.holds)
    }
  })

  it('shows an older post as it was, and says that it has no replay', () => {
    const { replay: _replay, ...rest } = post
    const old: Post = { ...rest, moves: [post.moves[0], { title: 'Left hand up', target: 'fin@hand' }] }
    const [card] = open(old)
    expect(within(card).getByText('This post has no climber replay.')).toBeInTheDocument()
    expect(within(card).queryByTestId('avatar-overlay')).not.toBeInTheDocument()
    expect(within(card).queryByRole('slider')).not.toBeInTheDocument()
    press(card, 'Next step')
    expect(within(card).getByText('Left hand up')).toBeInTheDocument()
    // Earlier releases stored the spot on the hold too.
    expect(card.querySelector('.marker.hot')).toHaveTextContent('fin')
  })
})

describe.each([
  ['portrait', 1000, 1500],
  ['landscape', 1500, 1000],
])('on a %s photo', (_name, width, height) => {
  it('draws the climber in the box of the photo, on the holds', async () => {
    const route = shortClimb(width, height)
    const plan = planBeta(route, DEFAULT_CLIMBER)
    if (!plan.ok) throw new Error(plan.reason)
    const post = snapshot(withPlan(route, plan), ada)
    render(<PostCard post={post} me={bo} board={emptyBoard} write={async () => true} visit={() => {}} notify={() => {}} />)
    const card = article('Short climb')
    press(card, 'View beta')
    const { steps } = plan.betas[0]
    for (let i = 1; i < steps.length; i++) press(card, 'Next step')
    expectStep(card, steps, steps.length - 1, buildContext(route, DEFAULT_CLIMBER), post.holds)

    const svg = within(card).getByTestId('avatar-overlay').closest('svg')!
    const [, , w, h] = svg.getAttribute('viewBox')!.split(' ').map(Number)
    expect(w / h).toBeCloseTo(width / height, 6)
    // It stretches with the box, as the percentages of the markers do.
    expect(svg).toHaveAttribute('preserveAspectRatio', 'none')
    expect(svg.parentElement).toBe(within(card).getByRole('img').parentElement)
    // jsdom has no layout, so check that the style fills that box.
    const fs = await vi.importActual<{ readFileSync: (path: string, encoding: 'utf8') => string }>('node:fs')
    const rule = /\.replay-figure \{([^}]*)\}/.exec(fs.readFileSync('src/social/social.css', 'utf8'))![1]
    for (const declaration of ['position: absolute', 'inset: 0', 'width: 100%', 'height: 100%']) expect(rule).toContain(declaration)
  })
})

it('keeps the replay in the feed when a like is written', async () => {
  const route = shortClimb()
  const post = snapshot(withPlan(route, planBeta(route, DEFAULT_CLIMBER)), ada)
  await localBoard([
    { table: 'profiles', value: bo },
    { table: 'posts', value: post },
  ])
  render(<Crux />)
  fireEvent.click(await screen.findByRole('button', { name: /^Bo/ }))
  const card = await screen.findByRole('article', { name: 'Short climb' })
  press(card, 'View beta')
  press(card, 'Next step')
  const before = figure(card)
  press(card, 'Like (0)')
  await waitFor(() => expect(button(card, 'Like (1)')).toBeInTheDocument())
  expect(figure(card)).toBe(before)
  expect((await localBoard()).posts[0].replay).toEqual(post.replay)
})
