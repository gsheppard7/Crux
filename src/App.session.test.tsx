import 'fake-indexeddb/auto'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import App from './App'
import { DEFAULT_CLIMBER, loadClimber } from './climber/profile'
import { deleteClimb, listClimbs, loadClimb, saveClimb } from './lib/library'
import { createEmptyRoute, createHold, setWall } from './model/route'
import type { Route } from './model/schema'
import { serializeRoute } from './model/serialize'
import { emptySession } from './model/session'
import { sampleRoutes } from './samples/sampleRoutes'
import { loadAvatarColor } from './ui/avatarTheme'
import { DRAFT_STORAGE_KEY, loadDraft, PARKED_PREFIX } from './state/useRouteEditor'
import { stubMediaQueries } from './test/media'
import { beforeEachWrite, failNextWrite } from './test/storage'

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

const PHOTO = 'data:image/png;base64,AAAA'

function photoRoute(id: string, dataUrl: string | null = PHOTO): Route {
  return { ...shortRoute(), id, image: { name: 'image.jpg', width: 1000, height: 1500, dataUrl } }
}

const angleInput = () => screen.getByLabelText<HTMLInputElement>('Wall angle degrees')
const setAngle = (deg: number) => fireEvent.change(angleInput(), { target: { value: String(deg) } })
const goTo = (step: 'Holds' | 'Size' | 'Beta' | 'Post') =>
  fireEvent.click(within(screen.getByRole('navigation', { name: 'Studio steps' })).getByRole('button', { name: step }))
/** Choose one of the actions behind More. */
const chooseAction = (name: RegExp) => {
  fireEvent.click(screen.getByRole('button', { name: 'More actions' }))
  fireEvent.click(within(screen.getByRole('group', { name: 'More actions' })).getByRole('button', { name }))
}

function hideApp() {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' })
  fireEvent(document, new Event('visibilitychange'))
}

/** localStorage that has room for a route but not for a photo, and optionally for nothing except the draft. */
function limitLocalStorage(draftOnly = false) {
  const proto = Object.getPrototypeOf(localStorage) as Storage
  const setItem = proto.setItem
  vi.spyOn(proto, 'setItem').mockImplementation(function (this: Storage, key: string, value: string) {
    if (value.includes('data:image') || (draftOnly && key !== DRAFT_STORAGE_KEY)) throw new Error('QuotaExceededError')
    setItem.call(this, key, value)
  })
}

function failLibrary(message: string) {
  return vi.spyOn(indexedDB, 'open').mockImplementation(() => {
    throw new Error(message)
  })
}

/** Open the library and find a saved climb by name. */
async function savedClimb(name: string) {
  fireEvent.click(screen.getByRole('button', { name: 'Climbs' }))
  const saved = await screen.findByRole('list', { name: 'Saved climbs' })
  const row = within(saved).getAllByRole('listitem').find((li) => li.textContent?.includes(name))
  return within(row!)
}

const pause = (ms: number) => act(() => new Promise<void>((resolve) => setTimeout(resolve, ms)))

afterEach(() => {
  vi.restoreAllMocks()
  Reflect.deleteProperty(document, 'visibilityState')
})

