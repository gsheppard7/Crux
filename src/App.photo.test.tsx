import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import App from './App'
import { readImageFile } from './lib/imageFile'
import { loadClimbPhoto, saveClimb } from './lib/library'
import { createEmptyRoute, createHold } from './model/route'
import type { Route, RouteImage } from './model/schema'
import { serializeRoute } from './model/serialize'
import { sampleRoutes } from './samples/sampleRoutes'
import { DRAFT_STORAGE_KEY } from './state/useRouteEditor'

vi.mock('./lib/imageFile', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./lib/imageFile')>()),
  readImageFile: vi.fn(),
}))

const photo = (name: string): RouteImage => ({ name, width: 1000, height: 1000, dataUrl: `data:image/png;base64,${btoa(name)}` })
const emptyClimb = () => createEmptyRoute({ id: 'photo-import', image: photo('old.jpg') })

/** Reads in progress, by file name. Each finishes when its function is called. */
const reads = new Map<string, () => void>()
const choosePhoto = (name: string) =>
  fireEvent.change(screen.getByTestId('image-input'), { target: { files: [new File(['x'], name, { type: 'image/jpeg' })] } })
const finishRead = (name: string) => act(async () => reads.get(name)!())
const shownPhoto = () => screen.getByAltText('Wall photo').getAttribute('src')

beforeEach(() => {
  reads.clear()
  vi.mocked(readImageFile)
    .mockReset()
    .mockImplementation((file) => new Promise((resolve) => reads.set(file.name, () => resolve(photo(file.name)))))
})

describe('dropping a file', () => {
  const drop = (file: File) =>
    fireEvent.drop(screen.getByRole('application', { name: 'Hold annotation canvas' }), { dataTransfer: { files: [file] } })

  it('reads a photo that has no type, as the file picker does', async () => {
    render(<App initialRoute={emptyClimb} />)
    drop(new File(['x'], 'IMG_1.HEIC'))
    await finishRead('IMG_1.HEIC')
    expect(shownPhoto()).toBe(photo('IMG_1.HEIC').dataUrl)
  })

  it('treats a .json file without a type as a route, and refuses other types', async () => {
    render(<App initialRoute={emptyClimb} />)
    drop(new File(['{}'], 'route.JSON'))
    expect(await screen.findByRole('dialog', { name: "Couldn't import route" })).toBeInTheDocument()
    drop(new File(['x'], 'notes.txt', { type: 'text/plain' }))
    expect(screen.getByText(/Unsupported file “notes.txt”/)).toBeInTheDocument()
    expect(readImageFile).not.toHaveBeenCalled()
  })
})

