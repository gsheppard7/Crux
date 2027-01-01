import { useState } from 'react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { skeletonAt, skeletonToNormalized } from '../avatar/skeleton'
import { moveDurations } from '../avatar/timing'
import { DEFAULT_CLIMBER } from '../climber/profile'
import { normalizedToScreen } from '../model/coords'
import { createEmptyRoute, createHold, setWall } from '../model/route'
import type { Route } from '../model/schema'
import { buildContext } from '../planner/context'
import type { PlanClient } from '../planner/planClient'
import { planBeta } from '../planner/search'
import { planStamp } from '../planner/stamp'
import { LIMBS, type Beta, type PlanResult } from '../planner/types'
import { captureReplay } from '../social/replay'
import { stubMediaQueries } from '../test/media'
import { AvatarOverlay } from './AvatarOverlay'
import { BetaPanel, type BetaPlayback } from './BetaPanel'

const TRANSFORM = { scale: 0.5, offsetX: 10, offsetY: 20 }

/** One reach from a start jug to a finish jug, so planning is quick. */
function shortRoute(): Route {
  const r = createEmptyRoute({ image: { name: 't', width: 1000, height: 1500, dataUrl: null }, id: 'short' })
  const at = (id: string, x: number, y: number, foot = false) =>
    createHold({ id, label: id, u: x / 3, v: 1 - y / 4.5, radius: foot ? 0.02 : 0.04, type: foot ? 'edge' : 'jug', facingDeg: 0, allowHand: !foot })
  return {
    ...setWall(r, { metersPerPixel: 0.003, scaleSource: 'wall-width' }),
    holds: [at('s', 1.5, 1.7), at('fin', 1.5, 2.3), at('f1', 1.4, 0.5, true), at('f2', 1.6, 0.5, true), at('f3', 1.5, 0.95, true)],
    startHoldIds: ['s'],
    finishHoldIds: ['fin'],
  }
}

const route = shortRoute()
let plan: PlanResult
let beta: Beta

beforeAll(() => {
  plan = planBeta(route, DEFAULT_CLIMBER)
  if (!plan.ok) throw new Error(plan.reason)
  beta = plan.betas[0]
})
afterEach(() => {
  stubMediaQueries(null)
  vi.unstubAllGlobals()
})

function Harness({ current }: { current: Route }) {
  const [playback, setPlayback] = useState<BetaPlayback>({ beta: null, time: 0, ctx: null })
  return (
    <>
      <BetaPanel
        route={current}
        profile={DEFAULT_CLIMBER}
        sessionStamp={planStamp(route, DEFAULT_CLIMBER)}
        initialPlan={plan}
        initialBetaIndex={0}
        onEditClimber={() => {}}
        onPlayback={setPlayback}
        onPlanSaved={() => {}}
      />
      <svg>
        {playback.beta && playback.ctx && (
          <AvatarOverlay
            beta={playback.beta}
            ctx={playback.ctx}
            time={playback.time}
            transform={TRANSFORM}
            image={current.image}
            avatarColor="#fbbf24"
          />
        )}
      </svg>
    </>
  )
}

const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }))
/** The details take the place of the player strip, with its slider, until they are closed. */
const openDetails = () => click('Details')
const slider = () => screen.getByRole<HTMLInputElement>('slider', { name: 'Playback position' })
const position = () => Number(slider().value)

/** The drawn hands and feet are where the skeleton puts them at `time`. */
function expectClimberAt(time: number) {
  const ctx = buildContext(route, DEFAULT_CLIMBER)
  const joints = skeletonToNormalized(skeletonAt(beta, ctx, time).skeleton, ctx)
  for (const [limb, joint] of [
    ['LH', 'L_hand'],
    ['RH', 'R_hand'],
    ['LF', 'L_foot'],
    ['RF', 'R_foot'],
  ] as const) {
    const expected = normalizedToScreen(TRANSFORM, route.image, joints[joint])
    const drawn = screen.getByTestId(`avatar-${limb}`).querySelector('circle')!
    expect(Number(drawn.getAttribute('cx'))).toBeCloseTo(expected.x, 4)
    expect(Number(drawn.getAttribute('cy'))).toBeCloseTo(expected.y, 4)
  }
}

