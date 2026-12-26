import { act, renderHook } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { setMeta } from '../model/route'
import { sampleRoutes } from '../samples/sampleRoutes'
import { useRouteEditor } from './useRouteEditor'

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