describe('saved beta and undo', () => {
  it('keeps the plan out of undo history and flags it when the route changes', async () => {
    render(<App initialRoute={shortRoute} />)
    goTo('Beta')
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

describe('phone flow', () => {
  afterEach(() => stubMediaQueries(null))

  it('plays the beta beside the photo, saves and reopens', async () => {
    stubMediaQueries(['max-width', 'coarse'])
    render(<App initialRoute={() => ({ ...photoRoute('phone-flow'), name: 'Phone climb' })} />)
    goTo('Beta')
    fireEvent.click(screen.getByRole('button', { name: /Find beta/ }))
    expect(await screen.findByText(/Verdict/, undefined, { timeout: 5000 })).toBeInTheDocument()

    // The controls are next to the photo, so the climber stays visible without opening the details.
    const controls = within(screen.getByRole('toolbar', { name: 'Beta controls' }))
    expect(controls.getByRole('button', { name: 'Play' })).toBeVisible()
    expect(await screen.findByTestId('avatar-overlay')).toBeInTheDocument()
    fireEvent.click(controls.getByRole('button', { name: 'Next' }))
    const position = () => screen.getByRole<HTMLInputElement>('slider', { name: 'Playback position' })
    // The end of the first move, because the start does not move.
    expect(Number(position().value)).toBe(2)
    fireEvent.click(controls.getByRole('button', { name: 'Details' }))
    fireEvent.click(screen.getByRole('button', { name: 'Last' }))
    fireEvent.click(screen.getByRole('button', { name: 'Close Beta details' }))
    expect(position().value).toBe(position().max)

    // The climber does not cover the holds while editing them.
    goTo('Holds')
    expect(screen.queryByTestId('avatar-overlay')).not.toBeInTheDocument()

    chooseAction(/^Save now/)
    // jsdom never decodes images, so the save waits for the thumbnail to time out.
    expect(await screen.findByText(/Climb saved/, undefined, { timeout: 8000 })).toBeInTheDocument()
    chooseAction(/^Open climbs/)
    const saved = await screen.findByRole('list', { name: 'Saved climbs' })
    const row = within(saved).getAllByRole('listitem').find((li) => li.textContent?.includes('Phone climb'))
    fireEvent.click(within(row!).getByRole('button', { name: 'Open' }))
    expect(await screen.findByText(/Loaded “Phone climb”/)).toBeInTheDocument()
  })
})

describe('saving when the app is hidden', () => {
  it.each([
    ['visibilitychange', hideApp],
    ['pagehide', () => void fireEvent(window, new Event('pagehide'))],
  ])('writes pending edits on %s instead of waiting for the timers', async (name, hide) => {
    const id = `flush-${name}`
    render(<App initialRoute={() => photoRoute(id)} />)
    setAngle(5)
    expect(loadDraft()).toBeNull()

    hide()
    // The draft write is synchronous. The library write only starts here, and
    // must finish before the 1.2 s autosave could have done it instead.
    expect(loadDraft()?.wall.angleDeg).toBe(5)
    await waitFor(async () => expect((await loadClimb(id)).wall.angleDeg).toBe(5), { timeout: 800 })
  })

  it('shows a library save failure until a save succeeds', async () => {
    const open = failLibrary('Storage is full')
    render(<App initialRoute={() => photoRoute('save-failure')} />)
    setAngle(5)
    hideApp()
    expect(await screen.findByRole('alert')).toHaveTextContent('Storage is full')

    open.mockRestore()
    setAngle(6)
    hideApp()
    await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument())
    expect((await loadClimb('save-failure')).wall.angleDeg).toBe(6)
  })

  it('keeps the failure of a newer save when an older one finishes after it', async () => {
    render(<App initialRoute={() => photoRoute('overtaken')} />)
    setAngle(5)
    failNextWrite('Storage is full')
    // This save waits for a thumbnail, so the save on hide reaches storage first and fails.
    fireEvent.click(screen.getByRole('button', { name: 'Save climb' }))
    setAngle(6)
    hideApp()
    expect(await screen.findByRole('alert')).toHaveTextContent('Storage is full')

    await waitFor(async () => expect((await loadClimb('overtaken')).wall.angleDeg).toBe(5), { timeout: 600 })
    await act(() => new Promise<void>((resolve) => setTimeout(resolve, 50)))
    expect(screen.getByRole('alert')).toHaveTextContent('Storage is full')

    // The autosave then writes the latest edit and clears the warning.
    await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument(), { timeout: 3000 })
    expect((await loadClimb('overtaken')).wall.angleDeg).toBe(6)
  })
})

describe('opening climbs while edits are unsaved', () => {
  it('keeps the edits when the open climb is opened again before its autosave', async () => {
    await saveClimb({ ...photoRoute('reopen-open'), name: 'Reopen me' })
    render(<App initialRoute={() => ({ ...photoRoute('reopen-open'), name: 'Reopen me' })} />)
    const row = await savedClimb('Reopen me')
    setAngle(5)
    fireEvent.click(row.getByRole('button', { name: 'Open' }))
    expect(await screen.findByText(/Loaded “Reopen me”/)).toBeInTheDocument()
    expect(angleInput().value).toBe('5')

    // The older copy must not be written after the edit either.
    hideApp()
    await waitFor(async () => expect((await loadClimb('reopen-open')).wall.angleDeg).toBe(5))
    await pause(150)
    expect((await loadClimb('reopen-open')).wall.angleDeg).toBe(5)
  })

  it('keeps the warning and the edits of a climb that failed to save while another one saves', async () => {
    await saveClimb({ ...photoRoute('outgoing'), name: 'Outgoing' })
    const before = await saveClimb({ ...photoRoute('incoming'), name: 'Incoming' })
    render(<App initialRoute={() => ({ ...photoRoute('outgoing'), name: 'Outgoing' })} />)
    const row = await savedClimb('Incoming')
    setAngle(5)
    failNextWrite('Storage is full')
    fireEvent.click(row.getByRole('button', { name: 'Open' }))
    expect(await screen.findByText(/Loaded “Incoming”/)).toBeInTheDocument()
    expect(await screen.findByRole('alert')).toHaveTextContent(/“Outgoing”.*Storage is full/)

    const savedAt = async () => (await listClimbs()).find((c) => c.id === 'incoming')?.updatedAt
    await waitFor(async () => expect(await savedAt()).not.toBe(before?.updatedAt))
    await pause(50)
    expect(screen.getByRole('alert')).toHaveTextContent(/“Outgoing”/)
    expect((await loadClimb('outgoing')).wall.angleDeg).toBe(0)

    // The library copy is older, so opening the climb brings back the edits that were never written.
    fireEvent.click(within(screen.getByRole('alert')).getByRole('button', { name: 'Open climb' }))
    expect(await screen.findByText(/Loaded “Outgoing”/)).toBeInTheDocument()
    expect(angleInput().value).toBe('5')
    await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument())
    expect((await loadClimb('outgoing')).wall.angleDeg).toBe(5)
  })
})

/** Open a saved climb and wait for the library to close. */
async function openSaved(name: string) {
  const row = await savedClimb(name)
  fireEvent.click(row.getByRole('button', { name: 'Open' }))
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  expect(screen.getByText(`Loaded “${name}”`)).toBeInTheDocument()
}

describe('undo and redo across climbs', () => {
  const SKY = '#38bdf8'
  const VIOLET = '#a78bfa'
  const current = () => [loadClimber().name, loadAvatarColor()]
  const stored = async (id: string) => {
    const { session } = await loadClimb(id)
    return [session?.climber.name, session?.avatarColor]
  }
  const withClimber = (id: string, name: string, climber: string, color: string): Route => ({
    ...photoRoute(id),
    name,
    session: emptySession({ ...DEFAULT_CLIMBER, name: climber }, color),
  })
  const renameClimber = (name: string) => {
    fireEvent.click(screen.getByRole('button', { name: 'Climber' }))
    const dialog = within(screen.getByRole('dialog'))
    fireEvent.change(dialog.getByLabelText('Name'), { target: { value: name } })
    fireEvent.click(dialog.getByRole('button', { name: 'Save' }))
  }

  it('reopens a draft with its own climber when the app closed just after another climb was opened', async () => {
    await saveClimb(withClimber('closed-a', 'Closed A', 'Ana', SKY))
    await saveClimb(withClimber('closed-b', 'Closed B', 'Ben', VIOLET))
    const first = render(<App initialRoute={() => photoRoute('closed-start')} />)
    await openSaved('Closed A')
    await pause(600)
    const draft = localStorage.getItem(DRAFT_STORAGE_KEY)!
    await openSaved('Closed B')
    first.unmount()
    // The second climb's climber is stored at once, but its draft was not written yet.
    localStorage.setItem(DRAFT_STORAGE_KEY, draft)
    expect(loadClimber().name).toBe('Ben')

    render(<App />)
    setAngle(5)
    await waitFor(async () => expect((await loadClimb('closed-a')).wall.angleDeg).toBe(5), { timeout: 3000 })
    expect(await stored('closed-a')).toEqual(['Ana', SKY])
  })

  it('keeps a climber change that reached the library but not the draft', async () => {
    const id = 'climber-not-in-draft'
    const first = render(<App initialRoute={() => photoRoute(id)} />)
    renameClimber('Ana')
    hideApp()
    await waitFor(async () => expect((await stored(id))[0]).toBe('Ana'))
    const full = vi.spyOn(Object.getPrototypeOf(localStorage) as Storage, 'setItem').mockImplementation(() => {
      throw new Error('QuotaExceededError')
    })
    renameClimber('Ana 2')
    hideApp()
    await waitFor(async () => expect((await stored(id))[0]).toBe('Ana 2'))
    first.unmount()
    full.mockRestore()

    render(<App />)
    await pause(1500) // Longer than both autosaves.
    expect((await stored(id))[0]).toBe('Ana 2')
  })

  it('keeps each climb its own climber and avatar color through autosave and reopening', async () => {
    await saveClimb(withClimber('undo-a', 'Climb A', 'Ana', SKY))
    await saveClimb(withClimber('undo-b', 'Climb B', 'Ben', VIOLET))
    render(<App initialRoute={() => photoRoute('undo-start')} />)
    await openSaved('Climb A')
    expect(current()).toEqual(['Ana', SKY])

    // A profile change is not an undo step, so history must pick it up when the climb is left.
    renameClimber('Ana 2')
    await openSaved('Climb B')
    expect(current()).toEqual(['Ben', VIOLET])

    fireEvent.click(screen.getByRole('button', { name: /Undo/ }))
    expect(loadClimber().name).toBe('Ana 2')
    await pause(1500) // Longer than both autosaves.
    expect(current()).toEqual(['Ana 2', SKY])
    expect(await stored('undo-a')).toEqual(['Ana 2', SKY])
    expect(await stored('undo-b')).toEqual(['Ben', VIOLET])

    fireEvent.click(screen.getByRole('button', { name: /Redo/ }))
    await pause(1500)
    expect(current()).toEqual(['Ben', VIOLET])
    expect(await stored('undo-a')).toEqual(['Ana 2', SKY])
    expect(await stored('undo-b')).toEqual(['Ben', VIOLET])

    await openSaved('Climb A')
    expect(current()).toEqual(['Ana 2', SKY])
    await openSaved('Climb B')
    expect(current()).toEqual(['Ben', VIOLET])
  }, 20_000)
})

describe('closing the app after leaving a climb the library has not saved', () => {
  const angleOf = async (id: string) => (await loadClimb(id)).wall.angleDeg
  const parkedText = (id: string) => localStorage.getItem(PARKED_PREFIX + id)
  /** A route as stored in localStorage, last edited at `editedAt`. */
  const storedText = (route: Route, editedAt: number, embedImage = true) => {
    const version = { ...route, editedAt }
    return serializeRoute(version, { embedImage })
  }

  it.each([true, false])('keeps the original photo draft if parking fails (draft only %s)', async (draftOnly) => {
    const id = 'keep-open-' + draftOnly
    const next = 'other-' + id
    await saveClimb({ ...photoRoute(next), name: next })
    const first = render(<App initialRoute={() => photoRoute(id)} />)
    const row = await savedClimb(next)
    setAngle(5)
    hideApp()
    await waitFor(() => expect(loadDraft()?.image.dataUrl).toBe(PHOTO))
    setAngle(6)
    await waitFor(() => expect(loadDraft()?.wall.angleDeg).toBe(6))
    limitLocalStorage(draftOnly)
    beforeEachWrite(() => { throw new Error('Storage is full') })
    fireEvent.click(row.getByRole('button', { name: 'Open' }))
    expect(await screen.findByText(/Climb kept open/)).toBeInTheDocument()
    expect(parkedText(id)).toBeNull()
    first.unmount()
    expect(loadDraft()).toMatchObject({ id, wall: { angleDeg: 6 }, image: { dataUrl: PHOTO } })
  })

  it.each<[string, (name: string) => Promise<void>]>([
    ['opening another climb', async () => {}],
    [
      'redoing into another climb',
      async () => {
        fireEvent.click(screen.getByRole('button', { name: /Undo/ }))
        expect(angleInput().value).toBe('5')
        fireEvent.click(screen.getByRole('button', { name: /Redo/ }))
      },
    ],
  ])('saves its edits on the next launch after %s', async (name, more) => {
    const id = `parked ${name}`
    const next = `next ${name}`
    await saveClimb({ ...photoRoute(id), name: id })
    await saveClimb({ ...photoRoute(next), name: next })
    const first = render(<App initialRoute={() => ({ ...photoRoute(id), name: id })} />)
    const row = await savedClimb(next)
    setAngle(5)
    const full = beforeEachWrite(() => {
      throw new Error('Storage is full')
    })
    fireEvent.click(row.getByRole('button', { name: 'Open' }))
    expect(await screen.findByText(`Loaded “${next}”`)).toBeInTheDocument()
    await more(name)
    hideApp()
    expect(loadDraft()?.id).toBe(next) // The only draft now belongs to the other climb.
    await pause(200)
    first.unmount()
    full.mockRestore()
    expect(await angleOf(id)).toBe(0)

    render(<App />)
    await waitFor(async () => expect(await angleOf(id)).toBe(5))
    expect((await loadClimb(id)).image.dataUrl).toBe(PHOTO)
    await waitFor(() => expect(parkedText(id)).toBeNull())
  })

  it('does not write an older version over a newer saved climb', async () => {
    const id = 'parked-outdated'
    await saveClimb(setWall(photoRoute(id), { angleDeg: 8 }), { editedAt: 10 })
    localStorage.setItem(PARKED_PREFIX + id, storedText(setWall(photoRoute(id), { angleDeg: 5 }), 5))
    render(<App initialRoute={() => photoRoute('parked-other')} />)
    await waitFor(() => expect(parkedText(id)).toBeNull())
    await pause(150)
    expect(await angleOf(id)).toBe(8)
  })

  it('opens the later version when the draft of the same climb is older, with the photo from the draft', async () => {
    const id = 'parked-newer-than-draft'
    localStorage.setItem(DRAFT_STORAGE_KEY, storedText(setWall(photoRoute(id), { angleDeg: 5 }), 5))
    localStorage.setItem(PARKED_PREFIX + id, storedText(setWall(photoRoute(id), { angleDeg: 6 }), 6, false))
    render(<App />)
    expect(angleInput().value).toBe('6')
    expect(screen.getByAltText('Wall photo')).toHaveAttribute('src', PHOTO)
    await waitFor(async () => expect(await angleOf(id)).toBe(6), { timeout: 3000 })
    await waitFor(() => expect(parkedText(id)).toBeNull())
  })

  it('keeps the version and shows a warning when it cannot be saved, until a retry works', async () => {
    const id = 'parked-retry'
    localStorage.setItem(PARKED_PREFIX + id, storedText({ ...setWall(photoRoute(id), { angleDeg: 5 }), name: id }, 5))
    const open = failLibrary('Storage is busy')
    render(<App initialRoute={() => photoRoute('parked-retry-other')} />)
    expect(await screen.findByRole('alert')).toHaveTextContent(/“parked-retry”.*Storage is busy/)
    expect(parkedText(id)).not.toBeNull()

    open.mockRestore()
    fireEvent.click(within(screen.getByRole('alert')).getByRole('button', { name: 'Try again' }))
    await waitFor(async () => expect(await angleOf(id)).toBe(5))
    await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument())
    expect(parkedText(id)).toBeNull()
  })

  it('does not bring back a deleted climb', async () => {
    const id = 'parked-deleted'
    await saveClimb({ ...photoRoute(id), name: id })
    render(<App initialRoute={() => photoRoute('parked-deleted-other')} />)
    const row = await savedClimb(id)
    localStorage.setItem(PARKED_PREFIX + id, storedText(photoRoute(id), Date.now() + 1000))
    fireEvent.click(row.getByRole('button', { name: 'Delete' }))
    expect(await screen.findByText(/Climb removed/)).toBeInTheDocument()
    expect(parkedText(id)).toBeNull()
  })
})

