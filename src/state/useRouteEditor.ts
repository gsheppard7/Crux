import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react'
import {
  canRestorePhoto,
  couldBeSamePhoto,
  imageSignature,
  listClimbs,
  loadClimbPhoto,
  loadNewerClimb,
  nextEditStamp,
  omittedPhoto,
  readEditStamp,
  rememberOmittedPhoto,
  saveClimb,
} from '../lib/library'
import type { Route, RouteImage } from '../model/schema'
import { amend, canRedo, canUndo, commit, createHistory, redo, rollback, undo, type History } from '../model/history'
import { createId } from '../model/route'
import { parseRouteObject, serializeRoute } from '../model/serialize'
import { copyAsNewClimb } from '../planner/stamp'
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
  /** For detection results: skip the edit if the revision has changed since. */
  ifRevision?: number
}

/** `leaving` is the open climb's current session, kept in history if the action opens another climb. */
type Action =
  | { type: 'commit'; route: Route; leaving?: Route['session'] }
  | { type: 'apply'; fn: (r: Route) => Route; opts?: CommitOptions }
  | { type: 'amend'; fn: (r: Route) => Route }
  | { type: 'restore-photo'; routeId: string; photo: RouteImage }
  | { type: 'reconcile'; route: Route }
  | { type: 'forget'; routeId: string; fallback: Route }
  | { type: 'cancel'; key: string }
  | { type: 'undo'; leaving?: Route['session'] }
  | { type: 'redo'; leaving?: Route['session'] }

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

/**
 * Replace an outdated draft with the newer saved copy. An edit made while the
 * copy was loading stays reachable with undo.
 */
