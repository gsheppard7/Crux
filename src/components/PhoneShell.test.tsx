import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { PhoneHeader, StepBar } from './PhoneShell'

describe('StepBar', () => {
  const props = { onEdit: vi.fn(), onDone: vi.fn(), panelOpen: true, onTogglePanel: vi.fn() }

  it('has one button that opens the editor and then closes it', () => {
    const { rerender } = render(<StepBar {...props} editing={false} />)
    const button = screen.getByRole('button', { name: 'Edit' })
    fireEvent.click(button)
    expect(props.onEdit).toHaveBeenCalledTimes(1)

    rerender(<StepBar {...props} editing />)
    // The same element, so keyboard focus is not lost.
    expect(screen.getByRole('button', { name: 'Done' })).toBe(button)
    fireEvent.click(button)
    expect(props.onDone).toHaveBeenCalledTimes(1)
    expect(props.onEdit).toHaveBeenCalledTimes(1)
  })

  it('hides and shows the panel', () => {
    const { rerender } = render(<StepBar {...props} editing={false} />)
    fireEvent.click(screen.getByRole('button', { name: 'Hide panel', expanded: true }))
    expect(props.onTogglePanel).toHaveBeenCalledTimes(1)
    rerender(<StepBar {...props} editing={false} panelOpen={false} />)
    expect(screen.getByRole('button', { name: 'Show panel', expanded: false })).toBeInTheDocument()
  })
})

describe('PhoneHeader', () => {
  it('puts its menu in a scroll container and closes it after a choice', () => {
    const onClick = vi.fn()
    render(
      <PhoneHeader
        name="Ladder"
        grade="V3"
        canUndo={false}
        canRedo={false}
        onUndo={() => {}}
        onRedo={() => {}}
        onSave={() => {}}
        menu={[{ title: 'Help', onClick }]}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: 'More actions' }))
    const menu = screen.getByRole('group', { name: 'More actions' })
    expect(menu).toHaveClass('scroll-touch', 'safe-menu')
    fireEvent.click(within(menu).getByRole('button', { name: 'Help' }))
    expect(onClick).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('group', { name: 'More actions' })).not.toBeInTheDocument()
  })
})