describe('climbs without a photo or holds', () => {
  const noPhoto = { name: '', width: 1200, height: 1600, dataUrl: null }
  const emptyLibrary = async () => {
    for (const c of await listClimbs()) await deleteClimb(c.id)
  }

  it('saves the removal of the last hold of a saved climb', async () => {
    await emptyLibrary()
    await saveClimb({ ...photoRoute('elsewhere'), name: 'Elsewhere' })
    const id = 'last-hold'
    const route = { ...createEmptyRoute({ image: noPhoto, id }), holds: [createHold({ id: 'only', label: '1', u: 0.5, v: 0.5 })] }
    render(<App initialRoute={() => route} />)
    hideApp()
    await waitFor(async () => expect((await loadClimb(id)).holds).toHaveLength(1))

    fireEvent.click(screen.getByRole('button', { name: 'More actions' }))
    fireEvent.click(screen.getByRole('radio', { name: 'Holds' }))
    const list = within(screen.getByRole('list', { name: 'Hold list' }))
    fireEvent.click(list.getAllByRole('button', { name: /^(?!Toggle)/ })[0])
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }))
    expect(screen.getByText(/Holds \(0\)/)).toBeInTheDocument()

    await openSaved('Elsewhere')
    await waitFor(async () => expect((await loadClimb(id)).holds).toEqual([]))
    await openSaved('Untitled route')
    expect(screen.getByText(/Holds \(0\)/)).toBeInTheDocument()
  })

  it('adds the blank climb left by a delete to the library only once it is edited', async () => {
    await emptyLibrary()
    render(<App initialRoute={() => ({ ...photoRoute('leaves-blank'), name: 'Leaves blank' })} />)
    hideApp()
    await waitFor(async () => expect(await listClimbs()).toHaveLength(1))
    const row = await savedClimb('Leaves blank')
    fireEvent.click(row.getByRole('button', { name: 'Delete' }))
    expect(await screen.findByText(/Climb removed/)).toBeInTheDocument()
    await pause(1500)
    hideApp()
    await pause(150)
    expect(await listClimbs()).toEqual([])

    goTo('Post')
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Planned' } })
    hideApp()
    await waitFor(async () => expect(await listClimbs()).toMatchObject([{ name: 'Planned', holdCount: 0 }]))
  })
})

