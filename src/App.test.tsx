import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import App from './App'
import { sampleRoutes } from './samples/sampleRoutes'
import { holdsByHeight } from './model/route'
import { parseRouteJson } from './model/serialize'
import { DRAFT_STORAGE_KEY } from './state/useRouteEditor'
import { fitView, normalizedToScreen, viewTransform } from './model/coords'
import { stubMediaQueries } from './test/media'

const sample = () => sampleRoutes[0].load()
const canvas = () => screen.getByRole('application', { name: 'Hold annotation canvas' })
const goTo = (step: 'Holds' | 'Size' | 'Beta' | 'Post') =>
  fireEvent.click(within(screen.getByRole('navigation', { name: 'Studio steps' })).getByRole('button', { name: step }))
const openMore = (tab: 'Actions' | 'Wall' | 'Holds') => {
  fireEvent.click(screen.getByRole('button', { name: 'More actions' }))
  fireEvent.click(screen.getByRole('radio', { name: tab }))
}
/** Open the details of a hold from the list, which goes from the lowest hold to the highest. */
const openHold = (index: number) => {
  openMore('Holds')
  const list = within(screen.getByRole('list', { name: 'Hold list' }))
  fireEvent.click(list.getAllByRole('button', { name: /^(?!Toggle)/ })[index])
}