/** The title, the limb marked as moving and the settled pose all belong to step `i`. */
function expectMove(i: number) {
  const step = beta.steps[i]
  expect(screen.getByTestId('current-move').textContent).toBe(step.title)
  for (const limb of LIMBS) {
    const state = step.limb === limb ? 'moving' : step.contacts[limb] ? 'planted' : 'free'
    expect(screen.getByTestId(`avatar-${limb}`).dataset.contact, `step ${i} ${limb}`).toBe(state)
  }
  expectClimberAt(i + 1)
}

describe('beta player', () => {
  it('draws the climber on the photo at the current playback time', () => {
    render(<Harness current={route} />)
    expectClimberAt(0)
    click('Next')
    expect(position()).toBe(2)
    expectClimberAt(2)
    fireEvent.change(slider(), { target: { value: '1.5' } })
    expectClimberAt(1.5)
    expect(screen.getByTestId('current-move')).toHaveTextContent(beta.steps[1].title)
    openDetails()
    click('Last')
    expectClimberAt(beta.steps.length)
    click('Previous')
    expectClimberAt(beta.steps.length - 1)
    click('First')
    expectClimberAt(0)
    click('Close Beta details')
    expect(position()).toBe(0)
  })

  /** Take over the animation frames. Returns a function that runs the next one at a time in ms. */
  function stubFrames() {
    let frame: FrameRequestCallback | null = null
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      frame = cb
      return 1
    })
    vi.stubGlobal('cancelAnimationFrame', () => {
      frame = null
    })
    return (now: number) =>
      act(() => {
        const run = frame
        frame = null
        run?.(now)
      })
  }

  it('gives each move its own time, the same as in a post', () => {
    const runFrame = stubFrames()
    const ctx = buildContext(route, DEFAULT_CLIMBER)
    const seconds = moveDurations(beta, ctx)
    expect(captureReplay(beta, ctx, '#fbbf24')!.steps.map((s) => s.duration)).toEqual(seconds)
    expect(seconds[1]).not.toBe(1)
    render(<Harness current={route} />)
    click('Play')
    runFrame(0)
    runFrame(1000 * (seconds[0] + seconds[1] / 2))
    expect(position()).toBeCloseTo(1.5, 2)
    runFrame(1000 * (seconds[0] + seconds[1]))
    expect(position()).toBeCloseTo(2, 2)
  })

  it('plays at the chosen speed, and scrubbing pauses it', () => {
    const runFrame = stubFrames()
    render(<Harness current={route} />)
    openDetails()
    fireEvent.change(screen.getByRole('combobox', { name: 'Playback speed' }), { target: { value: '2' } })
    click('Close Beta details')
    click('Play')
    runFrame(0)
    runFrame(250)
    expect(position()).toBeCloseTo(0.5, 6)
    expectClimberAt(0.5)

    fireEvent.change(slider(), { target: { value: '0.25' } })
    expect(screen.getByRole('button', { name: 'Play' })).toBeInTheDocument()
    runFrame(2000)
    expect(position()).toBe(0.25)

    click('Play')
    click('Pause')
    runFrame(3000)
    expect(position()).toBe(0.25)
  })

  it('pauses when the app goes to the background, instead of skipping ahead on return', () => {
    const runFrame = stubFrames()
    render(<Harness current={route} />)
    click('Play')
    runFrame(0)
    runFrame(250)
    const before = position()
    expect(before).toBeGreaterThan(0)
    fireEvent(window, new Event('pagehide'))
    expect(screen.getByRole('button', { name: 'Play' })).toBeInTheDocument()
    // Frames stop in the background. The next one comes a minute later.
    runFrame(60_000)
    expect(position()).toBe(before)
  })

  it('jumps to a move from the list, which has no scroll area of its own', () => {
    render(<Harness current={route} />)
    openDetails()
    const list = screen.getByRole('list', { name: 'Moves' })
    expect(list.className).not.toMatch(/overflow|max-h/)
    const moves = within(list).getAllByRole('button')
    expect(moves).toHaveLength(beta.steps.length)
    fireEvent.click(moves[1])
    expect(moves[1]).toHaveAttribute('aria-current', 'step')
    expect(moves[0]).not.toHaveAttribute('aria-current')
    click('Close Beta details')
    expect(position()).toBe(2)
    expectMove(1)
  })

  it('names the move whose end it shows, whether stepped to or chosen from the list', () => {
    render(<Harness current={route} />)
    expectMove(0)
    expect(screen.getByRole('button', { name: 'Previous' })).toBeDisabled()
    for (let i = 1; i < beta.steps.length; i++) {
      click('Next')
      expectMove(i)
    }
    expect(screen.getByRole('button', { name: 'Next' })).toBeDisabled()
    for (let i = beta.steps.length - 2; i >= 0; i--) {
      click('Previous')
      expectMove(i)
    }
    for (let i = beta.steps.length - 1; i >= 0; i--) {
      openDetails()
      fireEvent.click(within(screen.getByRole('list', { name: 'Moves' })).getAllByRole('button')[i])
      click('Close Beta details')
      expectMove(i)
    }
  })

  it('shows only settled positions with reduced motion, also when it is turned on halfway through a move', () => {
    const { rerender } = render(<Harness current={route} />)
    expect(slider().step).toBe('0.01')
    fireEvent.change(slider(), { target: { value: '1.5' } })
    expect(position()).toBe(1.5)

    stubMediaQueries(['prefers-reduced-motion'])
    rerender(<Harness current={route} />)
    expect(slider().step).toBe('1')
    expect(position()).toBe(2)
    expectMove(1)

    fireEvent.change(slider(), { target: { value: '0.7' } })
    expect(position()).toBe(1)
    expectMove(0)
  })

  it('hides the climber and says so when the plan is outdated', () => {
    const { rerender } = render(<Harness current={route} />)
    expect(screen.getByTestId('avatar-overlay')).toBeInTheDocument()
    expect(screen.queryByText(/re-run/)).not.toBeInTheDocument()
    rerender(<Harness current={setWall(route, { angleDeg: 20 })} />)
    expect(screen.queryByTestId('avatar-overlay')).not.toBeInTheDocument()
    expect(screen.getByText(/re-run/)).toBeInTheDocument()
  })

  it('always says that the beta is an estimate, and points to the warnings', () => {
    render(<Harness current={route} />)
    const player = within(screen.getByRole('group', { name: 'Beta player' }))
    expect(player.getByText(/not proof that a move is possible or safe/)).toBeVisible()
    expect(player.getByText(/warnings? in Details/)).toBeVisible()
    expect(screen.queryByRole('list', { name: 'Warnings' })).not.toBeInTheDocument()
  })

  it('has the warnings and estimates in the details, and search figures out of view', () => {
    render(<Harness current={route} />)
    openDetails()
    expect(within(screen.getByRole('list', { name: 'Warnings' })).getByText(/No floor line set/)).toBeVisible()
    for (const caveat of beta.caveats) expect(screen.getByText(caveat)).toBeVisible()
    expect(screen.getByText(/This beta is an estimate/)).toBeVisible()
    expect(screen.getByText(/Searched/).closest('details')).not.toHaveAttribute('open')
  })
})

