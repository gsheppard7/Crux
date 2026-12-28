import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen } from '@testing-library/react'
import App from './App'
import { readImageFile } from './lib/imageFile'
import { createEmptyRoute } from './model/route'
import type { RouteImage } from './model/schema'
import { sampleRoutes } from './samples/sampleRoutes'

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
