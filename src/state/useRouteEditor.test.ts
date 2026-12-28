import { act, renderHook } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { addHold, clearHolds, createHold, moveHold, removeHold, setMeta, setWall } from '../model/route'
import { DEFAULT_CLIMBER } from '../climber/profile'
import type { Route } from '../model/schema'
import { emptySession } from '../model/session'
import { sampleRoutes } from '../samples/sampleRoutes'
import { useRouteEditor } from './useRouteEditor'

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
