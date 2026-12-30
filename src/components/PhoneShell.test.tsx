import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { PhoneHeader } from './PhoneShell'

describe('PhoneHeader', () => {
  it('keeps the route chip, undo, redo and More in one bar', () => {
    const props = { onUndo: vi.fn(), onRedo: vi.fn(), onMore: vi.fn() }
    const { rerender } = render(
      <PhoneHeader {...props} canUndo canRedo={false} moreOpen={false}>
        <button type="button">Ladder</button>
      </PhoneHeader>,
    )
    expect(screen.getAllByRole('button')).toHaveLength(4)
    expect(screen.getByRole('button', { name: 'Ladder' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }))
    expect(props.onUndo).toHaveBeenCalledTimes(1)
    expect(screen.getByRole('button', { name: 'Redo' })).toBeDisabled()
    fireEvent.click(screen.getByRole('button', { name: 'More actions', expanded: false }))
    expect(props.onMore).toHaveBeenCalledTimes(1)

    rerender(
      <PhoneHeader {...props} canUndo canRedo moreOpen>
        <button type="button">Ladder</button>
      </PhoneHeader>,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Redo' }))
    expect(props.onRedo).toHaveBeenCalledTimes(1)
    expect(screen.getByRole('button', { name: 'More actions', expanded: true })).toBeInTheDocument()
  })
})