describe('relaunching when the draft and the saved climb differ', () => {
  const savedAngle = async (id: string) => (await loadClimb(id)).wall.angleDeg

  /** Leave a draft at 5° and a newer saved climb at 6°, as when localStorage fills up. */
  async function leaveOutdatedDraft(id: string) {
    const first = render(<App initialRoute={() => ({ ...photoRoute(id), name: id })} />)
    setAngle(5)
    hideApp()
    await waitFor(async () => expect(await savedAngle(id)).toBe(5))
    const full = vi.spyOn(Object.getPrototypeOf(localStorage) as Storage, 'setItem').mockImplementation(() => {
      throw new Error('QuotaExceededError')
    })
    setAngle(6)
    hideApp()
    await waitFor(async () => expect(await savedAngle(id)).toBe(6))
    first.unmount()
    full.mockRestore()
    expect(loadDraft()?.wall.angleDeg).toBe(5)
  }

  it('opens the saved climb when the last draft could not be written', async () => {
    await leaveOutdatedDraft('outdated-draft')
    render(<App />)
    await waitFor(() => expect(angleInput().value).toBe('6'))
    expect(screen.getByText(/newer than the draft/)).toBeInTheDocument()

    // Longer than both autosaves.
    await pause(1500)
    expect(await savedAngle('outdated-draft')).toBe(6)
    expect(loadDraft()?.wall.angleDeg).toBe(6)
  })

  it('keeps an edit made during the comparison when the app closes before it finishes', async () => {
    const id = 'pending-check'
    const first = render(<App initialRoute={() => photoRoute(id)} />)
    setAngle(5)
    hideApp()
    await waitFor(async () => expect(await savedAngle(id)).toBe(5))
    first.unmount()

    const stamp = () => (JSON.parse(localStorage.getItem(DRAFT_STORAGE_KEY)!) as { editedAt: number }).editedAt
    const before = stamp()
    // A request that never finishes.
    const open = vi.spyOn(indexedDB, 'open').mockImplementation(() => ({}) as IDBOpenDBRequest)
    const second = render(<App />)
    setAngle(9)
    fireEvent(window, new Event('pagehide'))
    expect(loadDraft()?.wall.angleDeg).toBe(9)
    // Still the old stamp, so a newer saved climb would win on the next launch.
    expect(stamp()).toBe(before)
    second.unmount()
    open.mockRestore()

    render(<App />)
    await pause(150)
    expect(angleInput().value).toBe('9')
    hideApp()
    await waitFor(async () => expect(await savedAngle(id)).toBe(9))
  })

  /** Climbs holding edits that were made to an outdated draft of `id`. */
  const keptCopies = async (id: string) => (await listClimbs()).filter((c) => c.name === `${id} (unsaved edits)`)

  /** Leave an outdated draft, then edit it to 9° and close the app before the comparison finishes. */
  async function closeWhileComparing(id: string) {
    await leaveOutdatedDraft(id)
    limitLocalStorage() // The edited draft is stored without its photo.
    const open = vi.spyOn(indexedDB, 'open').mockImplementation(() => ({}) as IDBOpenDBRequest)
    const view = render(<App />)
    setAngle(9)
    fireEvent(window, new Event('pagehide'))
    view.unmount()
    open.mockRestore()
    expect(loadDraft()).toMatchObject({ wall: { angleDeg: 9 }, image: { dataUrl: null } })
  }

  it('keeps edits made during an unfinished comparison as a separate climb when the saved one is newer', async () => {
    const id = 'closed-while-comparing'
    await closeWhileComparing(id)
    const conflictDraft = localStorage.getItem(DRAFT_STORAGE_KEY)!

    const second = render(<App />)
    await waitFor(() => expect(angleInput().value).toBe('6'))
    expect(screen.getByText(/Your edits to the draft are in Climbs/)).toBeInTheDocument()
    expect(await savedAngle(id)).toBe(6)
    const copies = await keptCopies(id)
    expect(copies).toHaveLength(1)
    const copy = await loadClimb(copies[0].id)
    expect(copy.wall.angleDeg).toBe(9)
    expect(copy.holds).toEqual(photoRoute(id).holds)
    expect(copy.image.dataUrl).toBe(PHOTO)
    second.unmount()

    // As if the app had closed after writing the copy but before replacing the draft.
    await saveClimb(setWall(copy, { angleDeg: 12 }))
    localStorage.setItem(DRAFT_STORAGE_KEY, conflictDraft)
    render(<App />)
    await waitFor(() => expect(angleInput().value).toBe('6'))
    const after = await keptCopies(id)
    expect(after).toHaveLength(1)
    // Changes made to the copy since then are not overwritten.
    expect(after[0].angleDeg).toBe(12)
  })

  it('keeps the edited draft open when the separate climb cannot be written, until a retry works', async () => {
    const id = 'copy-not-written'
    await closeWhileComparing(id)
    failNextWrite('Storage is full')
    render(<App />)
    expect(await screen.findByRole('alert')).toHaveTextContent(/Could not check Climbs/)
    expect(angleInput().value).toBe('9')
    expect(loadDraft()?.wall.angleDeg).toBe(9)
    expect(await keptCopies(id)).toHaveLength(0)

    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    await waitFor(() => expect(angleInput().value).toBe('6'))
    expect(await keptCopies(id)).toMatchObject([{ angleDeg: 9 }])
    expect(await savedAngle(id)).toBe(6)
  })

  it('keeps an edit made while the separate climb was being written when the app closes before it is written again', async () => {
    const id = 'copy-interrupted'
    await leaveOutdatedDraft(id)
    let writes = 0
    const spy = beforeEachWrite((count) => {
      writes = count
      if (count === 1) setAngle(10)
      if (count === 2) {
        fireEvent(window, new Event('pagehide'))
        view.unmount()
        throw new Error('The app was closed')
      }
    })
    const view = render(<App />)
    setAngle(9)
    await waitFor(() => expect(writes).toBe(2))
    spy.mockRestore()
    // The separate climb exists, but without the last edit. Only the draft has that.
    const [stale] = await keptCopies(id)
    expect(stale.angleDeg).toBe(9)
    expect(loadDraft()?.wall.angleDeg).toBe(10)

    render(<App />)
    await waitFor(() => expect(angleInput().value).toBe('6'))
    expect(await keptCopies(id)).toMatchObject([{ id: stale.id, angleDeg: 10 }])
    expect(await savedAngle(stale.id)).toBe(10)
    expect(await savedAngle(id)).toBe(6)
  })

  it('leaves the library alone until both copies are compared, and keeps an edit made meanwhile in undo', async () => {
    await leaveOutdatedDraft('outdated-edited')
    render(<App />)
    setAngle(9)
    hideApp()
    expect(loadDraft()?.wall.angleDeg).toBe(9)
    await waitFor(() => expect(angleInput().value).toBe('6'))
    expect(await savedAngle('outdated-edited')).toBe(6)
    fireEvent.click(screen.getByRole('button', { name: /Undo/ }))
    expect(angleInput().value).toBe('9')
  })

  /** Relaunch with an outdated draft while the library cannot be read, then let it recover. */
  async function relaunchWithFailedCheck(id: string) {
    await leaveOutdatedDraft(id)
    const open = failLibrary('Storage is busy')
    const view = render(<App />)
    expect(await screen.findByRole('alert')).toHaveTextContent(/Could not check Climbs/)
    open.mockRestore()
    return view
  }

  it('does not save over the newer climb after a failed comparison, even once storage recovers', async () => {
    const view = await relaunchWithFailedCheck('failed-check')
    setAngle(9)
    // Longer than both autosaves.
    await pause(1500)
    hideApp()
    fireEvent.click(screen.getByRole('button', { name: 'Save climb' }))
    await pause(150)
    expect(await savedAngle('failed-check')).toBe(6)
    expect(loadDraft()?.wall.angleDeg).toBe(9)

    // The edited draft must not count as newer on the next launch either.
    view.unmount()
    render(<App />)
    await waitFor(() => expect(angleInput().value).toBe('6'))
    expect(await savedAngle('failed-check')).toBe(6)
    expect(await keptCopies('failed-check')).toMatchObject([{ angleDeg: 9 }])
  })

  it('opens the newer climb when the comparison is retried, and keeps the edit in undo', async () => {
    await relaunchWithFailedCheck('retried-check')
    setAngle(9)
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    await waitFor(() => expect(angleInput().value).toBe('6'))
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /Undo/ }))
    expect(angleInput().value).toBe('9')
  })

  it('saves the draft over the climb only when the user keeps it, and stays on it until then', async () => {
    await relaunchWithFailedCheck('kept-draft')
    fireEvent.change(screen.getByLabelText('Load sample route'), { target: { value: sampleRoutes[0].id } })
    expect(screen.getByText(/First choose/)).toBeInTheDocument()
    expect(angleInput().value).toBe('5')

    fireEvent.click(screen.getByRole('button', { name: 'Keep this version' }))
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    hideApp()
    await waitFor(async () => expect(await savedAngle('kept-draft')).toBe(5))
  })

  it('keeps the draft when it is newer than the saved climb', async () => {
    const id = 'newer-than-saved'
    const first = render(<App initialRoute={() => photoRoute(id)} />)
    setAngle(5)
    hideApp()
    await waitFor(async () => expect(await savedAngle(id)).toBe(5))
    const open = failLibrary('Storage is full')
    setAngle(6)
    hideApp()
    await screen.findByRole('alert')
    first.unmount()
    open.mockRestore()

    render(<App />)
    await pause(150)
    expect(angleInput().value).toBe('6')
    hideApp()
    await waitFor(async () => expect(await savedAngle(id)).toBe(6))
  })
})

