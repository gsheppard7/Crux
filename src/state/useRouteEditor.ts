import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react'
import { canRestorePhoto, couldBeSamePhoto, forgetOmittedPhoto, loadClimbPhoto, rememberOmittedPhoto } from '../lib/library'
import type { Route, RouteImage } from '../model/schema'
import { amend, canRedo, canUndo, commit, createHistory, redo, rollback, undo, type History } from '../model/history'
import { parseRouteJson, serializeRoute } from '../model/serialize'
import { loadDefaultSample } from '../samples/sampleRoutes'

export const DRAFT_STORAGE_KEY = 'crux:draft:v1'

/**
 * Run `fn` when the app is hidden or the page goes away. iOS may stop the app
 * soon after, so asynchronous work started here is not guaranteed to finish.
 */
export function onAppHide(fn: () => void): () => void {
  const onVisibility = () => {
    if (document.visibilityState === 'hidden') fn()
  }
  document.addEventListener('visibilitychange', onVisibility)
  window.addEventListener('pagehide', fn)
  return () => {
    document.removeEventListener('visibilitychange', onVisibility)
    window.removeEventListener('pagehide', fn)
  }
}

export interface CommitOptions {
  coalesceKey?: string
  sticky?: boolean
}

type Action =
  | { type: 'commit'; route: Route; opts?: CommitOptions }
  | { type: 'apply'; fn: (r: Route) => Route; opts?: CommitOptions }
  | { type: 'amend'; fn: (r: Route) => Route }
  | { type: 'restore-photo'; routeId: string; photo: RouteImage }
  | { type: 'forget'; routeId: string; fallback: Route }
  | { type: 'cancel'; key: string }
  | { type: 'undo' }
  | { type: 'redo' }

/**
 * Put a recovered photo back without touching any edit. Undo and redo states
 * get it too, since the user may have edited while it was loading.
 */
function restorePhoto(state: History<Route>, routeId: string, photo: RouteImage): History<Route> {
  const fill = (r: Route): Route =>
    r.id === routeId && !r.image.dataUrl && couldBeSamePhoto(r.image, photo) ? { ...r, image: photo } : r
  return {
    ...state,
    past: state.past.map(fill),
    present: fill(state.present),
    future: state.future.map(fill),
    droppedFuture: state.droppedFuture?.map(fill),
  }
}

/** Remove a deleted climb from the editor and from undo and redo, so neither can bring it back. */
function forgetRoute(state: History<Route>, routeId: string, fallback: Route): History<Route> {
  if (state.present.id === routeId) return createHistory(fallback)
  const keep = (r: Route) => r.id !== routeId
  return {
    ...state,
    past: state.past.filter(keep),
    future: state.future.filter(keep),
    droppedFuture: state.droppedFuture?.filter(keep),
  }
}

/**
 * The saved plan and climber are not edits, so undo and redo leave them alone.
 * A plan that no longer fits the restored route is flagged as stale instead.
 */
function keepSession(from: History<Route>, to: History<Route>): History<Route> {
  if (from.present.id !== to.present.id) return to
  return amend(to, { ...to.present, session: from.present.session })
}

function reducer(state: History<Route>, action: Action): History<Route> {
  switch (action.type) {
    case 'commit':
      return commit(state, action.route, action.opts)
    case 'apply':
      return commit(state, action.fn(state.present), action.opts)
    case 'amend':
      return amend(state, action.fn(state.present))
    case 'restore-photo':
      return restorePhoto(state, action.routeId, action.photo)
    case 'forget':
      return forgetRoute(state, action.routeId, action.fallback)
    case 'cancel': {
      const next = rollback(state, action.key)
      return next === state ? state : keepSession(state, next)
    }
    case 'undo':
      return keepSession(state, undo(state))
    case 'redo':
      return keepSession(state, redo(state))
  }
}

export type DraftStatus = 'saved' | 'saved-without-image' | 'failed' | 'idle'

export function loadDraft(storage: Storage | undefined = globalThis.localStorage): Route | null {
  try {
    const text = storage?.getItem(DRAFT_STORAGE_KEY)
    if (!text) return null
    const parsed = parseRouteJson(text)
    return parsed.ok ? parsed.route : null
  } catch {
    return null
  }
}