describe('App', () => {
  it('loads the curated sample without a user photo', () => {
    render(<App initialRoute={sample} />)
    expect(screen.getByAltText('Wall photo')).toHaveAttribute('src', expect.stringMatching(/^data:image\/svg\+xml/))
    expect(screen.getByText(/Holds \(12\)/)).toBeInTheDocument()
    expect(screen.getByText('Route looks complete')).toBeInTheDocument()
  })

  it('selects a hold, edits roles, and undoes', async () => {
    const user = userEvent.setup()
    render(<App initialRoute={sample} />)
    openHold(0)
    const startBtn = screen.getByRole('button', { name: /Start$/, pressed: false })
    await user.click(startBtn)
    expect(screen.getByRole('button', { name: /✓ Start/ })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: /Undo/ }))
    expect(screen.queryByRole('button', { name: /✓ Start/ })).not.toBeInTheDocument()
  })

  it('opens a hold from the list with the keyboard, but not with a key meant for its start button', () => {
    render(<App initialRoute={sample} />)
    openMore('Holds')
    const list = within(screen.getByRole('list', { name: 'Hold list' }))
    fireEvent.keyDown(list.getAllByRole('button', { name: /^Toggle start/ })[0], { key: 'Enter' })
    expect(screen.queryByRole('dialog', { name: /^Hold / })).not.toBeInTheDocument()
    fireEvent.keyDown(list.getAllByRole('button', { name: /^(?!Toggle)/ })[0], { key: ' ' })
    expect(screen.getByRole('dialog', { name: /^Hold / })).toBeInTheDocument()
  })

  it('adds a hold with one tap, opens its details and deletes it with the keyboard', async () => {
    const user = userEvent.setup()
    render(<App initialRoute={sample} />)
    // The shape of a tapped hold is found asynchronously.
    await act(async () => {
      fireEvent.pointerDown(canvas(), { clientX: 400, clientY: 300, button: 0, pointerId: 1 })
      fireEvent.pointerUp(canvas(), { clientX: 400, clientY: 300, button: 0, pointerId: 1 })
    })
    expect(screen.getByText(/Holds \(13\)/)).toBeInTheDocument()
    expect(screen.queryByLabelText('Label')).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Details for hold 12' }))
    expect(screen.getByLabelText('Label')).toHaveValue('12')
    await user.keyboard('{Delete}')
    expect(screen.getByText(/Holds \(12\)/)).toBeInTheDocument()
  })

  it('discards an unfinished outline when the tool changes', () => {
    render(<App initialRoute={sample} />)
    fireEvent.click(screen.getByRole('button', { name: 'Outline a hold' }))
    fireEvent.pointerDown(canvas(), { clientX: 400, clientY: 300, button: 0, pointerId: 1 })
    expect(screen.getByTestId('outline-draft')).toBeInTheDocument()
    fireEvent.keyDown(window, { key: 'v' })
    fireEvent.keyDown(window, { key: 'o' })
    expect(screen.queryByTestId('outline-draft')).not.toBeInTheDocument()
  })

  it('ignores canvas keys while its tab is hidden, and keeps the unfinished outline', () => {
    const { rerender } = render(<App initialRoute={sample} active />)
    fireEvent.click(screen.getByRole('button', { name: 'Outline a hold' }))
    const addPoint = (clientX: number, clientY: number) => {
      fireEvent.pointerDown(canvas(), { clientX, clientY, button: 0, pointerId: 1 })
      fireEvent.pointerUp(canvas(), { clientX, clientY, button: 0, pointerId: 1 })
    }
    const points = () => screen.getByTestId('outline-draft').querySelectorAll('circle')
    addPoint(400, 300)
    addPoint(440, 300)
    addPoint(440, 340)
    expect(points()).toHaveLength(3)

    rerender(<App initialRoute={sample} active={false} />)
    // fireEvent returns false when a handler claimed the key, which would break buttons on the visible tab.
    for (const init of [{ key: 'Enter' }, { key: 'Backspace' }, { key: ' ', code: 'Space' }]) {
      expect(fireEvent.keyDown(window, init)).toBe(true)
    }
    expect(points()).toHaveLength(3)
    expect(screen.getByText(/Holds \(12\)/)).toBeInTheDocument()

    // Back on the tab, the same keys work on the same outline.
    rerender(<App initialRoute={sample} active />)
    expect(points()).toHaveLength(3)
    fireEvent.keyDown(window, { key: 'Backspace' })
    expect(points()).toHaveLength(2)
    addPoint(440, 340)
    fireEvent.keyDown(window, { key: 'Enter' })
    expect(screen.queryByTestId('outline-draft')).not.toBeInTheDocument()
    expect(screen.getByText(/Holds \(13\)/)).toBeInTheDocument()
  })

  it('drags the selected hold (one undo step) and resizes it with the handle', async () => {
    const route = sample()
    const hold = route.holds[2]
    render(<App initialRoute={() => route} />)
    openHold(holdsByHeight(route).findIndex((h) => h.id === hold.id))
    // jsdom has no layout, so the canvas uses its 800×600 fallback size.
    const t = viewTransform({ width: 800, height: 600 }, route.image, fitView(route.image))
    const start = normalizedToScreen(t, route.image, hold)
    const g = screen.getByTestId(`hold-${hold.id}`)

    fireEvent.pointerDown(g.querySelector('circle')!, { clientX: start.x, clientY: start.y, button: 0, pointerId: 7 })
    for (let i = 1; i <= 5; i++) {
      fireEvent.pointerMove(canvas(), { clientX: start.x + i * 10, clientY: start.y - i * 4, pointerId: 7 })
    }
    fireEvent.pointerUp(canvas(), { clientX: start.x + 50, clientY: start.y - 20, pointerId: 7 })

    const u = screen.getByLabelText('u (0–1)') as HTMLInputElement
    const v = screen.getByLabelText('v (0–1)') as HTMLInputElement
    expect(Number(u.value)).toBeCloseTo(hold.u + 50 / t.scale / route.image.width, 3)
    expect(Number(v.value)).toBeCloseTo(hold.v - 20 / t.scale / route.image.height, 3)

    const handle = screen.getByTestId('resize-handle')
    const r0 = hold.radius * route.image.width * t.scale
    fireEvent.pointerDown(handle, { clientX: start.x + 50 + r0, clientY: start.y - 20, button: 0, pointerId: 8 })
    fireEvent.pointerMove(canvas(), { clientX: start.x + 50 + r0 * 2, clientY: start.y - 20, pointerId: 8 })
    fireEvent.pointerUp(canvas(), { pointerId: 8 })
    expect(Number((screen.getByLabelText(/^Size/) as HTMLInputElement).value)).toBeCloseTo(hold.radius * 2, 6)

    // Undo resize, then the whole drag in one step.
    fireEvent.click(screen.getByRole('button', { name: /Undo/ }))
    fireEvent.click(screen.getByRole('button', { name: /Undo/ }))
    expect(Number(u.value)).toBeCloseTo(hold.u, 4)
    expect(screen.getByRole('button', { name: /Undo/ })).toBeDisabled()
  })

  it('exports JSON that re-imports without coordinate drift', async () => {
    const user = userEvent.setup()
    let exported: Blob | null = null
    const create = vi.spyOn(URL, 'createObjectURL').mockImplementation((b) => {
      exported = b as Blob
      return 'blob:test'
    })
    const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})

    render(<App initialRoute={sample} />)
    openMore('Wall')
    const angle = screen.getByLabelText('Wall angle degrees')
    await user.clear(angle)
    await user.type(angle, '35')
    await user.click(screen.getByRole('button', { name: /Export JSON/ }))
    await user.click(screen.getByRole('button', { name: /Without photo/ }))
    expect(click).toHaveBeenCalled()
    const text = await exported!.text()
    const parsed = parseRouteJson(text)
    expect(parsed.ok).toBe(true)
    if (!parsed.ok) return
    expect(parsed.route.wall.angleDeg).toBe(35)
    expect(parsed.route.holds).toEqual(sample().holds)

    // Re-import into a fresh app.
    const file = new File([text], 'route.crux.json', { type: 'application/json' })
    await user.upload(screen.getByTestId('json-input'), file)
    expect(await screen.findByText(/Imported “Tangerine Ladder”/)).toBeInTheDocument()
    expect(screen.getByText(/Photo not embedded/)).toBeInTheDocument()

    create.mockRestore()
    revoke.mockRestore()
    click.mockRestore()
  })

  it('shows readable errors for an invalid route file and keeps the current route', async () => {
    const user = userEvent.setup()
    render(<App initialRoute={sample} />)
    const bad = new File(['{"format":"crux.route","schemaVersion":1}'], 'bad.json', { type: 'application/json' })
    await user.upload(screen.getByTestId('json-input'), bad)
    const dialog = await screen.findByRole('dialog', { name: "Couldn't import route" })
    expect(within(dialog).getByText(/current route is unchanged/)).toBeInTheDocument()
    expect(within(dialog).getAllByRole('listitem').length).toBeGreaterThan(0)
    expect(screen.getByText(/Holds \(12\)/)).toBeInTheDocument()
  })

  it('says so when a route file cannot be read, and keeps the current route', async () => {
    render(<App initialRoute={sample} />)
    const file = new File(['{}'], 'cloud.crux.json', { type: 'application/json' })
    Object.defineProperty(file, 'text', { value: () => Promise.reject(new Error('NotReadableError')) })
    fireEvent.change(screen.getByTestId('json-input'), { target: { files: [file] } })
    expect(await screen.findByText(/“cloud.crux.json” could not be read/)).toBeInTheDocument()
    expect(screen.getByText(/Holds \(12\)/)).toBeInTheDocument()
  })

  it('autosaves a draft and restores it on reload', async () => {
    vi.useFakeTimers()
    const { unmount } = render(<App initialRoute={sample} />)
    openHold(0)
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }))
    await act(async () => {
      vi.advanceTimersByTime(1000)
    })
    vi.useRealTimers()
    expect(localStorage.getItem(DRAFT_STORAGE_KEY)).toBeTruthy()
    unmount()
    render(<App />)
    expect(screen.getByText(/Holds \(11\)/)).toBeInTheDocument()
  })

  it('keeps the file buttons in the toolbar on desktop', () => {
    render(<App initialRoute={sample} />)
    expect(screen.getByRole('button', { name: 'Import JSON' })).toBeVisible()
    expect(screen.getByRole('button', { name: 'Save climb' })).toBeVisible()
    expect(screen.getAllByRole('button', { name: /Undo/ })).toHaveLength(1)
    expect(screen.getByRole('button', { name: 'Detect again' })).toBeVisible()
  })

  it.each(['Size', 'Beta', 'Post'] as const)('changes no hold when the photo is tapped in %s', async (step) => {
    const route = sample()
    render(<App initialRoute={() => route} />)
    goTo(step)
    const marker = screen.getByTestId(`hold-${route.holds[0].id}`).querySelector('circle')!
    await act(async () => {
      for (const target of [marker, canvas()]) {
        fireEvent.pointerDown(target, { clientX: 20, clientY: 20, button: 0, pointerId: 1 })
        fireEvent.pointerUp(canvas(), { clientX: 20, clientY: 20, button: 0, pointerId: 1 })
      }
    })
    expect(screen.queryByTestId('resize-handle')).not.toBeInTheDocument()
    expect(screen.getByText(/Holds \(12\)/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Undo/ })).toBeDisabled()
  })

  it('ignores hold shortcuts outside the Holds step, but not undo', () => {
    render(<App initialRoute={sample} />)
    openHold(0)
    fireEvent.keyDown(window, { key: 'Delete' })
    expect(screen.getByText(/Holds \(11\)/)).toBeInTheDocument()
    openHold(0)
    fireEvent.keyDown(window, { key: 'c', ctrlKey: true })
    goTo('Beta')

    for (const key of ['Delete', 'Backspace', 'a', 'o', 's', 'f', 'r', ']', 'ArrowUp']) fireEvent.keyDown(window, { key })
    fireEvent.keyDown(window, { key: 'v', ctrlKey: true })
    expect(screen.getByText(/Holds \(11\)/)).toBeInTheDocument()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()

    // The only step to undo is the delete, so none of the keys made another.
    fireEvent.keyDown(window, { key: 'z', ctrlKey: true })
    expect(screen.getByText(/Holds \(12\)/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Undo/ })).toBeDisabled()
    goTo('Holds')
    expect(screen.getByRole('button', { name: 'Add holds by tapping' })).toHaveAttribute('aria-pressed', 'true')
  })

  it('scrolls the content of a sheet but not its close button', () => {
    render(<App initialRoute={sample} />)
    openMore('Holds')
    const sheet = screen.getByRole('dialog', { name: 'More' })
    const scroller = sheet.querySelector('.inspector')
    expect(scroller).toContainElement(screen.getByRole('list', { name: 'Hold list' }))
    expect(scroller).not.toContainElement(within(sheet).getByRole('button', { name: 'Close More' }))
  })
})