describe('loading a sample again', () => {
  const [sample] = sampleRoutes
  it.each<[string, number, () => void]>([
    ['toolbar', 7, () => void fireEvent.change(screen.getByLabelText('Load sample route'), { target: { value: sample.id } })],
    [
      'library',
      8,
      () => {
        fireEvent.click(screen.getByRole('button', { name: 'Climbs' }))
        const row = within(screen.getByRole('list', { name: 'Sample routes' })).getAllByRole('listitem')[0]
        fireEvent.click(within(row).getByRole('button', { name: 'Open' }))
      },
    ],
  ])('keeps the edited saved copy when loaded from the %s', async (_name, newAngle, loadAgain) => {
    // Earlier versions saved samples under their fixed ID.
    render(<App initialRoute={() => ({ ...sample.load(), name: 'My ladder' })} />)
    setAngle(5)
    hideApp()
    await waitFor(async () => expect((await loadClimb(sample.id)).wall.angleDeg).toBe(5))

    loadAgain()
    expect(await screen.findByText(/Loaded sample “Tangerine Ladder”/)).toBeInTheDocument()
    expect(angleInput().value).toBe('0')
    setAngle(newAngle)
    hideApp()
    await waitFor(async () =>
      expect((await listClimbs()).some((c) => c.name === sample.name && c.angleDeg === newAngle)).toBe(true),
    )

    const row = await savedClimb('My ladder')
    fireEvent.click(row.getByRole('button', { name: 'Open' }))
    expect(await screen.findByText(/Loaded “My ladder”/)).toBeInTheDocument()
    expect(angleInput().value).toBe('5')
  })
})

