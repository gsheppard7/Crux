import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { listClimbs, type ClimbMeta } from '../lib/library'
import { LibraryModal } from './LibraryModal'

vi.mock('../lib/library', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/library')>()),
  listClimbs: vi.fn(),
}))

const THUMB = 'data:image/jpeg;base64,VEhVTUI='
const climb = (id: string, more: Partial<ClimbMeta> = {}): ClimbMeta => ({
  id,
  name: id,
  grade: '',
  updatedAt: new Date().toISOString(),
  holdCount: 8,
  angleDeg: 20,
  thumbDataUrl: null,
  imageSignature: 'wall',
  ...more,
})
const started = { holds: true, size: true, beta: false, video: false, ready: false }

const props = { onClose: vi.fn(), onOpenClimb: vi.fn(), onLoadSample: vi.fn(), onDelete: vi.fn() }
const list = (name: string) => screen.findByRole('list', { name })
const rowsOf = async (name: string) => within(await list(name)).getAllByRole('listitem')

beforeEach(() => {
  for (const fn of Object.values(props)) fn.mockReset()
  props.onOpenClimb.mockResolvedValue(undefined)
  vi.mocked(listClimbs)
    .mockReset()
    .mockResolvedValue([
      climb('Pink arete', { step: 'beta', postId: null, thumbDataUrl: THUMB, progress: started }),
      climb('Almost there', { step: 'post', postId: null, progress: { ...started, beta: true, ready: true } }),
      climb('Posted slab', { step: 'post', postId: 'post_1', progress: { ...started, beta: true, ready: true } }),
      climb('From an older version'),
    ])
})
afterEach(() => void Reflect.deleteProperty(Element.prototype, 'scrollIntoView'))

describe('LibraryModal', () => {
  it('shows unposted studio work under Drafts, and posted and older climbs under Climbs', async () => {
    render(<LibraryModal open {...props} />)
    expect((await rowsOf('Drafts')).map((li) => li.textContent)).toEqual([
      expect.stringContaining('Pink arete'),
      expect.stringContaining('Almost there'),
    ])
    expect((await rowsOf('Saved climbs')).map((li) => li.textContent)).toEqual([
      expect.stringContaining('Posted slab'),
      expect.stringContaining('From an older version'),
    ])
    expect((await rowsOf('Sample routes')).length).toBeGreaterThan(0)
    expect(screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent)).toEqual(['Drafts', 'Climbs', 'Samples'])
  })

  it('shows the thumbnail and what is done on a draft', async () => {
    render(<LibraryModal open {...props} />)
    const [first, second] = await rowsOf('Drafts')
    expect(first.querySelector('img')).toHaveAttribute('src', THUMB)
    const chips = within(first).getByRole('group', { name: 'Progress' })
    expect(within(chips).getAllByRole('img').map((chip) => chip.getAttribute('aria-label'))).toEqual([
      'Holds: done',
      'Size: done',
      'Beta: not done',
      'Video: not done',
    ])
    expect(within(first).queryByText('Ready to post')).not.toBeInTheDocument()
    expect(within(second).getByText('Ready to post')).toBeInTheDocument()
  })

  it('opens and deletes a draft like a climb', async () => {
    render(<LibraryModal open {...props} />)
    const [first, second] = await rowsOf('Drafts')
    fireEvent.click(within(second).getByRole('button', { name: 'Delete' }))
    await waitFor(() => expect(screen.queryByText('Almost there')).not.toBeInTheDocument())
    expect(props.onDelete).toHaveBeenCalledWith('Almost there')

    fireEvent.click(within(first).getByRole('button', { name: 'Open' }))
    await waitFor(() => expect(props.onClose).toHaveBeenCalled())
    expect(props.onOpenClimb).toHaveBeenCalledWith('Pink arete')
  })

  it('keeps a draft in the list and says why when it cannot be opened', async () => {
    props.onOpenClimb.mockRejectedValue(new Error('Storage is busy'))
    render(<LibraryModal open {...props} />)
    const [first] = await rowsOf('Drafts')
    fireEvent.click(within(first).getByRole('button', { name: 'Open' }))
    expect(await screen.findByText('Storage is busy')).toBeInTheDocument()
    expect(props.onClose).not.toHaveBeenCalled()
    expect(first).toBeInTheDocument()
  })

  it('scrolls to the requested section once the lists are there', async () => {
    const scrolled: string[] = []
    Object.defineProperty(Element.prototype, 'scrollIntoView', {
      configurable: true,
      value: function (this: Element) {
        scrolled.push(this.querySelector('h3')?.textContent ?? '')
      },
    })
    const { rerender } = render(<LibraryModal open {...props} />)
    await list('Drafts')
    expect(scrolled).toEqual([])
    rerender(<LibraryModal open={false} {...props} />)
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    rerender(<LibraryModal open {...props} initialSection="climbs" />)
    await waitFor(() => expect(scrolled).toEqual(['Climbs']))
  })

  it('explains empty lists only after reading the library, and still offers samples if that fails', async () => {
    vi.mocked(listClimbs).mockResolvedValueOnce([])
    const first = render(<LibraryModal open {...props} />)
    expect(screen.queryByText(/No drafts/)).not.toBeInTheDocument()
    expect(await screen.findByText(/No drafts/)).toBeInTheDocument()
    expect(screen.getByText(/No saved climbs yet/)).toBeInTheDocument()
    first.unmount()

    vi.mocked(listClimbs).mockRejectedValueOnce(new Error('Crux is open in another tab'))
    render(<LibraryModal open {...props} />)
    expect(await screen.findByText('Crux is open in another tab')).toBeInTheDocument()
    expect(screen.queryByText(/No drafts/)).not.toBeInTheDocument()
    expect(screen.getByRole('list', { name: 'Sample routes' })).toBeInTheDocument()
  })
})
