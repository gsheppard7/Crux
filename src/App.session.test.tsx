import { describe, expect, it } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import App from './App'
import { createEmptyRoute, createHold, setWall } from './model/route'
import type { Route } from './model/schema'

/** One reach from a start jug to a finish jug, so planning is quick. */
function shortRoute(): Route {
  const r = createEmptyRoute({ image: { name: 't', width: 1000, height: 1500, dataUrl: null }, id: 'short' })
  const at = (id: string, x: number, y: number, foot = false) =>
    createHold({
      id,
      label: id,
      u: x / 3,
      v: 1 - y / 4.5,
      radius: foot ? 0.02 : 0.04,
      type: foot ? 'edge' : 'jug',
      facingDeg: 0,
      allowHand: !foot,
    })
  return {
    ...setWall(r, { metersPerPixel: 0.003, scaleSource: 'wall-width' }),
    holds: [at('s', 1.5, 1.7), at('fin', 1.5, 2.3), at('f1', 1.4, 0.5, true), at('f2', 1.6, 0.5, true), at('f3', 1.5, 0.95, true)],
    startHoldIds: ['s'],
    finishHoldIds: ['fin'],
  }
}

describe('saved beta and undo', () => {
  it('keeps the plan out of undo history and flags it when the route changes', async () => {
    render(<App initialRoute={shortRoute} />)
    const angle = () => screen.getByLabelText<HTMLInputElement>('Wall angle degrees')
    fireEvent.change(angle(), { target: { value: '5' } })
    fireEvent.click(screen.getByRole('button', { name: /Find beta/ }))
    expect(await screen.findByText(/Verdict/, undefined, { timeout: 5000 })).toBeInTheDocument()
    expect(screen.queryByText(/re-run/)).not.toBeInTheDocument()
    expect(await screen.findByTestId('avatar-overlay')).toBeInTheDocument()

    // Undo reverses the angle edit, not the planning, and the plan stays visible.
    fireEvent.click(screen.getByRole('button', { name: /Undo/ }))
    expect(angle().value).toBe('0')
    expect(screen.getByText(/Verdict/)).toBeInTheDocument()
    expect(screen.getByText(/re-run/)).toBeInTheDocument()
    await waitFor(() => expect(screen.queryByTestId('avatar-overlay')).not.toBeInTheDocument())
    expect(screen.getByRole('button', { name: /Undo/ })).toBeDisabled()

    fireEvent.click(screen.getByRole('button', { name: /Redo/ }))
    expect(angle().value).toBe('5')
    expect(screen.queryByText(/re-run/)).not.toBeInTheDocument()
    expect(await screen.findByTestId('avatar-overlay')).toBeInTheDocument()
  })
})