describe('importing a file with the ID of a saved climb', () => {
  it('adds a new climb and keeps the saved one with its latest edits', async () => {
    const id = 'import-same-id'
    render(<App initialRoute={() => ({ ...photoRoute(id), name: 'Mine' })} />)
    setAngle(5)
    const text = serializeRoute({ ...setWall(photoRoute(id), { angleDeg: 20 }), name: 'From file' })
    fireEvent.change(screen.getByTestId('json-input'), {
      target: { files: [new File([text], 'route.crux.json', { type: 'application/json' })] },
    })
    expect(await screen.findByText(/Imported “From file”/)).toBeInTheDocument()
    expect(angleInput().value).toBe('20')

    hideApp()
    await waitFor(async () => {
      const climbs = await listClimbs()
      expect(climbs.find((c) => c.name === 'From file')?.angleDeg).toBe(20)
      expect(climbs.find((c) => c.id === id)).toMatchObject({ name: 'Mine', angleDeg: 5 })
    })
    expect((await loadClimb(id)).name).toBe('Mine')
  })
})

describe('reopening a draft stored without its photo', () => {
  it('recovers the photo from the library after a reload', async () => {
    limitLocalStorage()
    const first = render(<App initialRoute={() => photoRoute('reload')} />)
    setAngle(5)
    hideApp()
    expect(loadDraft()?.image.dataUrl).toBeNull()
    await waitFor(async () => expect((await loadClimb('reload')).wall.angleDeg).toBe(5))
    first.unmount()

    render(<App />)
    expect(await screen.findByAltText('Wall photo')).toHaveAttribute('src', PHOTO)
    expect(angleInput().value).toBe('5')
  })

  it('takes only the photo from an older library copy, and undo keeps it', async () => {
    const saved = photoRoute('newer-draft')
    await saveClimb(saved)
    const draft = {
      ...setWall(saved, { angleDeg: 20 }),
      name: 'Newer draft',
      holds: saved.holds.map((h) => (h.id === 's' ? { ...h, u: 0.123456789 } : h)),
    }
    localStorage.setItem(DRAFT_STORAGE_KEY, serializeRoute(draft, { embedImage: false }))

    render(<App />)
    setAngle(25) // An edit made while the photo is still loading.
    expect(screen.queryByAltText('Wall photo')).not.toBeInTheDocument()
    expect(await screen.findByAltText('Wall photo')).toHaveAttribute('src', PHOTO)
    expect(angleInput().value).toBe('25')

    fireEvent.click(screen.getByRole('button', { name: /Undo/ }))
    expect(angleInput().value).toBe('20')
    expect(screen.getByAltText('Wall photo')).toHaveAttribute('src', PHOTO)
    fireEvent.click(screen.getByRole('button', { name: /Redo/ }))
    expect(angleInput().value).toBe('25')

    hideApp()
    await waitFor(async () => expect((await loadClimb('newer-draft')).wall.angleDeg).toBe(25))
    const stored = await loadClimb('newer-draft')
    expect(stored.name).toBe('Newer draft')
    expect(stored.holds).toEqual(draft.holds)
    expect(stored.image.dataUrl).toBe(PHOTO)
  })

  it.each([
    ['the photo does not fit', 'replaced-photo', false],
    ['nothing but the draft fits', 'replaced-photo-full', true],
  ])('does not attach an older photo that shares its name, size and encoded length when %s', async (_name, id, draftOnly) => {
    await saveClimb(photoRoute(id))
    limitLocalStorage(draftOnly)
    const open = failLibrary('Storage is full')
    const first = render(<App initialRoute={() => photoRoute(id, PHOTO.replace('AAAA', 'BBBB'))} />)
    hideApp()
    await screen.findByRole('alert')
    first.unmount()
    open.mockRestore()

    render(<App />)
    await act(() => new Promise<void>((resolve) => setTimeout(resolve, 150)))
    expect(screen.queryByAltText('Wall photo')).not.toBeInTheDocument()
    expect(screen.getByText(/Photo not embedded/)).toBeInTheDocument()

    // Saving the newer holds to the library must not pair them with the older photo either.
    setAngle(7)
    hideApp()
    await waitFor(async () => expect((await loadClimb(id)).wall.angleDeg).toBe(7))
    expect((await loadClimb(id)).image.dataUrl).toBeNull()
    expect(screen.queryByAltText('Wall photo')).not.toBeInTheDocument()
  })
})

