import { useState } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import type { HoldReview } from '../integration/holdTools'
import { createEmptyRoute, createHold } from '../model/route'
import type { Hold, Route } from '../model/schema'
import { useRouteEditor } from '../state/useRouteEditor'
import { HoldsStep } from './HoldsStep'

vi.mock('../integration/runDetector', () => ({ loadImageData: vi.fn(), runDetector: vi.fn() }))

const found = (id: string, u: number, v: number, confidence: number, more: Partial<Hold> = {}) =>
  createHold({ id, label: id, u, v, radius: 0.03, confidence, source: 'model', type: 'edge', ...more })

/** Checked in this order: a, b, c. The start is a, and b is close enough to a to be its other half. */
const climb = (): Route => ({
  ...createEmptyRoute({ id: 'check', image: { name: 'wall.jpg', width: 1000, height: 1000, dataUrl: 'data:image/png;base64,AAAA' } }),
  footRule: 'route-only',
  holds: [
    found('c', 0.8, 0.2, 0.4),
    found('b', 0.25, 0.8, 0.35),
    found('a', 0.2, 0.8, 0.3),
    found('sure', 0.5, 0.5, 0.9),
    found('off', 0.5, 0.2, 0.1, { inRoute: false }),
    createHold({ id: 'mine', label: 'mine', u: 0.8, v: 0.8, confidence: 0.2 }),
  ],
  startHoldIds: ['b'],
})

let route: Route

function Harness() {
  const editor = useRouteEditor(climb)
  const [review, setReview] = useState<HoldReview | null>(null)
  return (
    <>
      <HoldsStep
        route={editor.route}
        revision={editor.revision}
        onApply={() => {}}
        onChooseColor={() => {}}
        pickMode={false}
        onRequestPick={() => {}}
        sampledColor={null}
        onClearSample={() => {}}
        selected={undefined}
        onSelect={() => {}}
        apply={editor.apply}
        tool="tap"
        onToolChange={() => {}}
        onChoosePhoto={() => {}}
        onOpenClimbs={() => {}}
        sheetHidden={false}
        review={review}
        onReview={setReview}
      />
      <button type="button" disabled={!editor.canUndo} onClick={() => editor.undo()}>
        Undo
      </button>
      <output data-testid="route">{JSON.stringify(editor.route)}</output>
    </>
  )
}

const click = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }))
const read = () => (route = JSON.parse(screen.getByTestId('route').textContent!) as Route)
const hold = (id: string) => read().holds.find((h) => h.id === id)
const shown = () => screen.getByRole('dialog', { name: 'Check holds' }).textContent
const start = () => {
  render(<Harness />)
  click('Check 3 uncertain holds')
}

describe('checking uncertain holds', () => {
  it('steps through them with one tap each, least certain first, and changes nothing', () => {
    start()
    const before = read()
    expect(shown()).toMatch(/Hold a, 1 of 3/)
    click('Next')
    expect(shown()).toMatch(/Hold b, 2 of 3/)
    click('Next')
    expect(shown()).toMatch(/Hold c, 3 of 3/)
    click('Next')
    expect(shown()).toMatch(/Hold a, 1 of 3/)
    expect(read()).toEqual(before)
    expect(screen.getByRole('button', { name: 'Undo' })).toBeDisabled()
    click('Close Check holds')
    expect(screen.getByRole('button', { name: 'Check 3 uncertain holds' })).toBeVisible()
  })

  it('sets the type and goes on, and undo goes back to the hold', () => {
    start()
    const before = read()
    fireEvent.change(screen.getByLabelText('Type'), { target: { value: 'foot-chip' } })
    expect(hold('a')).toMatchObject({ type: 'foot-chip', allowHand: false, allowFoot: true, confidence: 1, source: 'manual', detected: true })
    expect(shown()).toMatch(/Hold b, 1 of 2/)
    click('Undo')
    expect(read().holds).toEqual(before.holds)
    expect(shown()).toMatch(/Hold a, 1 of 3/)
    expect(screen.getByRole('button', { name: 'Undo' })).toBeDisabled()
  })

  it('accepts a guess that is right', () => {
    start()
    click('Looks right')
    expect(hold('a')).toMatchObject({ type: 'edge', confidence: 1, source: 'manual' })
    expect(shown()).toMatch(/Hold b, 1 of 2/)
  })

  it('deletes the hold on show, and undo brings it back', () => {
    start()
    const before = read()
    click('Next')
    click('Delete')
    expect(hold('b')).toBeUndefined()
    expect(read().holds).toHaveLength(before.holds.length - 1)
    expect(route.startHoldIds).toEqual([])
    expect(shown()).toMatch(/Hold c, 2 of 2/)
    click('Undo')
    expect(read().holds).toEqual(before.holds)
    expect(route.startHoldIds).toEqual(['b'])
    expect(shown()).toMatch(/Hold b, 2 of 3/)
  })

  it('merges two halves only after asking, as one undo step', () => {
    start()
    const before = read()
    click('Merge…')
    expect(shown()).toMatch(/Merge Hold a with Hold b\?/)
    expect(read()).toEqual(before)
    click('Back')
    expect(shown()).toMatch(/Hold a, 1 of 3/)

    click('Merge…')
    click('Merge both')
    expect(hold('b')).toBeUndefined()
    expect(hold('a')!.u).toBeCloseTo(0.225, 6)
    expect(hold('a')!.radius).toBeCloseTo(0.055, 6)
    expect(route.startHoldIds).toEqual(['a'])
    expect(shown()).toMatch(/Hold c, 1 of 1/)
    // Nothing is close to c.
    expect(screen.getByRole('button', { name: 'Merge…' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Next' })).toBeDisabled()

    click('Undo')
    expect(read().holds).toEqual(before.holds)
    expect(route.startHoldIds).toEqual(['b'])
    expect(screen.getByRole('button', { name: 'Undo' })).toBeDisabled()
  })

  it('says when none are left', () => {
    start()
    for (let i = 0; i < 3; i++) click('Looks right')
    expect(shown()).toMatch(/No uncertain holds left/)
    click('Done')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^Check/ })).not.toBeInTheDocument()
  })
})