describe('App on a phone', () => {
  beforeEach(() => stubMediaQueries(['max-width', 'coarse']))
  afterEach(() => stubMediaQueries(null))

  it('keeps edits when moving between steps', () => {
    render(<App initialRoute={sample} />)
    openHold(0)
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }))
    goTo('Beta')
    expect(screen.getByRole('button', { name: /Find beta/ })).toBeVisible()
    expect(screen.queryByRole('button', { name: 'Detect again' })).not.toBeInTheDocument()
    goTo('Holds')
    expect(screen.getByText(/Holds \(11\)/)).toBeInTheDocument()
  })

  it('keeps rare actions behind More', () => {
    render(<App initialRoute={sample} />)
    expect(screen.queryByRole('button', { name: /Import JSON/ })).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'More actions' }))
    const menu = screen.getByRole('group', { name: 'More actions' })
    for (const name of [/^Import JSON/, /^Export with photo/, /^Export without photo/, /^Open climbs/, /^Save now/, /^Clear holds/]) {
      expect(within(menu).getByRole('button', { name })).toBeVisible()
    }
    expect(within(menu).queryByRole('radiogroup')).not.toBeInTheDocument()

    fireEvent.keyDown(window, { key: 'Escape' })
    expect(screen.queryByRole('group', { name: 'More actions' })).not.toBeInTheDocument()
  })

  it('selects a hold, deletes it in its details, and undoes', () => {
    render(<App initialRoute={sample} />)
    openHold(0)
    expect(screen.getByRole('dialog', { name: /^Hold / })).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }))
    expect(screen.getByText(/Holds \(11\)/)).toBeInTheDocument()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }))
    expect(screen.getByText(/Holds \(12\)/)).toBeInTheDocument()
  })
})
