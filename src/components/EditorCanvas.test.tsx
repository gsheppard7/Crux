import { useState } from 'react'
import { afterEach, describe, expect, it } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { fitView, screenToImage, viewTransform, type ViewState } from '../model/coords'
import { createEmptyRoute, createHold } from '../model/route'
import type { Hold, Route } from '../model/schema'
import { useRouteEditor } from '../state/useRouteEditor'
import { stubMediaQueries } from '../test/media'
import { EditorCanvas, type Tool } from './EditorCanvas'

// jsdom has no layout, so the canvas uses its 800×600 fallback size.
const SIZE = { width: 800, height: 600 }
const IMAGE = { name: 't', width: 1000, height: 1000, dataUrl: 'data:image/png;base64,AAAA' }
const SCALE = viewTransform(SIZE, IMAGE, fitView(IMAGE)).scale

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
}

function Harness({ route, initialTool, readOnly, compact }: { route: Route; initialTool: Tool; readOnly: boolean; compact: boolean }) {
  const editor = useRouteEditor(() => route)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [tool, setTool] = useState<Tool>(initialTool)
  const [view, setView] = useState(() => fitView(route.image))
  const snapshot: Snapshot = { holds: editor.route.holds, selectedId, view, canUndo: editor.canUndo }
  return (
    <>
      <EditorCanvas
        route={editor.route}
        selectedId={selectedId}
        onSelect={setSelectedId}
        tool={tool}
        onToolChange={setTool}
        view={view}
        onViewChange={setView}
        apply={editor.apply}
        cancelEdit={editor.cancelEdit}
        readOnly={readOnly}
        compact={compact}
      />
      <output data-testid="snapshot">{JSON.stringify(snapshot)}</output>
    </>
  )
}

const setup = ({ route = twoHolds(), tool = 'select' as Tool, readOnly = false, compact = false } = {}) =>
  render(<Harness route={route} initialTool={tool} readOnly={readOnly} compact={compact} />)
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

afterEach(() => stubMediaQueries(null))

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
    setup()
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
    expect(state().holds).toEqual(before.holds)
    expect(state().canUndo).toBe(false)
  })

  it('a second finger removes a hold being added', () => {
    setup({ tool: 'add' })
    const before = state()
    touch('pointerDown', 1, 300, 200)
    touch('pointerMove', 1, 330, 200)
    expect(state().holds).toHaveLength(3)
    touch('pointerDown', 2, 500, 200)
    expect(state()).toEqual(before)
  })

  it('a second finger restores the size of a hold being resized', () => {
    setup()
    tap(400, 300, holdTarget('a'))
    const before = state()
    touch('pointerDown', 1, 412, 300, screen.getByTestId('resize-handle'))
    touch('pointerMove', 1, 450, 300)
    expect(state().holds[0].radius).toBeGreaterThan(before.holds[0].radius)
    touch('pointerDown', 2, 200, 100)
    expect(state()).toEqual(before)
  })

  it('pointer cancel takes back a drag, and the next touch works normally', () => {
    setup()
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

    const { holds, selectedId } = state()
    expect(holds).toHaveLength(3)
    expect(holds[2].outline).toHaveLength(3)
    expect(selectedId).toBe(holds[2].id)
  })
})

describe('touch targets', () => {
  it('gives holds and the resize handle 44 px areas that do not cover each other', () => {
    stubMediaQueries(['coarse'])
    setup()
    expect(Number(holdTarget('a').getAttribute('r'))).toBeGreaterThanOrEqual(22)
    tap(400, 300, holdTarget('a'))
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
    expect(state().selectedId).toBe('a')
  })

  it('deletes the selected hold with an on-screen button', () => {
    stubMediaQueries(['coarse'])
    setup()
    tap(400, 300, holdTarget('a'))
    fireEvent.click(screen.getByRole('button', { name: 'Delete hold 1' }))
    expect(state().holds.map((h) => h.id)).toEqual(['b'])
    expect(state().selectedId).toBeNull()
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

describe('read-only canvas', () => {
  describe.each([
    ['desktop', false],
    ['compact', true],
  ])('%s layout', (_name, compact) => {
    it('shows no editing tools, but still zooms and fits', () => {
      stubMediaQueries(['coarse'])
      setup({ readOnly: true, compact, tool: 'outline', route: { ...twoHolds(), wall: { ...twoHolds().wall, floorV: 0.9 } } })
      fireEvent.pointerMove(canvas(), { pointerId: 9, pointerType: 'mouse', clientX: 400, clientY: 300 })
      expect(screen.queryByRole('toolbar')).not.toBeInTheDocument()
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
      setup({ readOnly: true, compact, tool: 'add' })
      const { holds } = state()
      fireEvent.pointerDown(canvas(), { pointerId: 1, button: 0, clientX: 300, clientY: 200 })
      fireEvent.pointerUp(canvas(), { pointerId: 1, button: 0, clientX: 300, clientY: 200 })
      fireEvent.doubleClick(canvas(), { clientX: 300, clientY: 200 })
      tap(400, 300, holdTarget('a'))
      expect(screen.queryByTestId('resize-handle')).not.toBeInTheDocument()
      expect(state()).toMatchObject({ holds, selectedId: null, canUndo: false })
    })
  })

  it('shows the tools, legend and coordinates while editing on a desktop', () => {
    setup()
    fireEvent.pointerMove(canvas(), { pointerId: 9, pointerType: 'mouse', clientX: 400, clientY: 300 })
    expect(screen.getByRole('toolbar', { name: 'Photo tools' })).toBeInTheDocument()
    expect(screen.getByTestId('hold-legend')).toBeInTheDocument()
    expect(screen.getByTestId('coordinates')).toBeInTheDocument()
  })
})

describe('hold markers', () => {
  it('marks start, finish, off-route and selected holds', () => {
    const base = twoHolds()
    const route: Route = {
      ...base,
      holds: [...base.holds, createHold({ id: 'c', label: '3', u: 0.8, v: 0.8, inRoute: false })],
      startHoldIds: ['a'],
      finishHoldIds: ['b'],
    }
    setup({ route })
    expect(screen.getByTestId('hold-a')).toHaveAttribute('data-role', 'start')
    expect(screen.getByTestId('hold-a')).toHaveTextContent('S 1')
    expect(screen.getByTestId('hold-b')).toHaveTextContent('F 2')
    expect(screen.getByTestId('hold-c')).toHaveAttribute('data-role', 'off-route')
    expect(screen.queryByTestId('selected-ring')).not.toBeInTheDocument()
    tap(400, 300, holdTarget('a'))
    expect(screen.getByTestId('hold-a')).toContainElement(screen.getByTestId('selected-ring'))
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

  it.each<[string, { readOnly?: boolean; compact?: boolean }, string]>([
    ['the clean view', { readOnly: true, compact: true }, 'Tap Choose photo'],
    ['the phone editor', { compact: true }, 'Tap Done, then Choose photo'],
    ['the desktop editor', {}, 'Attach one from the toolbar'],
  ])('names a control that exists in %s', (_name, layout, hint) => {
    setup({ ...layout, route: { ...twoHolds(), image: { ...IMAGE, dataUrl: null } } })
    expect(screen.getByTestId('photo-empty')).toHaveTextContent(hint)
  })
})