describe('honest results', () => {
  const show = (initialPlan: PlanResult) => {
    render(
      <BetaPanel
        route={route}
        profile={DEFAULT_CLIMBER}
        sessionStamp={planStamp(route, DEFAULT_CLIMBER)}
        initialPlan={initialPlan}
        initialBetaIndex={0}
        onEditClimber={() => {}}
        onPlayback={() => {}}
        onPlanSaved={() => {}}
      />,
    )
    openDetails()
  }

  it('explains the hardest part and lists the doubts of a low-confidence beta', () => {
    show({ ok: true, warnings: [], stats: { expanded: 1, ms: 1 }, betas: [{ ...beta, confidence: 'low', doubts: ['Step 1: a test doubt.'] }] })
    expect(beta.crux).toMatch(/^Hardest part: /)
    expect(screen.getByText(beta.crux!)).toBeVisible()
    expect(screen.getByText(/^Low confidence/)).toBeVisible()
    expect(within(screen.getByRole('list', { name: 'Doubts' })).getByText('Step 1: a test doubt.')).toBeVisible()
    expect(screen.getByText(/No clearly different way up/)).toBeVisible()
  })

  it('says that a partial beta does not reach the finish', () => {
    show({ ok: false, reason: 'No complete sequence found.', diagnostics: ['The next hold is too far.'], warnings: [], partial: beta, stats: { expanded: 1, ms: 1 } })
    expect(screen.getByText(/does not reach the finish/)).toBeVisible()
    expect(screen.getByText('The next hold is too far.')).toBeInTheDocument()
  })

  it('still shows a plan saved before the movement model', () => {
    const { crux: _crux, confidence: _confidence, doubts: _doubts, ...old } = beta
    const steps = old.steps.map(({ prep: _prep, fatigue: _fatigue, effort: _effort, ...s }) => s)
    show({ ok: true, warnings: [], stats: { expanded: 1, ms: 1 }, betas: [{ ...old, steps }] })
    expect(screen.getByText(/^Verdict/)).toBeVisible()
    expect(screen.queryByText(/confidence/i)).not.toBeInTheDocument()
    expect(screen.getByRole('list', { name: 'Moves' })).toBeVisible()
  })
})

