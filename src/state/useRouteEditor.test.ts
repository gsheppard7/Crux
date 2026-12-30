import 'fake-indexeddb/auto'
import { act, renderHook, waitFor } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { addHold, clearHolds, createHold, moveHold, newRouteFromPhoto, removeHold, setMeta, setWall } from '../model/route'
import { DEFAULT_CLIMBER } from '../climber/profile'
import { saveClimb } from '../lib/library'
import type { Route, Studio, VideoRef } from '../model/schema'
import { serializeRoute } from '../model/serialize'
import { emptySession } from '../model/session'
import { sampleRoutes } from '../samples/sampleRoutes'
import version2Climb from '../../fixtures/minimal-route-v2.crux.json?raw'
import { DRAFT_STORAGE_KEY, loadDraft, PARKED_PREFIX, parkClimb, parkedClimb, parkedClimbs, useRouteEditor } from './useRouteEditor'

const video: VideoRef = { id: 'v1', name: 'send.mov', type: 'video/quicktime', size: 10, durationS: 3, width: 1080, height: 1920 }
const studio: Studio = { step: 'holds', sizeSet: false, figure: null, postId: null }
const inStudio = (): Route => ({ ...sampleRoutes[0].load(), studio })

describe('stored drafts and parked climbs', () => {
  const old = JSON.parse(version2Climb) as Route
  /** As stored before version 3: the route with its edit stamp beside it. */
  const oldText = JSON.stringify({ ...old, editedAt: 7, ownsSession: true })

  it('opens a version 2 draft with its photo, holds and climber', async () => {
    localStorage.setItem(DRAFT_STORAGE_KEY, oldText)
    expect(loadDraft()).toMatchObject({ ...old, schemaVersion: 3 })
    const { result } = renderHook(() => useRouteEditor())
    expect(result.current.route).toMatchObject({ ...old, schemaVersion: 3 })
    expect(result.current.editedAt).toBe(7)
    await waitFor(() => expect(result.current.draftCheck).toBe('done'))
    expect(result.current.route.studio).toBeUndefined()
  })

  it('opens a version 2 parked climb', () => {
    localStorage.setItem(PARKED_PREFIX + old.id, oldText)
    expect(parkedClimb(old.id)).toMatchObject({ editedAt: 7, route: { ...old, schemaVersion: 3 } })
    expect(parkedClimbs()).toHaveLength(1)
  })

  it('resumes at the same step with the video after the app was closed', () => {
    const first = renderHook(() => useRouteEditor(inStudio))
    act(() => first.result.current.amend((r) => ({ ...r, video, studio: { ...studio, step: 'post' } })))
    act(() => void window.dispatchEvent(new Event('pagehide')))
    first.unmount()

    const { result } = renderHook(() => useRouteEditor())
    expect(result.current.route).toMatchObject({ video, studio: { step: 'post' } })
    // Parked climbs keep them too.
    parkClimb({ route: result.current.route, editedAt: 9 })
    expect(parkedClimb(result.current.route.id)?.route).toMatchObject({ video, studio: { step: 'post' } })
  })

  it('gets the photo of an unsaved draft from another route of the same photo', async () => {
    const image = { name: 'wall.jpg', width: 1000, height: 1500, dataUrl: 'data:image/png;base64,U0hBUkVE' }
    const saved = { ...sampleRoutes[0].load(), id: 'photo-owner', image }
    await saveClimb(saved, { thumbnail: false })
    const second = newRouteFromPhoto(saved)
    localStorage.setItem(DRAFT_STORAGE_KEY, serializeRoute(second, { embedImage: false, keepLocal: true }))

    const { result } = renderHook(() => useRouteEditor())
    expect(result.current.route).toMatchObject({ id: second.id, image: { dataUrl: null } })
    await waitFor(() => expect(result.current.route.image.dataUrl).toBe(image.dataUrl))
  })
})

describe('undo in the studio', () => {
  it('reverses the edit, but not the step, the video or the post', () => {
    const { result } = renderHook(() => useRouteEditor(inStudio))
    const { name } = result.current.route
    act(() => result.current.apply((r) => setMeta(r, { name: 'Edited' })))
    act(() => result.current.amend((r) => ({ ...r, video, studio: { ...studio, step: 'post', postId: 'post_1' } })))
    act(() => result.current.undo())
    expect(result.current.route).toMatchObject({ name, video, studio: { step: 'post', postId: 'post_1' } })
    act(() => result.current.redo())
    expect(result.current.route).toMatchObject({ name: 'Edited', video, studio: { step: 'post', postId: 'post_1' } })
  })

  it('reverses sizing the climber together with the wall scale, and staying at the same scale keeps it set', () => {
    const { result } = renderHook(() => useRouteEditor(inStudio))
    const { metersPerPixel } = result.current.route.wall
    const figure = { u: 0.3, v: 0.9 }
    act(() =>
      result.current.apply((r) => ({
        ...setWall(r, { metersPerPixel: metersPerPixel * 2, scaleSource: 'climber' }),
        studio: { ...studio, step: 'size', sizeSet: true, figure },
      })),
    )
    act(() => result.current.undo())
    expect(result.current.route).toMatchObject({ wall: { metersPerPixel }, studio: { step: 'size', sizeSet: false, figure: null } })
    act(() => result.current.redo())
    expect(result.current.route).toMatchObject({ wall: { scaleSource: 'climber' }, studio: { sizeSet: true, figure } })

    act(() => result.current.apply((r) => setMeta(r, { name: 'Edited' })))
    act(() => result.current.undo())
    expect(result.current.route.studio?.sizeSet).toBe(true)
  })

  it('takes back accepting the size when that did not change the scale', () => {
    const start = (): Route => ({ ...setWall(inStudio(), { scaleSource: 'default' }), studio })
    const { result } = renderHook(() => useRouteEditor(start))
    act(() => result.current.apply((r) => ({ ...setWall(r, { scaleSource: 'climber' }), studio: { ...studio, sizeSet: true } })))
    act(() => result.current.undo())
    expect(result.current.route).toMatchObject({ wall: { scaleSource: 'default' }, studio: { sizeSet: false } })
  })

  it('can change every state at once, without a new undo step', () => {
    const { result } = renderHook(() => useRouteEditor(inStudio))
    act(() => result.current.apply((r) => setMeta(r, { name: 'Edited' })))
    act(() => result.current.apply((r) => setMeta(r, { name: 'Edited twice' })))
    act(() => result.current.undo())
    expect(result.current.states).toHaveLength(3)
    act(() => result.current.amendAll((r) => ({ ...r, video })))
    expect(result.current.states.map((r) => r.video)).toEqual([video, video, video])
    act(() => result.current.undo())
    expect(result.current.canUndo).toBe(false)
  })

  it('gives every state of a climb its latest video when history moves to another climb', () => {
    const { result } = renderHook(() => useRouteEditor(inStudio))
    const first = result.current.route
    act(() => result.current.replace(sampleRoutes[1].load()))
    act(() => result.current.replace({ ...first, name: 'Opened again', video }))
    act(() => result.current.undo())
    expect(result.current.route.video).toBeUndefined()
    act(() => result.current.undo())
    expect(result.current.route).toMatchObject({ id: first.id, name: first.name, video })
  })
})