describe('replacing the photo of a draft stored without it', () => {
  const original = photo('wall.jpg')
  /** Another photo with the same name, size and encoded length. */
  const replacement: RouteImage = { ...original, dataUrl: `data:image/png;base64,${btoa('WALL.JPG')}` }
  const climb = (id: string): Route => ({
    ...createEmptyRoute({ id, image: original }),
    holds: [createHold({ id: 'h', label: '1', u: 0.5, v: 0.5 })],
  })
  const storeDraft = (route: Route) => localStorage.setItem(DRAFT_STORAGE_KEY, serializeRoute(route, { embedImage: false }))
  const attachReplacement = async () => {
    vi.mocked(readImageFile).mockResolvedValueOnce(replacement)
    choosePhoto('wall.jpg')
    fireEvent.click(await screen.findByRole('button', { name: 'Keep 1 holds' }))
    expect(shownPhoto()).toBe(replacement.dataUrl)
  }
  const storedPhoto = async (id: string) => (await loadClimbPhoto(id))?.dataUrl
  const pause = (ms: number) => act(() => new Promise<void>((resolve) => setTimeout(resolve, ms)))

  it.each([
    ['records which photo it is', true],
    ['is from before that was recorded', false],
  ])('keeps the replacement off the original holds after autosave, undo and reopening, when the draft %s', async (_name, signed) => {
    const id = `replaced-then-undone-${signed}`
    storeDraft(climb(id))
    if (!signed) {
      const draft = JSON.parse(localStorage.getItem(DRAFT_STORAGE_KEY)!) as { image: { signature?: string } }
      delete draft.image.signature
      localStorage.setItem(DRAFT_STORAGE_KEY, JSON.stringify(draft))
    }
    const first = render(<App />)
    await attachReplacement()
    await waitFor(async () => expect(await storedPhoto(id)).toBe(replacement.dataUrl), { timeout: 3000 })

    fireEvent.click(screen.getByRole('button', { name: /Undo/ }))
    await pause(100) // Time to look for the photo again.
    expect(screen.queryByAltText('Wall photo')).not.toBeInTheDocument()
    fireEvent(window, new Event('pagehide'))
    await waitFor(async () => expect(await storedPhoto(id)).toBeUndefined())
    first.unmount()

    render(<App />)
    await pause(100)
    expect(screen.getByText(/Holds \(1\)/)).toBeInTheDocument()
    expect(screen.queryByAltText('Wall photo')).not.toBeInTheDocument()
  })

  it('still brings the original back on undo when it was replaced before it had loaded', async () => {
    const id = 'replaced-while-loading'
    await saveClimb(climb(id))
    storeDraft(climb(id))
    render(<App />)
    await attachReplacement()
    await waitFor(async () => expect(await storedPhoto(id)).toBe(replacement.dataUrl), { timeout: 3000 })

    fireEvent.click(screen.getByRole('button', { name: /Undo/ }))
    expect(shownPhoto()).toBe(original.dataUrl)
    fireEvent.click(screen.getByRole('button', { name: /Redo/ }))
    expect(shownPhoto()).toBe(replacement.dataUrl)
  })
})

describe('changing the climb while a photo is being read', () => {
  it('leaves a climb opened meanwhile as it was', async () => {
    render(<App initialRoute={emptyClimb} />)
    choosePhoto('new.jpg')
    fireEvent.change(screen.getByLabelText('Load sample route'), { target: { value: sampleRoutes[0].id } })
    expect(screen.getByText(/Holds \(12\)/)).toBeInTheDocument()
    const before = shownPhoto()

    await finishRead('new.jpg')
    expect(screen.getByText(/Holds \(12\)/)).toBeInTheDocument()
    expect(shownPhoto()).toBe(before)
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(screen.getByText(/photo was not used/)).toBeInTheDocument()
  })

  it('does not use the photo after a change to the same climb that starts a new revision', async () => {
    render(<App initialRoute={emptyClimb} />)
    choosePhoto('new.jpg')
    fireEvent.change(screen.getByLabelText('Wall angle degrees'), { target: { value: '20' } })
    await finishRead('new.jpg')
    expect(shownPhoto()).toBe(photo('old.jpg').dataUrl)
    expect(screen.getByText(/photo was not used/)).toBeInTheDocument()
  })

  it('asks before replacing the photo under a hold added meanwhile', async () => {
    render(<App initialRoute={emptyClimb} />)
    choosePhoto('new.jpg')
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }))
    fireEvent.click(screen.getByRole('button', { name: '+ Circle' }))
    const canvas = screen.getByRole('application', { name: 'Hold annotation canvas' })
    fireEvent.pointerDown(canvas, { clientX: 400, clientY: 300, button: 0, pointerId: 1 })
    fireEvent.pointerUp(canvas, { clientX: 400, clientY: 300, button: 0, pointerId: 1 })
    expect(screen.getByText(/Holds \(1\)/)).toBeInTheDocument()

    await finishRead('new.jpg')
    expect(screen.getByRole('dialog', { name: 'Use this photo how?' })).toBeInTheDocument()
    expect(screen.getByText(/Holds \(1\)/)).toBeInTheDocument()
  })

  it('uses the photo chosen last, even if an earlier one finishes after it', async () => {
    render(<App initialRoute={emptyClimb} />)
    choosePhoto('slow.jpg')
    choosePhoto('fast.jpg')
    await finishRead('fast.jpg')
    await finishRead('slow.jpg')
    expect(shownPhoto()).toBe(photo('fast.jpg').dataUrl)
  })
})