describe('async planning states and stale rejection', () => {
  function deferredClient() {
    const calls: {
      route: Route
      profile: typeof DEFAULT_CLIMBER
      signal?: AbortSignal
      resolve: (value: PlanResult) => void
      reject: (reason: unknown) => void
    }[] = []
    const client: PlanClient = {
      plan: (r, p, _opts, signal) =>
        new Promise<PlanResult>((resolve, reject) => {
          calls.push({ route: r, profile: p, signal, resolve, reject })
        }),
    }
    return { client, calls }
  }

  it('shows planning status and cancel button, and drops cancelled results', async () => {
    const { client, calls } = deferredClient()
    const onPlanSaved = vi.fn()
    render(
      <BetaPanel
        route={route}
        profile={DEFAULT_CLIMBER}
        sessionStamp=""
        initialPlan={null}
        initialBetaIndex={0}
        onEditClimber={() => {}}
        onPlayback={() => {}}
        onPlanSaved={onPlanSaved}
        client={client}
      />,
    )
    click('Find beta')
    expect(screen.getByRole('status')).toHaveTextContent('Planning beta…')
    const cancel = screen.getByRole('button', { name: 'Cancel beta planning' })
    expect(calls).toHaveLength(1)
    fireEvent.click(cancel)
    expect(calls[0].signal?.aborted).toBe(true)
    expect(screen.getByRole('button', { name: 'Find beta' })).toBeEnabled()

    await act(async () => {
      calls[0].resolve(plan)
    })
    expect(onPlanSaved).not.toHaveBeenCalled()
  })

  it('shows an error alert when planning fails and lets the user retry', async () => {
    const { client, calls } = deferredClient()
    const onPlanSaved = vi.fn()
    render(
      <BetaPanel
        route={route}
        profile={DEFAULT_CLIMBER}
        sessionStamp=""
        initialPlan={null}
        initialBetaIndex={0}
        onEditClimber={() => {}}
        onPlayback={() => {}}
        onPlanSaved={onPlanSaved}
        client={client}
      />,
    )
    click('Find beta')
    await act(async () => {
      calls[0].reject(new Error('Planner crashed'))
    })
    expect(screen.getByRole('alert')).toHaveTextContent('Planner crashed')
    expect(screen.getByRole('button', { name: 'Find beta' })).toBeEnabled()
    expect(onPlanSaved).not.toHaveBeenCalled()
  })

  it('drops a result when the route is edited, switched, profile changed, or unmounted', async () => {
    const scenarios: {
      name: string
      change: (rerender: ReturnType<typeof render>['rerender'], unmount: () => void, client: PlanClient, onPlanSaved: () => void) => void
    }[] = [
      {
        name: 'edited route',
        change: (rerender, _unmount, client, onPlanSaved) =>
          rerender(
            <BetaPanel
              route={setWall(route, { angleDeg: 25 })}
              profile={DEFAULT_CLIMBER}
              sessionStamp=""
              initialPlan={null}
              initialBetaIndex={0}
              onEditClimber={() => {}}
              onPlayback={() => {}}
              onPlanSaved={onPlanSaved}
              client={client}
            />,
          ),
      },
      {
        name: 'different climb',
        change: (rerender, _unmount, client, onPlanSaved) =>
          rerender(
            <BetaPanel
              route={{ ...route, id: 'other-climb' }}
              profile={DEFAULT_CLIMBER}
              sessionStamp=""
              initialPlan={null}
              initialBetaIndex={0}
              onEditClimber={() => {}}
              onPlayback={() => {}}
              onPlanSaved={onPlanSaved}
              client={client}
            />,
          ),
      },
      {
        name: 'changed profile',
        change: (rerender, _unmount, client, onPlanSaved) =>
          rerender(
            <BetaPanel
              route={route}
              profile={{ ...DEFAULT_CLIMBER, heightM: DEFAULT_CLIMBER.heightM + 0.1 }}
              sessionStamp=""
              initialPlan={null}
              initialBetaIndex={0}
              onEditClimber={() => {}}
              onPlayback={() => {}}
              onPlanSaved={onPlanSaved}
              client={client}
            />,
          ),
      },
      {
        name: 'unmounted view',
        change: (_rerender, unmount) => unmount(),
      },
    ]

    for (const s of scenarios) {
      const { client, calls } = deferredClient()
      const onPlanSaved = vi.fn()
      const view = render(
        <BetaPanel
          route={route}
          profile={DEFAULT_CLIMBER}
          sessionStamp=""
          initialPlan={null}
          initialBetaIndex={0}
          onEditClimber={() => {}}
          onPlayback={() => {}}
          onPlanSaved={onPlanSaved}
          client={client}
        />,
      )
      click('Find beta')
      s.change(view.rerender, view.unmount, client, onPlanSaved)
      expect(calls[0].signal?.aborted, s.name).toBe(true)
      await act(async () => {
        calls[0].resolve(plan)
      })
      expect(onPlanSaved, s.name).not.toHaveBeenCalled()
      view.unmount()
    }
  })

  it('invalidates a pending plan on a name-only profile change without saving the old profile', async () => {
    const { client, calls } = deferredClient()
    const saved: { name: string; stamp: string }[] = []
    const original = { ...DEFAULT_CLIMBER, name: 'Alex' }
    const renamed = { ...DEFAULT_CLIMBER, name: 'Sam' }
    expect(planStamp(route, original)).toBe(planStamp(route, renamed))

    const renderWith = (profile: typeof DEFAULT_CLIMBER) => (
      <BetaPanel
        route={route}
        profile={profile}
        sessionStamp=""
        initialPlan={null}
        initialBetaIndex={0}
        onEditClimber={() => {}}
        onPlayback={() => {}}
        onPlanSaved={(_res, _idx, stamp) => saved.push({ name: profile.name, stamp })}
        client={client}
      />
    )

    const view = render(renderWith(original))
    click('Find beta')
    expect(screen.getByRole('status')).toHaveTextContent('Planning beta…')

    view.rerender(renderWith(renamed))
    expect(calls[0].signal?.aborted).toBe(true)
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Cancel beta planning' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Find beta' })).toBeEnabled()

    await act(async () => {
      calls[0].resolve(plan)
    })
    expect(saved).toEqual([])
  })

  it('clears planning state on invalidation so edit then undo does not show a perpetual spinner', async () => {
    const { client, calls } = deferredClient()
    const onPlanSaved = vi.fn()
    const edited = setWall(route, { angleDeg: 25 })

    const renderWith = (current: Route) => (
      <BetaPanel
        route={current}
        profile={DEFAULT_CLIMBER}
        sessionStamp=""
        initialPlan={null}
        initialBetaIndex={0}
        onEditClimber={() => {}}
        onPlayback={() => {}}
        onPlanSaved={onPlanSaved}
        client={client}
      />
    )

    const view = render(renderWith(route))
    click('Find beta')
    expect(screen.getByRole('status')).toHaveTextContent('Planning beta…')

    view.rerender(renderWith(edited))
    expect(calls[0].signal?.aborted).toBe(true)
    expect(screen.queryByRole('status')).not.toBeInTheDocument()

    // Undo back to the exact original route.
    view.rerender(renderWith(route))
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Cancel beta planning' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Find beta' })).toBeEnabled()

    await act(async () => {
      calls[0].resolve(plan)
    })
    expect(onPlanSaved).not.toHaveBeenCalled()
  })

  it('uses planClient instead of calling planBeta directly outside src/planner', () => {
    const sources = import.meta.glob<string>('../**/*.{ts,tsx}', { query: '?raw', import: 'default', eager: true })
    const app = Object.entries(sources).filter(([path]) => !/\.test\.tsx?$/.test(path) && !path.startsWith('../planner/'))
    const directCalls = app.filter(([, text]) => /\bplanBeta\s*\(/.test(text)).map(([path]) => path)
    expect(directCalls).toEqual([])
  })
})

describe('2D only', () => {
  it('has no 3D view or 3D import in the app source', () => {
    const sources = import.meta.glob<string>('../**/*.{ts,tsx}', { query: '?raw', import: 'default', eager: true })
    const app = Object.entries(sources).filter(([path]) => !/\.test\.tsx?$/.test(path))
    expect(app.length).toBeGreaterThan(30)
    const uses3D = app.filter(([, text]) => /['"](three|@react-three)(\/[^'"]*)?['"]|WallPreview3D/.test(text)).map(([path]) => path)
    expect(uses3D).toEqual([])
  })
})
