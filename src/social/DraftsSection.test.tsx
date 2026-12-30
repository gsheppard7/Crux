import 'fake-indexeddb/auto'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { deleteClimb, saveClimb } from '../lib/library'
import { createHold } from '../model/route'
import type { Route, Studio } from '../model/schema'
import { sampleRoutes } from '../samples/sampleRoutes'
import { DraftsSection } from './DraftsSection'

const studio: Studio = { step: 'size', sizeSet: false, figure: null, postId: null }
const climb = (id: string, name: string, extra: Partial<Route> = {}): Route => ({
  ...sampleRoutes[0].load(),
  id,
  name,
  wall: { ...sampleRoutes[0].load().wall, scaleSource: 'default' },
  session: null,
  studio,
  ...extra,
})
const save = (route: Route) => saveClimb(route, { thumbnail: false })
const drafts = () => screen.queryAllByRole('button', { name: /^Open draft / }).map((b) => b.getAttribute('aria-label'))

beforeEach(async () => {
  await new Promise<void>((resolve, reject) => {
    const request = indexedDB.deleteDatabase('crux')
    request.onsuccess = () => resolve()
    request.onerror = () => reject(request.error)
  })
})
afterEach(() => {
  vi.restoreAllMocks()
})

it('lists only climbs that are not posted, with their progress, and opens one', async () => {
  await save(climb('a', 'Pink line'))
  await save(climb('b', 'Posted line', { studio: { ...studio, postId: 'post_1' } }))
  await save(climb('c', 'From before drafts', { studio: undefined }))
  const onOpen = vi.fn()
  render(<DraftsSection onOpen={onOpen} />)
  const row = await screen.findByRole('button', { name: 'Open draft Pink line' })
  expect(drafts()).toEqual(['Open draft Pink line'])
  for (const chip of ['Holds: done', 'Size: not done', 'Beta: not done', 'Video: not done']) {
    expect(within(row).getByRole('img', { name: chip })).toBeInTheDocument()
  }
  expect(within(row).queryByText('Ready to post')).not.toBeInTheDocument()
  fireEvent.click(row)
  expect(onOpen).toHaveBeenCalledExactlyOnceWith('a')
})

it('follows changes made while it is shown, and shows nothing without drafts', async () => {
  const view = render(<DraftsSection onOpen={() => {}} />)
  await save(climb('a', 'Pink line', { holds: [createHold({ u: 0.5, v: 0.5 })] }))
  await waitFor(() => expect(drafts()).toEqual(['Open draft Pink line']))
  await save(climb('a', 'Pink arete'))
  await waitFor(() => expect(drafts()).toEqual(['Open draft Pink arete']))
  await deleteClimb('a')
  await waitFor(() => expect(view.container).toBeEmptyDOMElement())
})

it('says when the drafts cannot be read, and can try again', async () => {
  await save(climb('a', 'Pink line'))
  const open = vi.spyOn(indexedDB, 'open').mockImplementation(() => {
    throw new Error('Broken')
  })
  render(<DraftsSection onOpen={() => {}} />)
  expect(await screen.findByRole('alert')).toHaveTextContent('could not be read')
  open.mockRestore()
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
  expect(await screen.findByRole('button', { name: 'Open draft Pink line' })).toBeInTheDocument()
  expect(screen.queryByRole('alert')).not.toBeInTheDocument()
})
