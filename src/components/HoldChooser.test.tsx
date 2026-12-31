import { useState } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { createEmptyRoute, createHold } from '../model/route'
import { HoldChooser } from './HoldChooser'

const route = {
  ...createEmptyRoute({ image: { name: 't', width: 1000, height: 1000, dataUrl: null } }),
  holds: [
    createHold({ id: 'chip', label: '7', u: 0.5, v: 0.5, radius: 0.01, type: 'foot-chip' }),
    createHold({ id: 'volume', label: '2', u: 0.5, v: 0.5, radius: 0.1, type: 'volume' }),
  ],
}
const onChoose = vi.fn()
const onDismiss = vi.fn()
/** Stands for the studio's shortcuts, which listen on the window. */
const shortcut = vi.fn()

function Harness() {
  const [focusedId, setFocusedId] = useState('chip')
  return (
    <HoldChooser
      route={route}
      holds={route.holds}
      focusedId={focusedId}
      at={{ x: 100, y: 100 }}
      bounds={{ width: 390, height: 517 }}
      title="Which hold?"
      onFocus={setFocusedId}
      onChoose={onChoose}
      onDismiss={onDismiss}
    />
  )
}

const row = (label: string) => screen.getByRole('menuitem', { name: new RegExp(`^Hold ${label},`) })
const focused = () => document.querySelector<HTMLElement>('[data-focused]')?.dataset.choice

beforeEach(() => {
  for (const fn of [onChoose, onDismiss, shortcut]) fn.mockReset()
})

describe('HoldChooser', () => {
  it('names each hold with its type and size', () => {
    render(<Harness />)
    // The default scale is 4.5 mm per pixel.
    expect(row('7')).toHaveAccessibleName('Hold 7, Foot chip, about 9 cm across, 1 of 2')
    expect(row('2')).toHaveAccessibleName('Hold 2, Volume, about 90 cm across, 2 of 2')
    expect(row('7')).toHaveFocus()
  })

  it('points at a hold while the finger is on its row, and chooses it on release', () => {
    render(<Harness />)
    fireEvent.pointerDown(row('2'), { pointerType: 'touch' })
    expect(focused()).toBe('volume')
    expect(onChoose).not.toHaveBeenCalled()
    fireEvent.click(row('2'))
    expect(onChoose).toHaveBeenCalledExactlyOnceWith('volume')
  })

  it('moves with the arrow keys and is dismissed with Escape, wherever the focus is', () => {
    render(<Harness />)
    fireEvent.keyDown(row('7'), { key: 'ArrowDown' })
    expect(focused()).toBe('volume')
    expect(row('2')).toHaveFocus()
    fireEvent.keyDown(window, { key: 'ArrowDown' })
    expect(focused()).toBe('chip')
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(onDismiss).toHaveBeenCalledTimes(1)
    expect(onChoose).not.toHaveBeenCalled()
  })

  it('keeps keys that change the open hold from the studio, but not undo', () => {
    window.addEventListener('keydown', shortcut)
    render(<Harness />)
    for (const key of ['Delete', 'Backspace', 's', 'f', 'r', '[', ']', 'ArrowUp', 'Escape']) fireEvent.keyDown(document.body, { key })
    expect(shortcut).not.toHaveBeenCalled()
    fireEvent.keyDown(document.body, { key: 'z', ctrlKey: true })
    expect(shortcut).toHaveBeenCalledTimes(1)
    window.removeEventListener('keydown', shortcut)
  })

  it('closes when something else is pressed or focused, but leaves presses on the canvas to it', () => {
    render(
      <>
        <button type="button">Delete</button>
        <svg className="hold-canvas" data-testid="canvas" />
        <Harness />
      </>,
    )
    fireEvent.pointerDown(row('2'))
    fireEvent.pointerDown(screen.getByTestId('canvas'))
    expect(onDismiss).not.toHaveBeenCalled()
    const elsewhere = screen.getByRole('button', { name: 'Delete' })
    fireEvent.pointerDown(elsewhere)
    expect(onDismiss).toHaveBeenCalledTimes(1)
    fireEvent.focusIn(elsewhere)
    expect(onDismiss).toHaveBeenCalledTimes(2)
  })

  it('can be closed with a button', () => {
    render(<Harness />)
    fireEvent.click(screen.getByRole('menuitem', { name: 'Cancel, change nothing' }))
    expect(onDismiss).toHaveBeenCalledTimes(1)
  })
})