describe('deleting the open climb', () => {
  it('stays deleted after pending autosaves, undo and a reload', async () => {
    const first = render(<App initialRoute={() => ({ ...photoRoute('delete-open'), name: 'Delete me' })} />)
    setAngle(5)
    hideApp()
    await waitFor(async () => expect((await loadClimb('delete-open')).wall.angleDeg).toBe(5))
    expect(loadDraft()?.id).toBe('delete-open')

    fireEvent.click(screen.getByRole('button', { name: 'Climbs' }))
    const saved = await screen.findByRole('list', { name: 'Saved climbs' })
    const row = within(saved).getAllByRole('listitem').find((li) => li.textContent?.includes('Delete me'))
    setAngle(6) // Leaves a draft save and a library save pending.
    fireEvent.click(within(row!).getByRole('button', { name: 'Delete' }))
    expect(await screen.findByText(/Climb removed/)).toBeInTheDocument()

    // The draft is replaced at once, not after its timer.
    expect(loadDraft()?.id).not.toBe('delete-open')
    expect(localStorage.getItem(DRAFT_STORAGE_KEY)).not.toContain(PHOTO)
    expect(screen.queryByAltText('Wall photo')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Undo/ })).toBeDisabled()

    // Longer than the 1.2 s autosave.
    await act(() => new Promise<void>((resolve) => setTimeout(resolve, 1500)))
    hideApp()
    await expect(loadClimb('delete-open')).rejects.toThrow(/not found/)

    first.unmount()
    render(<App />)
    hideApp()
    await act(() => new Promise<void>((resolve) => setTimeout(resolve, 100)))
    await expect(loadClimb('delete-open')).rejects.toThrow(/not found/)
  })
})