function clearDraft() {
  try {
    localStorage.removeItem(DRAFT_STORAGE_KEY)
  } catch {
    // Without storage there is no draft.
  }
  forgetOmittedPhoto()
}

function saveDraft(route: Route): DraftStatus {
  try {
    localStorage.setItem(DRAFT_STORAGE_KEY, serializeRoute(route))
    if (route.image.dataUrl) forgetOmittedPhoto()
    return 'saved'
  } catch {
    // Most likely a quota error from a large embedded photo.
    try {
      localStorage.setItem(DRAFT_STORAGE_KEY, serializeRoute(route, { embedImage: false }))
    } catch {
      return 'failed'
    }
    if (route.image.dataUrl) rememberOmittedPhoto(route.id, route.image)
    return 'saved-without-image'
  }
}

export function useRouteEditor(initial?: () => Route) {
  const [history, dispatch] = useReducer(reducer, undefined, () =>
    createHistory(initial ? initial() : (loadDraft() ?? loadDefaultSample())),
  )
  const [draftStatus, setDraftStatus] = useState<DraftStatus>('idle')
  const route = history.present

  /** The route not yet written to the draft, or null when the draft is current. */
  const unsaved = useRef<Route | null>(null)
  const flushDraft = useCallback(() => {
    if (!unsaved.current) return
    const status = saveDraft(unsaved.current)
    if (status !== 'failed') unsaved.current = null
    setDraftStatus(status)
  }, [])
  useEffect(() => {
    unsaved.current = route
    const timer = window.setTimeout(flushDraft, 400)
    return () => window.clearTimeout(timer)
  }, [route, flushDraft])
  useEffect(() => onAppHide(flushDraft), [flushDraft])

  // A draft too large for localStorage is stored without its photo. The library may still have it.
  const routeId = route.id
  const photoMissing = !route.image.dataUrl
  useEffect(() => {
    if (!photoMissing) return
    let cancelled = false
    loadClimbPhoto(routeId)
      .then((photo) => {
        // The reducer checks the name and size of each state; this checks the remembered photo.
        if (photo && !cancelled && canRestorePhoto(routeId, photo, photo)) dispatch({ type: 'restore-photo', routeId, photo })
      })
      .catch(() => {
        // The canvas already says the photo is missing and how to attach it.
      })
    return () => {
      cancelled = true
    }
  }, [routeId, photoMissing])

  const apply = useCallback((fn: (r: Route) => Route, opts?: CommitOptions) => {
    dispatch({ type: 'apply', fn, opts })
  }, [])
  const amendRoute = useCallback((fn: (r: Route) => Route) => dispatch({ type: 'amend', fn }), [])
  const replace = useCallback((next: Route) => dispatch({ type: 'commit', route: next }), [])
  /** Drop a climb deleted from the library. If it is open, `fallback` replaces it and its draft at once. */
  const forget = useCallback(
    (deletedId: string, fallback: Route) => {
      if (routeId === deletedId) {
        unsaved.current = null
        clearDraft()
        setDraftStatus(saveDraft(fallback))
      }
      dispatch({ type: 'forget', routeId: deletedId, fallback })
    },
    [routeId],
  )
  /** Drop the edit made by a cancelled gesture, named by its `coalesceKey`. */
  const cancelEdit = useCallback((key: string) => dispatch({ type: 'cancel', key }), [])
  const doUndo = useCallback(() => dispatch({ type: 'undo' }), [])
  const doRedo = useCallback(() => dispatch({ type: 'redo' }), [])

  return useMemo(
    () => ({
      route,
      apply,
      amend: amendRoute,
      replace,
      forget,
      cancelEdit,
      undo: doUndo,
      redo: doRedo,
      canUndo: canUndo(history),
      canRedo: canRedo(history),
      draftStatus,
    }),
    [route, apply, amendRoute, replace, forget, cancelEdit, doUndo, doRedo, history, draftStatus],
  )
}

export type RouteEditor = ReturnType<typeof useRouteEditor>