function reconcile(state: History<Route>, saved: Route): History<Route> {
  if (state.present.id !== saved.id) return state
  return canUndo(state) || canRedo(state) ? commit(state, saved) : createHistory(saved)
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

/**
 * Before history moves to another climb, store the open climb's session in all
 * of its states. The session is not an edit, so whichever state undo or redo
 * returns to must have the latest one.
 */
function leaveClimb(state: History<Route>, to: Route, session: Route['session'] | undefined): History<Route> {
  const { id } = state.present
  if (!session || to.id === id) return state
  const fill = (r: Route): Route => (r.id === id ? { ...r, session } : r)
  return {
    ...state,
    past: state.past.map(fill),
    present: fill(state.present),
    future: state.future.map(fill),
    droppedFuture: state.droppedFuture?.map(fill),
  }
}

function reducer(state: History<Route>, action: Action): History<Route> {
  switch (action.type) {
    case 'commit':
      return commit(leaveClimb(state, action.route, action.leaving), action.route)
    case 'apply':
      return commit(state, action.fn(state.present), action.opts)
    case 'amend':
      return amend(state, action.fn(state.present))
    case 'restore-photo':
      return restorePhoto(state, action.routeId, action.photo)
    case 'reconcile':
      return reconcile(state, action.route)
    case 'forget':
      return forgetRoute(state, action.routeId, action.fallback)
    case 'cancel': {
      const next = rollback(state, action.key)
      return next === state ? state : keepSession(state, next)
    }
    case 'undo': {
      if (!canUndo(state)) return state
      const from = leaveClimb(state, state.past[state.past.length - 1], action.leaving)
      return keepSession(from, undo(from))
    }
    case 'redo': {
      if (!canRedo(state)) return state
      const from = leaveClimb(state, state.future[0], action.leaving)
      return keepSession(from, redo(from))
    }
  }
}

interface EditorState {
  history: History<Route>
  /**
   * Goes up when a detection made earlier no longer fits the route. That is
   * after the whole route is swapped for another state (a load, import, delete,
   * undo or redo), and after an edit named by `outdatesDetection`. The climb ID
   * and photo can be the same before and after.
   */
  revision: number
  /** Edit stamp of the present route. Stored with the draft and the saved climb to tell which is newer. */
  editedAt: number
}

const SWAPS: ReadonlySet<Action['type']> = new Set<Action['type']>(['commit', 'reconcile', 'forget', 'undo', 'redo'])

/**
 * Whether an edit makes a pending detection wrong: it would bring back removed
 * holds, or it used other wall settings. Merging already protects holds the
 * user added or corrected, so those edits do not count.
 */
function outdatesDetection(before: Route, after: Route): boolean {
  const a = before.wall
  const b = after.wall
  if (a.angleDeg !== b.angleDeg || a.metersPerPixel !== b.metersPerPixel || a.floorV !== b.floorV) return true
  if (before.holds === after.holds) return false
  const left = new Set(after.holds.map((h) => h.id))
  return before.holds.some((h) => !left.has(h.id))
}

/** `keep` marks the present route as the newest version, because the user chose it. */
function editorReducer(state: EditorState, action: Action | { type: 'keep' }): EditorState {
  if (action.type === 'keep') return { ...state, editedAt: nextEditStamp() }
  const madeOn = action.type === 'apply' ? action.opts?.ifRevision : undefined
  if (madeOn !== undefined && madeOn !== state.revision) return state
  const history = reducer(state.history, action)
  if (history === state.history) return state
  const before = state.history.present
  const after = history.present
  if (before === after) return { ...state, history }
  // Applying a detection also changes holds and the floor, but that is its own result.
  const outdated = SWAPS.has(action.type) || (action.type === 'apply' && madeOn === undefined && outdatesDetection(before, after))
  return { history, revision: outdated ? state.revision + 1 : state.revision, editedAt: nextEditStamp() }
}

export type DraftStatus = 'saved' | 'saved-without-image' | 'failed' | 'idle'

/** Comparing the opened draft with the saved climb. `failed` lasts until a retry works or the user keeps the draft. */
export type DraftCheck = 'pending' | 'failed' | 'done'

/** IndexedDB can hang without an error. After this long, let the user decide. */
const DRAFT_CHECK_MS = 10_000

/** A route and when it was last edited. */
export interface RouteVersion {
  route: Route
  editedAt: number
}

interface DraftVersion extends RouteVersion {
  /**
   * Set while the draft holds edits made before it was compared with the saved
   * climb. If that climb turns out to be newer, the edits are saved as a separate
   * climb with this ID. It is stored with the draft, so a relaunch that repeats
   * the comparison does not make a second copy.
   */
  conflictId?: string
  /**
   * Edit stamp of those edits, set with `conflictId`. A stored draft's `editedAt`
   * is still the stamp from before them. The separate climb records the revision
   * it was written from, which shows whether it has the latest edits.
   */
  conflictRevision?: number
}

function readDraft(): DraftVersion | null {
  try {
    const text = localStorage.getItem(DRAFT_STORAGE_KEY)
    if (!text) return null
    const raw: unknown = JSON.parse(text)
    const parsed = parseRouteObject(raw)
    if (!parsed.ok) return null
    const { omittedPhoto: signature, editedAt, conflictId, conflictRevision } = raw as Partial<
      Record<'omittedPhoto' | 'editedAt' | 'conflictId' | 'conflictRevision', unknown>
    >
    rememberOmittedPhoto(parsed.route.id, typeof signature === 'string' ? signature : null)
    const version: DraftVersion = { route: parsed.route, editedAt: readEditStamp(editedAt) }
    if (typeof conflictId !== 'string' || !conflictId) return version
    const revision = readEditStamp(conflictRevision)
    // Without a revision, a climb with this ID may lack some of the edits or have
    // later changes. A new ID keeps both.
    return { ...version, conflictId: revision ? conflictId : createId('r'), conflictRevision: revision }
  } catch {
    return null
  }
}

export const loadDraft = (): Route | null => readDraft()?.route ?? null

function clearDraft(routeId: string) {
  try {
    localStorage.removeItem(DRAFT_STORAGE_KEY)
  } catch {
    // Without storage there is no draft.
  }
  rememberOmittedPhoto(routeId, null)
}

/**
 * A draft also holds its edit stamp, its conflict ID and revision if it has them
 * and, without its photo, the signature of the photo it was made on. All are part
 * of the same write as the route, so none can be stored without the others. They
 * are not part of the route format, and `parseRouteObject` drops them.
 */
function draftText({ route, editedAt, conflictId, conflictRevision }: DraftVersion, embedImage: boolean): string {
  const draft = { ...route, editedAt, conflictId, conflictRevision, omittedPhoto: embedImage ? undefined : omittedPhoto(route.id) }
  return serializeRoute(draft, { embedImage })
}

/**
 * Before a newer saved climb replaces the draft, save the draft's unchecked
 * edits as a separate climb. Returns its name, or null if there were none.
 * Rejects if it cannot be written, and then the draft must stay as it is.
 * A climb written from this revision or a later one already holds the edits, and
 * is left alone because the user may have changed it since. One written from an
 * earlier revision lacks the latest edits, so it is written again.
 */
async function keepConflictCopy(open: { current: DraftVersion }, saved: Route): Promise<string | null> {
  for (;;) {
    const { route, conflictId, conflictRevision = 0 } = open.current
    if (!conflictId) return null
    const name = `${route.name.slice(0, 100)} (unsaved edits)`
    const existing = (await listClimbs()).find((c) => c.id === conflictId)
    if (existing?.draftRevision === undefined || existing.draftRevision < conflictRevision) {
      // A draft can lack its photo. The saved climb has it, unless the draft was made on another one.
      const image = !route.image.dataUrl && saved.image.dataUrl && canRestorePhoto(route.id, route.image, saved.image) ? saved.image : route.image
      const copy = { ...copyAsNewClimb({ ...route, image }, conflictId), name }
      // No thumbnail, because the app may be closed at any moment.
      const written = await saveClimb(copy, { editedAt: nextEditStamp(), thumbnail: false, draftRevision: conflictRevision })
      if (!written) throw new Error('The copy was not saved.')
    }
    // Repeat if there was another edit while this one was being written.
    if (open.current.route === route) return name
  }
}

function saveDraft(version: DraftVersion): DraftStatus {
  const { route } = version
  const hasPhoto = Boolean(route.image.dataUrl)
  try {
    localStorage.setItem(DRAFT_STORAGE_KEY, draftText(version, hasPhoto))
    if (hasPhoto) rememberOmittedPhoto(route.id, null)
    return 'saved'
  } catch {
    // Most likely a quota error from a large embedded photo.
    if (hasPhoto) rememberOmittedPhoto(route.id, imageSignature(route.image))
    try {
      localStorage.setItem(DRAFT_STORAGE_KEY, draftText(version, false))
    } catch {
      return 'failed'
    }
    return 'saved-without-image'
  }
}

/** What to open first. A draft may be older than the saved climb, because writing it can fail. */
function openingVersion(initial?: () => Route): DraftVersion & { isDraft: boolean } {
  const draft = initial ? null : readDraft()
  if (draft) return { ...draft, isDraft: true }
  return { route: initial ? initial() : loadDefaultSample(), editedAt: nextEditStamp(), isDraft: false }
}

/**
 * `onNewerCopy` runs when a saved climb newer than the draft has replaced it.
 * `keptAs` names the climb that now holds the draft's unchecked edits, if any.
 */
export function useRouteEditor(initial?: () => Route, onNewerCopy?: (saved: Route, keptAs: string | null) => void) {
  const [opening] = useState(() => openingVersion(initial))
  const [{ history, revision, editedAt }, dispatch] = useReducer(editorReducer, opening, (first) => ({
    history: createHistory(first.route),
    revision: 0,
    editedAt: first.editedAt,
  }))
  const [draftStatus, setDraftStatus] = useState<DraftStatus>('idle')
  const route = history.present

  const [draftCheck, setDraftCheck] = useState<DraftCheck>(opening.isDraft ? 'pending' : 'done')
  const [checkAttempt, setCheckAttempt] = useState(0)
  /** True until the draft has been compared with the saved climb. The library must not be written before that. */
  const reconciling = draftCheck !== 'done'
  // Edits made now are not in a copy kept by an earlier launch, so they get their own ID.
  const [newConflictId] = useState(() => createId('r'))
  const unedited = editedAt === opening.editedAt
  const conflictId = unedited ? opening.conflictId : newConflictId
  const conflictRevision = unedited ? opening.conflictRevision : editedAt
  const open = useRef<DraftVersion>({ route, editedAt, conflictId, conflictRevision })
  useEffect(() => {
    open.current = { route, editedAt, conflictId, conflictRevision }
  }, [route, editedAt, conflictId, conflictRevision])
  useEffect(() => {
    if (!reconciling) return
    let cancelled = false
    // A failed read does not show that the draft is the only copy, so writes stay blocked.
    const fail = () => {
      if (!cancelled) setDraftCheck('failed')
    }
    const timer = window.setTimeout(fail, DRAFT_CHECK_MS)
    loadNewerClimb(opening.route.id, opening.editedAt)
      .then(async (saved) => {
        if (cancelled) return
        if (saved && open.current.route.id === saved.id) {
          // Written before the draft is replaced. If this fails, the draft and the warning stay.
          const keptAs = await keepConflictCopy(open, saved)
          if (cancelled) return
          dispatch({ type: 'reconcile', route: saved })
          onNewerCopy?.(saved, keptAs)
        }
        setDraftCheck('done')
      })
      .catch(fail)
      .finally(() => window.clearTimeout(timer))
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [opening, onNewerCopy, reconciling, checkAttempt])
  const retryDraftCheck = useCallback(() => {
    setDraftCheck('pending')
    setCheckAttempt((n) => n + 1)
  }, [])
  /** Settle a failed check in favor of the open route, which may then replace the saved climb. */
  const keepDraft = useCallback(() => {
    dispatch({ type: 'keep' })
    setDraftCheck('done')
  }, [])

  /** The version not yet written to the draft, or null when the draft is current. */
  const unsaved = useRef<DraftVersion | null>(null)
  const flushDraft = useCallback(() => {
    if (!unsaved.current) return
    const status = saveDraft(unsaved.current)
    if (status !== 'failed') unsaved.current = null
    setDraftStatus(status)
  }, [])
  useEffect(() => {
    // The draft being compared is already stored, and rewriting it could lose its photo.
    if (draftCheck === 'pending' && editedAt === opening.editedAt) return
    // Until the check is done, edits are kept in the draft under its old stamp. A
    // new stamp would make the next launch take it for newer than the saved climb.
    // The conflict ID and revision tell that launch to keep the edits if the saved climb wins.
    unsaved.current = draftCheck === 'done' ? { route, editedAt } : { route, editedAt: opening.editedAt, conflictId, conflictRevision }
    const timer = window.setTimeout(flushDraft, 400)
    return () => window.clearTimeout(timer)
  }, [route, editedAt, conflictId, conflictRevision, draftCheck, opening, flushDraft])
  useEffect(() => onAppHide(flushDraft), [flushDraft])

  // A draft too large for localStorage is stored without its photo. The library may still have it.
  const routeId = route.id
  const photoMissing = !route.image.dataUrl
  useEffect(() => {
    if (!photoMissing || reconciling) return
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
  }, [routeId, photoMissing, reconciling])

  const apply = useCallback((fn: (r: Route) => Route, opts?: CommitOptions) => {
    dispatch({ type: 'apply', fn, opts })
  }, [])
  const amendRoute = useCallback((fn: (r: Route) => Route) => dispatch({ type: 'amend', fn }), [])
  const replace = useCallback((next: Route, leaving?: Route['session']) => dispatch({ type: 'commit', route: next, leaving }), [])
  /** Drop a climb deleted from the library. If it is open, `fallback` replaces it and its draft at once. */
  const forget = useCallback(
    (deletedId: string, fallback: Route) => {
      if (routeId === deletedId) {
        unsaved.current = null
        clearDraft(deletedId)
        setDraftStatus(saveDraft({ route: fallback, editedAt: nextEditStamp() }))
        // The climb the draft was being compared with is gone.
        setDraftCheck('done')
      }
      dispatch({ type: 'forget', routeId: deletedId, fallback })
    },
    [routeId],
  )
  /** Drop the edit made by a cancelled gesture, named by its `coalesceKey`. */
  const cancelEdit = useCallback((key: string) => dispatch({ type: 'cancel', key }), [])
  const doUndo = useCallback((leaving?: Route['session']) => dispatch({ type: 'undo', leaving }), [])
  const doRedo = useCallback((leaving?: Route['session']) => dispatch({ type: 'redo', leaving }), [])

  return useMemo(
    () => ({
      route,
      revision,
      editedAt,
      draftCheck,
      retryDraftCheck,
      keepDraft,
      apply,
      amend: amendRoute,
      replace,
      forget,
      cancelEdit,
      undo: doUndo,
      redo: doRedo,
      canUndo: canUndo(history),
      canRedo: canRedo(history),
      /** The state undo or redo would open. It can belong to another climb. */
      undoTarget: history.past[history.past.length - 1] ?? null,
      redoTarget: history.future[0] ?? null,
      draftStatus,
    }),
    [
      route,
      revision,
      editedAt,
      draftCheck,
      retryDraftCheck,
      keepDraft,
      apply,
      amendRoute,
      replace,
      forget,
      cancelEdit,
      doUndo,
      doRedo,
      history,
      draftStatus,
    ],
  )
}

export type RouteEditor = ReturnType<typeof useRouteEditor>
