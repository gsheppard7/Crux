import { useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { bodyDims, DEFAULT_CLIMBER } from '../climber/profile'
import { fitView, normalizedToScreen, screenToImage, viewTransform, type Normalized, type ViewState } from '../model/coords'
import { createEmptyRoute, createHold, setWall } from '../model/route'
import type { Hold, Route } from '../model/schema'
import { useRouteEditor } from '../state/useRouteEditor'
import { applyFigureScale, figureOf, placeFigure, type Figure } from '../studio/climberScale'
import { stubMediaQueries } from '../test/media'
import { EditorCanvas, LONG_PRESS_MS, type Tool } from './EditorCanvas'

// jsdom has no layout, so the canvas uses its 800×600 fallback size.
const SIZE = { width: 800, height: 600 }
const IMAGE = { name: 't', width: 1000, height: 1000, dataUrl: 'data:image/png;base64,AAAA' }
const SCALE = viewTransform(SIZE, IMAGE, fitView(IMAGE)).scale
const HEIGHT_M = DEFAULT_CLIMBER.heightM
const DIMS = bodyDims(DEFAULT_CLIMBER)

/** Hold `a` is drawn at the canvas center, (400, 300). */
function twoHolds(b: { u: number; v: number } = { u: 0.2, v: 0.2 }): Route {
  return {
    ...createEmptyRoute({ image: IMAGE, id: 'touch' }),
    holds: [createHold({ id: 'a', label: '1', u: 0.5, v: 0.5 }), createHold({ id: 'b', label: '2', ...b })],
  }
}

interface Snapshot {
  holds: Hold[]
  selectedId: string | null
  view: ViewState
  canUndo: boolean
  /** Holds and places on the photo that were tapped. */
  tapped: string[]
  added: Normalized[]
  figure: Figure
}

interface Options {
  route: Route
  tool: Tool
  selected: string | null
  readOnly: boolean
  compact: boolean
  showOffRoute: boolean
  withFigure: boolean
  zoom: number
}

function Harness({ route, tool: initialTool, selected, readOnly, compact, showOffRoute, withFigure, zoom }: Options) {
  const editor = useRouteEditor(() => route)
  const [selectedId, setSelectedId] = useState(selected)
  const [tool, setTool] = useState(initialTool)
  const [view, setView] = useState(() => ({ ...fitView(route.image), zoom }))
  const [tapped, setTapped] = useState<string[]>([])
  const [added, setAdded] = useState<Normalized[]>([])
  const figure = figureOf(editor.route, HEIGHT_M)
  const snapshot: Snapshot = { holds: editor.route.holds, selectedId, view, canUndo: editor.canUndo, tapped, added, figure }
  return (
    <>
      <EditorCanvas
        route={editor.route}
        selectedId={selectedId}
        onSelect={setSelectedId}
        onTapHold={(id) => setTapped((ids) => [...ids, id])}
        onTapPhoto={(point) => setAdded((points) => [...points, point])}
        tool={tool}
        onToolChange={setTool}
        view={view}
        onViewChange={setView}
        apply={editor.apply}
        cancelEdit={editor.cancelEdit}
        readOnly={readOnly}
        compact={compact}
        showOffRoute={showOffRoute}
        figure={
          withFigure
            ? {
                figure,
                dims: DIMS,
                color: '#fbbf24',
                onChange: (next, change, session) =>
                  editor.apply((r) => (change === 'move' ? placeFigure(r, next) : applyFigureScale(r, next, HEIGHT_M)), {
                    coalesceKey: session,
                    sticky: true,
                  }),
              }
            : undefined
        }
      />
      <output data-testid="snapshot">{JSON.stringify(snapshot)}</output>
    </>
  )
}

const setup = (options: Partial<Options> = {}) =>
  render(
    <Harness route={twoHolds()} tool="tap" selected={null} readOnly={false} compact={false} showOffRoute withFigure={false} zoom={1} {...options} />,
  )
const state = () => JSON.parse(screen.getByTestId('snapshot').textContent!) as Snapshot
const canvas = () => screen.getByRole('application', { name: 'Hold annotation canvas' })
const holdTarget = (id: string) => screen.getByTestId(`hold-${id}`).querySelector('circle')!

function touch(type: 'pointerDown' | 'pointerMove' | 'pointerUp' | 'pointerCancel', pointerId: number, x: number, y: number, target: Element = canvas()) {
  fireEvent[type](target, { pointerId, pointerType: 'touch', button: 0, clientX: x, clientY: y })
}
function tap(x: number, y: number, target?: Element) {
  touch('pointerDown', 1, x, y, target)
  touch('pointerUp', 1, x, y)
}

afterEach(() => {
  stubMediaQueries(null)
  vi.useRealTimers()
})

describe('one tap', () => {
  it('reports a tapped hold without selecting it', () => {
    setup()
    tap(400, 300, holdTarget('a'))
    expect(state()).toMatchObject({ tapped: ['a'], added: [], selectedId: null, canUndo: false })
  })

  it('reports where the bare photo was tapped', () => {
    setup()
    tap(300, 200)
    const at = screenToImage(viewTransform(SIZE, IMAGE, state().view), { x: 300, y: 200 })
    const { added, tapped } = state()
    expect(added).toHaveLength(1)
    expect(added[0].u).toBeCloseTo(at.x / IMAGE.width, 6)
    expect(added[0].v).toBeCloseTo(at.y / IMAGE.height, 6)
    expect(tapped).toEqual([])
  })

  it('adds nothing beside the photo', () => {
    setup()
    tap(10, 300)
    expect(state().added).toEqual([])
  })

  it('works with a mouse too', () => {
    setup()
    const mouse = { pointerId: 1, pointerType: 'mouse', button: 0, clientX: 300, clientY: 200 }
    fireEvent.pointerDown(canvas(), mouse)
    fireEvent.pointerUp(canvas(), mouse)
    expect(state().added).toHaveLength(1)
  })

  it('pans on a drag, and neither adds a hold nor moves the one under the finger', () => {
    setup()
    const before = state()
    for (const target of [canvas(), holdTarget('a')]) {
      touch('pointerDown', 1, 400, 300, target)
      touch('pointerMove', 1, 460, 300)
      touch('pointerUp', 1, 460, 300)
    }
    expect(state()).toMatchObject({ holds: before.holds, tapped: [], added: [], selectedId: null, canUndo: false })
    expect(state().view.center.x).toBeLessThan(before.view.center.x)
  })

  it.each([
    ['the photo', () => canvas()],
    ['a hold', () => holdTarget('a')],
  ])('adds and toggles nothing when a second finger joins one on %s', (_name, target) => {
    setup()
    const before = state()
    touch('pointerDown', 1, 400, 300, target())
    touch('pointerDown', 2, 500, 300)
    touch('pointerUp', 1, 400, 300)
    touch('pointerUp', 2, 500, 300)
    expect(state()).toEqual(before)
  })

  it('does nothing when the system takes the touch away', () => {
    setup()
    const before = state()
    touch('pointerDown', 1, 300, 200)
    touch('pointerCancel', 1, 300, 200)
    touch('pointerUp', 1, 300, 200)
    expect(state()).toEqual(before)
  })
})

describe('long press', () => {
  const wait = () => act(() => void vi.advanceTimersByTime(LONG_PRESS_MS + 10))

  it('selects a hold and does not count as a tap', () => {
    vi.useFakeTimers()
    setup()
    touch('pointerDown', 1, 400, 300, holdTarget('a'))
    wait()
    touch('pointerUp', 1, 400, 300)
    expect(state()).toMatchObject({ selectedId: 'a', tapped: [], canUndo: false })
  })

  it('does not select once the finger has moved, or when read-only', () => {
    vi.useFakeTimers()
    const { unmount } = setup()
    touch('pointerDown', 1, 400, 300, holdTarget('a'))
    touch('pointerMove', 1, 460, 300)
    wait()
    expect(state().selectedId).toBeNull()
    unmount()

    setup({ readOnly: true })
    touch('pointerDown', 1, 400, 300, holdTarget('a'))
    wait()
    expect(state().selectedId).toBeNull()
  })
})

/** Overlapping holds, and a point that is on all of them. `big` is the largest. */
const OVERLAPS: { name: string; holds: Hold[]; point: Normalized }[] = [
  {
    name: 'a small hold inside a volume',
    holds: [createHold({ id: 'big', u: 0.5, v: 0.5, radius: 0.15, type: 'volume' }), createHold({ id: 'small', u: 0.55, v: 0.5, radius: 0.02 })],
    point: { u: 0.55, v: 0.5 },
  },
  {
    name: 'coincident centers',
    holds: [createHold({ id: 'big', u: 0.5, v: 0.5, radius: 0.06 }), createHold({ id: 'small', u: 0.5, v: 0.5, radius: 0.03 })],
    point: { u: 0.5, v: 0.5 },
  },
  {
    name: 'partial overlap',
    holds: [createHold({ id: 'big', u: 0.48, v: 0.5, radius: 0.042 }), createHold({ id: 'small', u: 0.54, v: 0.5, radius: 0.04 })],
    point: { u: 0.51, v: 0.5 },
  },
  {
    name: 'four holds on top of each other',
    holds: [
      createHold({ id: 'big', u: 0.5, v: 0.5, radius: 0.15, type: 'volume' }),
      createHold({ id: 'second', u: 0.52, v: 0.5, radius: 0.06 }),
      createHold({ id: 'third', u: 0.53, v: 0.5, radius: 0.03 }),
      createHold({ id: 'small', u: 0.54, v: 0.5, radius: 0.02 }),
    ],
    point: { u: 0.54, v: 0.5 },
  },
]
const labelled = (holds: Hold[]) => holds.map((h) => ({ ...h, label: h.id }))
const overlapping = (holds: Hold[]): Route => ({ ...createEmptyRoute({ image: IMAGE, id: 'overlap' }), holds: labelled(holds) })

const chooser = () => screen.queryByRole('menu')
const choices = () => [...document.querySelectorAll<HTMLElement>('[data-choice]')].map((el) => el.dataset.choice)
const choose = (id: string) => fireEvent.click(screen.getByRole('menuitem', { name: new RegExp(`^Hold ${id},`) }))
/** The hold that is pointed out on the photo as the one an action will change. */
const pointedOut = () =>
  [...document.querySelectorAll<HTMLElement>('[data-testid^="highlight-"][data-focused="true"]')].map((el) => el.dataset.testid!.slice('highlight-'.length))
const key = (name: string, init: object = {}) => fireEvent.keyDown(canvas(), { key: name, ...init })

describe.each(OVERLAPS)('overlapping holds: $name', ({ holds, point }) => {
  const orders = [
    ['drawn in order', holds],
    ['drawn in reverse', [...holds].reverse()],
  ] as const
  const cases = orders.flatMap(([order, list]) =>
    [null, 'big'].flatMap((selected) => [1, 4].map((zoom) => ({ order, list, selected, zoom, state: selected ? 'the large one open' : 'none open' }))),
  )

  describe.each(cases)('$order, $state, zoom $zoom', ({ list, selected, zoom }) => {
    const open = () => setup({ route: overlapping([...list]), selected, zoom })
    const at = normalizedToScreen(viewTransform(SIZE, IMAGE, { ...fitView(IMAGE), zoom }), IMAGE, point)

    it.each(['touch', 'mouse'])('offers every hold to a %s tap, and changes nothing before the choice', (pointerType) => {
      for (const { id } of holds) {
        const { unmount } = open()
        const before = state()
        // The browser sends the press to whatever is painted on top, which is the open hold or the last one.
        const top = holdTarget(selected ?? list[list.length - 1].id)
        const press = { pointerId: 1, pointerType, button: 0, clientX: at.x, clientY: at.y }
        fireEvent.pointerDown(top, press)
        fireEvent.pointerUp(canvas(), press)
        expect(state()).toEqual(before)
        expect(choices()).toHaveLength(holds.length)
        expect(choices()[0]).toBe('small')
        expect(pointedOut()).toEqual(['small'])

        choose(id)
        expect(state()).toEqual({ ...before, tapped: [id] })
        expect(chooser()).not.toBeInTheDocument()
        unmount()
      }
    })

    it('reaches every hold with the keyboard', () => {
      for (const { id } of holds) {
        const { unmount } = open()
        const before = state()
        if (!selected) key('PageDown')
        const seen = new Set<string>()
        for (let i = 0; i < holds.length; i++) {
          key('c')
          expect(pointedOut()).toHaveLength(1)
          seen.add(pointedOut()[0])
        }
        expect([...seen].sort()).toEqual(holds.map((h) => h.id).sort())
        while (pointedOut()[0] !== id) key('c')
        expect(screen.getByTestId('aimed-hold')).toHaveTextContent(new RegExp(`^Hold ${id}, .* of ${holds.length} overlapping`))
        expect(state()).toMatchObject({ holds: before.holds, tapped: [], canUndo: false })

        key('Enter')
        expect(state()).toMatchObject({ holds: before.holds, tapped: [id], canUndo: false })
        unmount()
      }
    })
  })
})

describe('the chooser', () => {
  const [{ holds }] = OVERLAPS
  const at = { x: 400 + 50 * SCALE, y: 300 }
  const ask = (options: Partial<Options> = {}) => {
    const view = setup({ route: overlapping(holds), ...options })
    tap(at.x, at.y, holdTarget('big'))
    expect(chooser()).toBeInTheDocument()
    return view
  }

  it('points out the focused hold on the photo', () => {
    ask()
    fireEvent.keyDown(window, { key: 'ArrowDown' })
    expect(pointedOut()).toEqual(['big'])
    expect(screen.getByTestId('highlight-small')).toHaveAttribute('data-focused', 'false')
    expect(state().tapped).toEqual([])
  })

  it.each<[string, () => void]>([
    ['Escape', () => void fireEvent.keyDown(window, { key: 'Escape' })],
    ['its close button', () => void fireEvent.click(screen.getByRole('menuitem', { name: /^Cancel/ }))],
    ['a tap on the bare photo', () => tap(200, 100)],
    ['a tap on a hold', () => tap(at.x, at.y, holdTarget('small'))],
  ])('closes on %s without a change', (_name, dismiss) => {
    ask()
    const before = state()
    dismiss()
    expect(chooser()).not.toBeInTheDocument()
    expect(pointedOut()).toEqual([])
    expect(state()).toEqual(before)
  })

  it('closes on a second finger, which can then pinch', () => {
    setup({ route: overlapping(holds) })
    vi.useFakeTimers()
    touch('pointerDown', 1, at.x, at.y, holdTarget('big'))
    act(() => void vi.advanceTimersByTime(LONG_PRESS_MS + 10))
    expect(chooser()).toBeInTheDocument()
    touch('pointerDown', 2, at.x + 100, at.y)
    expect(chooser()).not.toBeInTheDocument()
    touch('pointerMove', 2, at.x + 200, at.y)
    expect(state().view.zoom).toBeCloseTo(2, 6)
    expect(state()).toMatchObject({ tapped: [], added: [], selectedId: null, canUndo: false })
  })

  it.each<[string, () => void]>([
    [
      'a pan',
      () => {
        touch('pointerDown', 1, 300, 200)
        touch('pointerMove', 1, 340, 200)
        touch('pointerUp', 1, 340, 200)
      },
    ],
    ['the zoom button', () => void fireEvent.click(screen.getByRole('button', { name: 'Zoom in' }))],
    ['the mouse wheel', () => void fireEvent.wheel(screen.getByTestId('editor-canvas'), { deltaY: -200, clientX: 400, clientY: 300 })],
  ])('closes on %s, which still moves the photo', (_name, move) => {
    ask()
    const before = state()
    move()
    expect(chooser()).not.toBeInTheDocument()
    expect(state().view).not.toEqual(before.view)
    expect(state()).toEqual({ ...before, view: state().view })
  })

  it('asks before a long press opens details, also over the open hold', () => {
    vi.useFakeTimers()
    for (const selected of [null, 'big']) {
      const { unmount } = setup({ route: overlapping(holds), selected })
      touch('pointerDown', 1, at.x, at.y, holdTarget('big'))
      act(() => void vi.advanceTimersByTime(LONG_PRESS_MS + 10))
      touch('pointerUp', 1, at.x, at.y)
      expect(state()).toMatchObject({ selectedId: selected, tapped: [] })
      choose('small')
      expect(state()).toMatchObject({ selectedId: 'small', tapped: [], canUndo: false })
      unmount()
    }
  })
})

describe('an open hold under or beside others', () => {
  it('is dragged from anywhere on it, also over a smaller hold', () => {
    const [{ holds }] = OVERLAPS
    setup({ route: overlapping(holds), selected: 'big' })
    const x = 400 + 50 * SCALE
    touch('pointerDown', 1, x, 300, holdTarget('big'))
    touch('pointerMove', 1, x + 60, 300)
    touch('pointerUp', 1, x + 60, 300)
    const [big, small] = state().holds
    expect(big.u).toBeCloseTo(0.5 + 60 / SCALE / IMAGE.width, 6)
    expect(small.u).toBe(0.55)
    expect(state().tapped).toEqual([])
    expect(chooser()).not.toBeInTheDocument()
  })

  it('does not block a hold that its resize handle covers', () => {
    stubMediaQueries(['coarse'])
    setup({ route: twoHolds({ u: 0.585, v: 0.5 }), selected: 'a' })
    const area = screen.getByTestId('resize-touch-area')
    tap(Number(area.getAttribute('cx')), 300, area)
    expect(state()).toMatchObject({ tapped: ['b'], canUndo: false })
  })
})

describe('the keyboard', () => {
  const spread = (): Route => overlapping([createHold({ id: 'low', u: 0.5, v: 0.8 }), createHold({ id: 'mid', u: 0.5, v: 0.5 }), createHold({ id: 'side', u: 0.8, v: 0.5 })])

  it('moves between holds, says where each is, and opens details', () => {
    setup({ route: spread() })
    expect(canvas()).toHaveAttribute('tabindex', '0')
    key('ArrowUp')
    expect(screen.getByTestId('aimed-hold')).toHaveTextContent('Hold low, Unknown, Route, bottom center of the photo, 1 of 3 holds.')
    key('ArrowUp')
    key('ArrowRight')
    expect(pointedOut()).toEqual(['side'])
    key('Enter', { shiftKey: true })
    expect(state()).toMatchObject({ selectedId: 'side', tapped: [], canUndo: false })
  })

  it('deletes only the hold that is pointed out', () => {
    setup({ route: spread() })
    key('PageDown')
    key('PageDown')
    expect(pointedOut()).toEqual(['mid'])
    key('Delete')
    expect(state().holds.map((h) => h.id)).toEqual(['low', 'side'])
    expect(pointedOut()).toEqual(['side'])
  })

  it('leaves with Escape, and leaves other keys to the studio', () => {
    setup({ route: spread() })
    const before = state()
    key('PageDown')
    key('Escape')
    expect(pointedOut()).toEqual([])
    expect(state()).toEqual(before)
    // `fireEvent` returns false when a handler claimed the key.
    for (const name of ['Enter', 'Backspace', 'Escape', 'Delete']) expect(key(name)).toBe(true)
  })

  it('leaves the arrow keys to an open hold, and does nothing when read-only', () => {
    const { unmount } = setup({ route: spread(), selected: 'mid' })
    expect(key('ArrowUp')).toBe(true)
    expect(state().selectedId).toBe('mid')
    unmount()
    setup({ route: spread(), readOnly: true })
    expect(canvas()).not.toHaveAttribute('tabindex')
    expect(key('PageDown')).toBe(true)
    expect(pointedOut()).toEqual([])
  })
})

describe('two-finger zoom and pan', () => {
  it('pinches around the midpoint of the fingers', () => {
    setup()
    const mid = { x: 400, y: 100 }
    const before = screenToImage(viewTransform(SIZE, IMAGE, state().view), mid)
    touch('pointerDown', 1, 300, 100)
    touch('pointerDown', 2, 500, 100)
    touch('pointerMove', 1, 200, 100)
    touch('pointerMove', 2, 600, 100)

    const { view, canUndo } = state()
    expect(view.zoom).toBeCloseTo(2, 6)
    const after = screenToImage(viewTransform(SIZE, IMAGE, view), mid)
    expect(after.x).toBeCloseTo(before.x, 6)
    expect(after.y).toBeCloseTo(before.y, 6)
    expect(canUndo).toBe(false)
  })

  it('pans when both fingers move together', () => {
    setup()
    touch('pointerDown', 1, 300, 100)
    touch('pointerDown', 2, 500, 100)
    touch('pointerMove', 1, 350, 130)
    touch('pointerMove', 2, 550, 130)
    const { view } = state()
    expect(view.zoom).toBeCloseTo(1, 6)
    expect(view.center.x).toBeCloseTo(500 - 50 / SCALE, 6)
    expect(view.center.y).toBeCloseTo(500 - 30 / SCALE, 6)
  })

  it('ignores the finger left down after a pinch, then accepts a new pinch', () => {
    setup()
    touch('pointerDown', 1, 300, 100)
    touch('pointerDown', 2, 500, 100)
    touch('pointerUp', 2, 500, 100)
    const before = state()
    touch('pointerMove', 1, 100, 400)
    expect(state()).toEqual(before)

    touch('pointerDown', 3, 300, 400)
    touch('pointerMove', 3, 500, 400)
    expect(state().view.zoom).toBeCloseTo(2, 6)
  })

  it('still zooms with the mouse wheel', () => {
    setup()
    fireEvent.wheel(screen.getByTestId('editor-canvas'), { deltaY: -200, clientX: 400, clientY: 300 })
    expect(state().view.zoom).toBeGreaterThan(1.2)
  })
})

describe('cancelled edits', () => {
  it('a second finger puts a dragged hold back and leaves no undo step', () => {
    setup({ selected: 'a' })
    const before = state()
    touch('pointerDown', 1, 400, 300, holdTarget('a'))
    touch('pointerMove', 1, 460, 300)
    expect(state().holds[0].u).toBeGreaterThan(0.55)

    // The second finger lands on another hold, which must not be selected or moved either.
    touch('pointerDown', 2, 230, 130, holdTarget('b'))
    expect(state()).toEqual(before)

    touch('pointerMove', 1, 500, 340)
    touch('pointerUp', 2, 230, 130)
    touch('pointerMove', 1, 600, 400)
    touch('pointerUp', 1, 600, 400)
    expect(state()).toMatchObject({ holds: before.holds, tapped: [], added: [], canUndo: false })
  })

  it('a second finger restores the size of a hold being resized', () => {
    setup({ selected: 'a' })
    const before = state()
    touch('pointerDown', 1, 412, 300, screen.getByTestId('resize-handle'))
    touch('pointerMove', 1, 450, 300)
    expect(state().holds[0].radius).toBeGreaterThan(before.holds[0].radius)
    touch('pointerDown', 2, 200, 100)
    expect(state()).toEqual(before)
  })

  it('pointer cancel takes back a drag, and the next touch works normally', () => {
    setup({ selected: 'a' })
    const before = state()
    touch('pointerDown', 1, 400, 300, holdTarget('a'))
    touch('pointerMove', 1, 460, 300)
    touch('pointerCancel', 1, 460, 300)
    expect(state()).toEqual(before)

    touch('pointerDown', 2, 400, 300, holdTarget('a'))
    touch('pointerMove', 2, 460, 300)
    touch('pointerUp', 2, 460, 300)
    expect(state().holds[0].u).toBeCloseTo(0.5 + 60 / SCALE / IMAGE.width, 6)
    expect(state().canUndo).toBe(true)
  })
})

describe('outline by touch', () => {
  it('adds points on tap, not during a pinch, and can undo and finish on screen', () => {
    setup({ tool: 'outline' })
    touch('pointerDown', 1, 300, 200)
    touch('pointerDown', 2, 500, 200)
    touch('pointerUp', 1, 300, 200)
    touch('pointerUp', 2, 500, 200)
    expect(screen.queryByTestId('outline-draft')).not.toBeInTheDocument()

    const finish = screen.getByRole('button', { name: 'Finish' })
    tap(300, 200)
    tap(360, 200)
    expect(finish).toBeDisabled()
    tap(360, 260)
    tap(500, 400)
    fireEvent.click(screen.getByRole('button', { name: 'Undo point' }))
    expect(finish).toBeEnabled()
    fireEvent.click(finish)

    const { holds, selectedId, added } = state()
    expect(holds).toHaveLength(3)
    expect(holds[2].outline).toHaveLength(3)
    expect(selectedId).toBe(holds[2].id)
    expect(added).toEqual([])
  })
})

describe('touch targets', () => {
  it('gives holds and the resize handle 44 px areas that do not cover each other', () => {
    stubMediaQueries(['coarse'])
    setup({ selected: 'a' })
    expect(Number(holdTarget('b').getAttribute('r'))).toBeGreaterThanOrEqual(22)
    const area = screen.getByTestId('resize-touch-area')
    expect(Number(area.getAttribute('r'))).toBeGreaterThanOrEqual(22)
    const handleX = Number(area.getAttribute('cx'))
    expect(handleX - 400).toBeGreaterThanOrEqual(44)

    // Grabbing the offset handle must not make the hold jump in size.
    const { radius } = state().holds[0]
    touch('pointerDown', 1, handleX, 300, area)
    touch('pointerMove', 1, handleX + 20, 300)
    touch('pointerUp', 1, handleX + 20, 300)
    expect(state().holds[0].radius).toBeCloseTo(radius + 20 / SCALE / IMAGE.width, 6)
  })

  it('picks the hold under the finger when enlarged areas overlap', () => {
    stubMediaQueries(['coarse'])
    // b is about 28 px to the right of a, and is drawn on top of it.
    setup({ route: twoHolds({ u: 0.55, v: 0.5 }) })
    tap(402, 300, holdTarget('b'))
    expect(state().tapped).toEqual(['a'])
  })

  it('pans instead of editing when read-only', () => {
    setup({ readOnly: true })
    const before = state()
    touch('pointerDown', 1, 400, 300, holdTarget('a'))
    touch('pointerMove', 1, 460, 300)
    touch('pointerUp', 1, 460, 300)
    expect(state().holds).toEqual(before.holds)
    expect(state().view.center.x).toBeLessThan(before.view.center.x)
  })
})

describe('climber figure', () => {
  /** 400 image px tall, with the head at the canvas center and the feet below it. */
  const sized = (): Route => ({
    ...setWall(twoHolds(), { metersPerPixel: HEIGHT_M / 400, scaleSource: 'climber' }),
    studio: { step: 'size', sizeSet: true, figure: { u: 0.5, v: 0.9 }, postId: null },
  })
  const waist = 300 + 200 * SCALE
  const body = () => screen.getByTestId('figure-touch-area')
  const show = () => setup({ route: sized(), readOnly: true, withFigure: true })

  it('moves with a drag, which leaves the view, the size and the holds alone', () => {
    show()
    const before = state()
    touch('pointerDown', 1, 400, waist, body())
    touch('pointerMove', 1, 420, waist - 10)
    touch('pointerMove', 1, 430, waist - 20)
    touch('pointerUp', 1, 430, waist - 20)
    const { figure, view, holds } = state()
    expect(figure.u).toBeCloseTo(0.5 + 30 / SCALE / IMAGE.width, 6)
    expect(figure.v).toBeCloseTo(0.9 - 20 / SCALE / IMAGE.height, 6)
    expect(figure.heightPx).toBeCloseTo(400, 6)
    expect(view).toEqual(before.view)
    expect(holds).toEqual(before.holds)
  })

  it('grows with its handle while the feet stay in place', () => {
    show()
    const handle = screen.getByTestId('figure-handle')
    expect(Number(handle.getAttribute('r'))).toBeGreaterThanOrEqual(22)
    touch('pointerDown', 1, 400, 270, handle)
    touch('pointerMove', 1, 400, 220)
    touch('pointerUp', 1, 400, 220)
    const { figure } = state()
    expect(figure.heightPx).toBeCloseTo(400 + 50 / SCALE, 6)
    expect(figure).toMatchObject({ u: 0.5, v: 0.9 })
  })

  it('is resized by a pinch on it, and a pinch elsewhere zooms the photo', () => {
    show()
    const before = state()
    touch('pointerDown', 1, 380, waist, body())
    touch('pointerDown', 2, 420, waist, body())
    touch('pointerMove', 1, 360, waist)
    touch('pointerMove', 2, 440, waist)
    touch('pointerUp', 1, 360, waist)
    touch('pointerUp', 2, 440, waist)
    expect(state().figure.heightPx).toBeCloseTo(800, 6)
    expect(state().view).toEqual(before.view)

    const { figure } = state()
    touch('pointerDown', 1, 150, 100)
    touch('pointerDown', 2, 250, 100)
    touch('pointerMove', 2, 350, 100)
    expect(state().view.zoom).toBeCloseTo(2, 6)
    expect(state().figure).toEqual(figure)
  })

  it('goes back to its place when a second finger turns a drag into a pinch', () => {
    show()
    const before = state()
    touch('pointerDown', 1, 400, waist, body())
    touch('pointerMove', 1, 460, waist)
    expect(state().figure.u).toBeGreaterThan(0.55)
    touch('pointerDown', 2, 500, waist)
    expect(state()).toEqual(before)
  })
})

describe('read-only canvas', () => {
  describe.each([
    ['desktop', false],
    ['compact', true],
  ])('%s layout', (_name, compact) => {
    it('shows no editing tools, but still zooms and fits', () => {
      stubMediaQueries(['coarse'])
      setup({ readOnly: true, compact, tool: 'outline', route: { ...twoHolds(), wall: { ...twoHolds().wall, floorV: 0.9 } } })
      fireEvent.pointerMove(canvas(), { pointerId: 9, pointerType: 'mouse', clientX: 400, clientY: 300 })
      expect(screen.queryByRole('group', { name: 'Outline actions' })).not.toBeInTheDocument()
      expect(screen.queryByTestId('hold-legend')).not.toBeInTheDocument()
      expect(screen.queryByTestId('coordinates')).not.toBeInTheDocument()
      expect(screen.getAllByRole('button').map((b) => b.getAttribute('aria-label') ?? b.textContent)).toEqual(['Zoom out', 'Zoom in', 'Fit'])

      const { view } = state()
      fireEvent.click(screen.getByRole('button', { name: 'Zoom in' }))
      expect(state().view.zoom).toBeCloseTo(1.25, 6)
      fireEvent.click(screen.getByRole('button', { name: 'Fit' }))
      expect(state().view).toEqual(view)
      touch('pointerDown', 1, 300, 100)
      touch('pointerDown', 2, 500, 100)
      touch('pointerMove', 2, 700, 100)
      expect(state().view.zoom).toBeCloseTo(2, 6)
    })

    it('ignores every way of changing holds', () => {
      setup({ readOnly: true, compact })
      const { holds } = state()
      fireEvent.pointerDown(canvas(), { pointerId: 1, button: 0, clientX: 300, clientY: 200 })
      fireEvent.pointerUp(canvas(), { pointerId: 1, button: 0, clientX: 300, clientY: 200 })
      tap(400, 300, holdTarget('a'))
      expect(screen.queryByTestId('resize-handle')).not.toBeInTheDocument()
      expect(state()).toMatchObject({ holds, selectedId: null, tapped: [], added: [], canUndo: false })
    })
  })

  it('shows the legend and coordinates while editing on a desktop, and not on a phone', () => {
    const { unmount } = setup()
    const hover = () => fireEvent.pointerMove(canvas(), { pointerId: 9, pointerType: 'mouse', clientX: 400, clientY: 300 })
    hover()
    expect(screen.getByTestId('hold-legend')).toBeInTheDocument()
    expect(screen.getByTestId('coordinates')).toBeInTheDocument()
    unmount()

    setup({ compact: true })
    hover()
    expect(screen.queryByTestId('hold-legend')).not.toBeInTheDocument()
    expect(screen.queryByTestId('coordinates')).not.toBeInTheDocument()
  })
})

describe('hold markers', () => {
  const marked = (): Route => {
    const base = twoHolds()
    return {
      ...base,
      holds: [...base.holds, createHold({ id: 'c', label: '3', u: 0.8, v: 0.8, inRoute: false })],
      startHoldIds: ['a'],
      finishHoldIds: ['b'],
    }
  }

  it('marks start, finish and off-route holds', () => {
    setup({ route: marked() })
    expect(screen.getByTestId('hold-a')).toHaveAttribute('data-role', 'start')
    expect(screen.getByTestId('hold-a')).toHaveTextContent('S 1')
    expect(screen.getByTestId('hold-b')).toHaveTextContent('F 2')
    expect(screen.getByTestId('hold-c')).toHaveAttribute('data-role', 'off-route')
    expect(screen.queryByTestId('selected-ring')).not.toBeInTheDocument()
  })

  it('marks the selected hold', () => {
    setup({ route: marked(), selected: 'a' })
    expect(screen.getByTestId('hold-a')).toContainElement(screen.getByTestId('selected-ring'))
  })

  it('can leave out the holds that are not in the route', () => {
    setup({ route: marked(), showOffRoute: false })
    expect(screen.getByTestId('hold-a')).toBeInTheDocument()
    expect(screen.queryByTestId('hold-c')).not.toBeInTheDocument()
  })
})

describe('without a photo', () => {
  it('shows an empty state that the social stylesheet does not hide', () => {
    setup({ route: { ...twoHolds(), image: { ...IMAGE, dataUrl: null } } })
    const empty = screen.getByTestId('photo-empty')
    expect(empty).toHaveTextContent('Photo not embedded')
    // social.css hides direct children of the canvas that have all three classes.
    expect(screen.getByTestId('editor-canvas').querySelector(':scope > div.pointer-events-none.absolute.flex')).toBeNull()
  })

  it.each<[string, boolean, string]>([
    ['the Holds step', false, 'Tap Choose photo to add one'],
    ['the other steps', true, 'Open Holds, then tap Choose photo'],
  ])('names a control that exists in %s', (_name, readOnly, hint) => {
    setup({ readOnly, route: { ...twoHolds(), image: { ...IMAGE, dataUrl: null } } })
    expect(screen.getByTestId('photo-empty')).toHaveTextContent(hint)
  })
})
