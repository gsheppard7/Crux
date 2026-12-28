import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { act, render, screen } from '@testing-library/react'
import { Modal } from './Modal'

describe('Modal', () => {
  afterEach(() => void Reflect.deleteProperty(window, 'visualViewport'))

  const open = () =>
    render(
      <Modal title="Sheet" onClose={() => {}} footer={<button type="button">Save</button>}>
        <p>Long content</p>
      </Modal>,
    )

  it('scrolls the body and keeps the title, close button and footer outside it', () => {
    open()
    const body = screen.getByTestId('modal-body')
    expect(body).toHaveClass('scroll-touch', 'sheet-body')
    expect(body).toContainElement(screen.getByText('Long content'))
    for (const name of ['Close', 'Save']) expect(body).not.toContainElement(screen.getByRole('button', { name }))
    expect(body).not.toContainElement(screen.getByRole('heading', { name: 'Sheet' }))
    expect(body.parentElement).toBe(screen.getByRole('dialog', { name: 'Sheet' }))
  })

  it('shrinks to the space above the keyboard, but ignores pinch zoom', () => {
    const viewport = Object.assign(new EventTarget(), { height: 800, offsetTop: 0, scale: 1 })
    Object.defineProperty(window, 'visualViewport', { configurable: true, value: viewport })
    open()
    const height = () => screen.getByTestId('modal-overlay').style.getPropertyValue('--viewport-height')
    const resize = (change: Partial<typeof viewport>) =>
      act(() => {
        Object.assign(viewport, change)
        viewport.dispatchEvent(new Event('resize'))
      })
    expect(height()).toBe('800px')
    resize({ height: 420, offsetTop: 30 })
    expect(height()).toBe('420px')
    expect(screen.getByTestId('modal-overlay').style.getPropertyValue('--viewport-top')).toBe('30px')
    resize({ height: 200, scale: 2 })
    expect(height()).toBe('420px')
  })
})

/** jsdom has no layout, so these only check that the scrolling rules are in the source. */
describe('scrolling rules', () => {
  let index = ''
  let studio = ''
  beforeAll(async () => {
    // Vitest empties imported CSS, so read the files. The app has no Node types.
    const fs = await vi.importActual<{ readFileSync: (path: string, encoding: 'utf8') => string }>('node:fs')
    index = fs.readFileSync('src/index.css', 'utf8')
    studio = fs.readFileSync('src/components/studio.css', 'utf8')
  })
  /** The declarations of the first rule with exactly this selector. */
  const rule = (css: string, selector: string) => {
    const start = css.indexOf(`\n${selector} {`)
    expect(start, `${selector} is missing`).toBeGreaterThanOrEqual(0)
    return css.slice(start, css.indexOf('}', start))
  }

  it('gives panels and sheets momentum scrolling that stays inside them', () => {
    for (const block of [rule(index, '.scroll-touch'), rule(studio, '.inspector')]) {
      expect(block).toContain('min-height: 0')
      expect(block).toContain('overflow-y: auto')
      expect(block).toContain('-webkit-overflow-scrolling: touch')
      expect(block).toMatch(/overscroll-behavior(-y)?: contain/)
    }
  })

  it('sizes sheets and menus with dvh and safe-area insets', () => {
    expect(rule(index, '.sheet-overlay')).toContain('height: var(--viewport-height, 100dvh)')
    expect(rule(index, '.sheet-overlay')).toContain('env(safe-area-inset-top, 0px)')
    expect(rule(index, '.sheet')).toContain('env(safe-area-inset-bottom, 0px)')
    expect(rule(index, '.safe-menu')).toContain('100dvh')
  })

  it('lets the studio panels shrink so that only the inspector scrolls', () => {
    for (const selector of ['.studio', '.studio-body', '.studio-panel']) expect(rule(studio, selector)).toContain('min-height: 0')
    expect(rule(studio, '.studio-controls')).toContain('flex: none')
  })

  it('respects reduced motion', () => {
    expect(index).toContain('@media (prefers-reduced-motion: reduce)')
  })
})