describe('sessions when history switches climbs', () => {
  it('gives every state of a climb the session it was last left with', () => {
    const { result } = renderHook(() => useRouteEditor(sampleRoutes[0].load))
    const session = (name: string) => emptySession({ ...DEFAULT_CLIMBER, name })
    const first = result.current.route
    const other = { ...sampleRoutes[1].load(), session: session('Ben') }
    act(() => result.current.replace(other, session('Ana')))
    act(() => result.current.replace({ ...first, name: 'Opened again', session: session('Ana') }, other.session))

    // The climber was changed on the second visit, so the first visit's state gets that change too.
    act(() => result.current.undo(session('Ana, stronger')))
    expect(result.current.route.session?.climber.name).toBe('Ben')
    expect(result.current.undoTarget?.id).toBe(first.id)
    act(() => result.current.undo(other.session))
    expect(result.current.route).toMatchObject({ id: first.id, name: first.name, session: { climber: { name: 'Ana, stronger' } } })
    act(() => result.current.redo(session('Ana, stronger')))
    expect(result.current.route.session?.climber.name).toBe('Ben')
  })
})

describe('route revision', () => {
  const setup = () => {
    const { result } = renderHook(() => useRouteEditor(sampleRoutes[0].load))
    const rename = (name: string, ifRevision?: number) => act(() => result.current.apply((r) => setMeta(r, { name }), { ifRevision }))
    return { editor: () => result.current, rename }
  }

  it('changes when an edited copy with the same ID and photo replaces the route, but not on an edit', () => {
    const { editor, rename } = setup()
    const first = editor().revision
    rename('Edited')
    expect(editor().revision).toBe(first)

    const { route } = editor()
    act(() => editor().replace({ ...route, holds: route.holds.slice(1) }))
    const replaced = editor().revision
    expect(replaced).not.toBe(first)

    // Undo brings the earlier route back, so work started on the replacement is out of date.
    act(() => editor().undo())
    expect(editor().route.holds).toHaveLength(route.holds.length)
    expect(editor().revision).not.toBe(replaced)
    expect(editor().revision).not.toBe(first)
  })

  it.each<[string, boolean, (r: Route) => Route]>([
    ['clearing the holds', true, clearHolds],
    ['deleting a hold', true, (r) => removeHold(r, r.holds[0].id)],
    ['the wall angle', true, (r) => setWall(r, { angleDeg: 33 })],
    ['the scale', true, (r) => setWall(r, { metersPerPixel: 0.01 })],
    ['the floor line', true, (r) => setWall(r, { floorV: 0.9 })],
    ['adding a hold', false, (r) => addHold(r, createHold({ u: 0.1, v: 0.1 }))],
    ['moving a hold', false, (r) => moveHold(r, r.holds[0].id, { u: 0.3, v: 0.3 })],
  ])('after %s, whether a pending detection is outdated: %s', (_name, outdated, edit) => {
    const { editor } = setup()
    const { revision } = editor()
    act(() => editor().apply(edit))
    expect(editor().revision !== revision).toBe(outdated)
  })

  it('does not change when a detection is applied, so its summary stays', () => {
    const { editor } = setup()
    const { revision } = editor()
    act(() => editor().apply((r) => setWall(clearHolds(r), { floorV: 0.9 }), { ifRevision: revision }))
    expect(editor().route.holds).toEqual([])
    expect(editor().revision).toBe(revision)
  })

  it('does not change when there is nothing to undo or redo', () => {
    const { editor } = setup()
    const { revision, route } = editor()
    act(() => editor().undo())
    act(() => editor().redo())
    expect(editor().revision).toBe(revision)
    expect(editor().route).toBe(route)
  })

  it('skips an edit meant for an earlier revision', () => {
    const { editor, rename } = setup()
    const { revision, route } = editor()
    act(() => editor().replace({ ...route, name: 'Replacement' }))
    rename('Late', revision)
    expect(editor().route.name).toBe('Replacement')
    rename('Current', editor().revision)
    expect(editor().route.name).toBe('Current')
  })
})
