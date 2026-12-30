import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react'
import { listClimbs, loadClimbPhoto, loadNewerClimb, nextEditStamp, readEditStamp, saveClimb } from '../lib/library'
import { videoIdInRoute } from '../media/videoRef'
import type { Route, RouteImage } from '../model/schema'
import { amend, canRedo, canUndo, commit, createHistory, redo, rollback, undo, type History } from '../model/history'
import { awaitsPhoto, NO_MATCH, withStoredPhoto } from '../model/photo'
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
  | { type: 'amend-all'; fn: (r: Route) => Route }
  | { type: 'restore-photo'; routeId: string; photo: RouteImage }
  | { type: 'reconcile'; route: Route }
  | { type: 'forget'; routeId: string; fallback: Route }
  | { type: 'cancel'; key: string }
  | { type: 'undo'; leaving?: Route['session'] }
  | { type: 'redo'; leaving?: Route['session'] }

/** Change data the user did not edit in every state, including those undo and redo return to. */
function mapStates(state: History<Route>, fn: (r: Route) => Route): History<Route> {
  return {
    ...state,
    past: state.past.map(fn),
    present: fn(state.present),
    future: state.future.map(fn),
    droppedFuture: state.droppedFuture?.map(fn),
  }
}

/**
 * Put a recovered photo back without touching any edit. Undo and redo states
 * get it too, since the user may have edited while it was loading. Each state
 * knows which photo it is missing, so only those made on this one get it.
 */
function restorePhoto(state: History<Route>, routeId: string, photo: RouteImage): History<Route> {
  return mapStates(state, (r) => {
    const image = r.id === routeId ? withStoredPhoto(r.image, photo) : r.image
    return image === r.image ? r : { ...r, image }
  })
}

/**
 * After a photo is attached where an unidentified one was missing, the climb's
 * stored photo is the new one. The earlier states must not take it for theirs.
 */
function sealUnknownPhotos(before: Route, state: History<Route>): History<Route> {
  const unknown = (r: Route) => r.id === before.id && !r.image.dataUrl && r.image.signature === undefined
  if (!unknown(before) || state.present.id !== before.id || !state.present.image.dataUrl) return state
  return mapStates(state, (r) => (unknown(r) ? { ...r, image: { ...r.image, signature: NO_MATCH } } : r))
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
 * `state` with the parts of `latest`, the same climb, that are not edits: the
 * saved plan and climber, the video, the studio step and the post. An older
 * video may be deleted by now, and undoing an edit must not turn a posted climb
 * back into a draft. Sizing the climber is an edit, so if undo changes the wall
 * scale, or how it was set, whether it was set goes back with it.
 */
function withLatest(state: Route, { session, video, studio, wall }: Route): Route {
  if (!studio) return { ...state, session, video, studio }
  const sameScale = state.wall.metersPerPixel === wall.metersPerPixel && state.wall.scaleSource === wall.scaleSource
  return {
    ...state,
    session,
    video,
    studio: {
      ...studio,
      sizeSet: sameScale ? studio.sizeSet : (state.studio?.sizeSet ?? false),
      figure: (state.studio ?? studio).figure,
    },
  }
}

/**
 * Undo and redo leave alone what is not an edit. A plan that no longer fits the
 * restored route is flagged as stale instead.
 */
function keepSession(from: History<Route>, to: History<Route>): History<Route> {
  if (from.present.id !== to.present.id) return to
  return amend(to, withLatest(to.present, from.present))
}

/**
 * Before history moves to another climb, store what is not an edit in all of
 * the open climb's states, because undo or redo can return to any of them.
 */
function leaveClimb(state: History<Route>, to: Route, session: Route['session'] | undefined): History<Route> {
  const { present } = state
  if (to.id === present.id) return state
  const latest = { ...present, session: session ?? present.session }
  return mapStates(state, (r) => (r.id === present.id ? withLatest(r, latest) : r))
}

function reducer(state: History<Route>, action: Action): History<Route> {
  switch (action.type) {
    case 'commit':
      return commit(leaveClimb(state, action.route, action.leaving), action.route)
    case 'apply':
      return sealUnknownPhotos(state.present, commit(state, action.fn(state.present), action.opts))
    case 'amend':
      return amend(state, action.fn(state.present))
    case 'amend-all':
      return mapStates(state, action.fn)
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

interface StoredVersion extends DraftVersion {
  /** The session is the one the climb had at this edit. Older drafts could hold an earlier one. */
  ownsSession: boolean
}

function readVersion(key: string): StoredVersion | null {
  try {
    const text = localStorage.getItem(key)
    if (!text) return null
    const raw: unknown = JSON.parse(text)
    const parsed = parseRouteObject(raw)
    if (!parsed.ok) return null
    const { omittedPhoto, ownsSession, editedAt, conflictId, conflictRevision } = raw as Partial<
      Record<'omittedPhoto' | 'ownsSession' | 'editedAt' | 'conflictId' | 'conflictRevision', unknown>
    >
    let { route } = parsed
    // Earlier drafts kept the signature beside the route.
    if (typeof omittedPhoto === 'string' && !route.image.dataUrl) {
      route = { ...route, image: { ...route.image, signature: route.image.signature ?? omittedPhoto } }
    }
    const version: StoredVersion = { route, editedAt: readEditStamp(editedAt), ownsSession: ownsSession === true }
    if (typeof conflictId !== 'string' || !conflictId) return version
    const revision = readEditStamp(conflictRevision)
    // Without a revision, a climb with this ID may lack some of the edits or have
    // later changes. A new ID keeps both.
    return { ...version, conflictId: revision ? conflictId : createId('r'), conflictRevision: revision }
  } catch {
    return null
  }
}

export const loadDraft = (): Route | null => readVersion(DRAFT_STORAGE_KEY)?.route ?? null

function removeStored(key: string) {
  try {
    localStorage.removeItem(key)
  } catch {
    // Without storage there is nothing to remove.
  }
}

/**
 * There is one draft, for the open climb. A climb that is left before the
 * library has confirmed its latest version is parked under its own key until it
 * does, so the next climb's draft does not replace the only stored copy.
 */
export const PARKED_PREFIX = 'crux:unsaved:v1:'

export const parkClimb = (version: RouteVersion): DraftStatus => writeVersion(PARKED_PREFIX + version.route.id, version)
export const unparkClimb = (routeId: string) => removeStored(PARKED_PREFIX + routeId)
export const parkedClimb = (routeId: string): RouteVersion | null => readVersion(PARKED_PREFIX + routeId)

export function parkedClimbs(): RouteVersion[] {
  try {
    const keys = Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i) ?? '')
    return keys.filter((key) => key.startsWith(PARKED_PREFIX)).flatMap((key) => readVersion(key) ?? [])
  } catch {
    return []
  }
}

/** The IDs of the videos that the draft and the parked climbs refer to. Throws if any of them cannot be read. */
export function storedVideoIds(): string[] {
  const keys = Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i) ?? '')
  return keys.filter((key) => key === DRAFT_STORAGE_KEY || key.startsWith(PARKED_PREFIX)).flatMap((key) => videoIdInRoute(localStorage.getItem(key)) ?? [])
}

/** The draft to open. If the app closed just after leaving this climb, the parked version is newer. */
function openingDraft(): StoredVersion | null {
  const draft = readVersion(DRAFT_STORAGE_KEY)
  if (!draft) return null
  const parked = readVersion(PARKED_PREFIX + draft.route.id)
  if (!parked || parked.editedAt <= draft.editedAt) return draft
  // Only one of the two may have had room for the photo.
  return { ...parked, route: { ...parked.route, image: withStoredPhoto(parked.route.image, draft.route.image) } }
}

/** The climber and avatar color of the draft that will open, or null if it does not say. */
export function loadDraftSession(): Route['session'] {
  const draft = openingDraft()
  return draft?.ownsSession ? draft.route.session : null
}

/**
 * A stored version also holds its edit stamp and, if it has them, its conflict
 * ID and revision. They are part of the same write as the route, so none can be
 * stored without the others. They are not part of the route format, and
 * `parseRouteObject` drops them.
 */
function versionText({ route, editedAt, conflictId, conflictRevision }: DraftVersion, embedImage: boolean): string {
  const stored = { ...route, editedAt, conflictId, conflictRevision, ownsSession: route.session ? true : undefined }
  return serializeRoute(stored, { embedImage, keepLocal: true })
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
      const image = withStoredPhoto(route.image, saved.image)
      const copy = { ...copyAsNewClimb({ ...route, image }, conflictId), name }
      // No thumbnail, because the app may be closed at any moment.
      const written = await saveClimb(copy, { editedAt: nextEditStamp(), thumbnail: false, draftRevision: conflictRevision })
      if (!written) throw new Error('The copy was not saved.')
    }
    // Repeat if there was another edit while this one was being written.
    if (open.current.route === route) return name
  }
}

function writeVersion(key: string, version: DraftVersion): DraftStatus {
  try {
    localStorage.setItem(key, versionText(version, true))
    return 'saved'
  } catch {
    // Never replace an existing parked copy with a partial version.
    if (key !== DRAFT_STORAGE_KEY) return 'failed'
    // Most likely a quota error from a large embedded photo.
    try {
      localStorage.setItem(key, versionText(version, false))
    } catch {
      return 'failed'
    }
    return 'saved-without-image'
  }
}

const saveDraft = (version: DraftVersion): DraftStatus => writeVersion(DRAFT_STORAGE_KEY, version)

/** What to open first. A draft may be older than the saved climb, because writing it can fail. */
function openingVersion(initial?: () => Route, fallback = loadDefaultSample): DraftVersion & { isDraft: boolean } {
  const draft = initial ? null : openingDraft()
  if (draft) return { ...draft, isDraft: true }
  return { route: initial ? initial() : fallback(), editedAt: nextEditStamp(), isDraft: false }
}

/**
 * `onNewerCopy` runs when a saved climb newer than the draft has replaced it.
 * `keptAs` names the climb that now holds the draft's unchecked edits, if any.
 * `withSession` adds the current climber and avatar color, so every stored
 * version has the session that belongs to it.
 */
export function useRouteEditor(
  initial?: () => Route,
  onNewerCopy?: (saved: Route, keptAs: string | null) => void,
  withSession?: (route: Route) => Route,
  fallback?: () => Route,
) {
  const [opening] = useState(() => openingVersion(initial, fallback))
  const [{ history, revision, editedAt }, dispatch] = useReducer(editorReducer, opening, (first) => ({
    history: createHistory(first.route),
    revision: 0,
    editedAt: first.editedAt,
  }))
  const [draftStatus, setDraftStatus] = useState<DraftStatus>('idle')
  const route = history.present
  /** The open route as it is stored, in the draft and in the library. */
  const routeForSave = useMemo(() => (withSession ? withSession(route) : route), [withSession, route])

  const [draftCheck, setDraftCheck] = useState<DraftCheck>(opening.isDraft ? 'pending' : 'done')
  const [checkAttempt, setCheckAttempt] = useState(0)
  /** True until the draft has been compared with the saved climb. The library must not be written before that. */
  const reconciling = draftCheck !== 'done'
  // Edits made now are not in a copy kept by an earlier launch, so they get their own ID.
  const [newConflictId] = useState(() => createId('r'))
  const unedited = editedAt === opening.editedAt
  const conflictId = unedited ? opening.conflictId : newConflictId
  const conflictRevision = unedited ? opening.conflictRevision : editedAt
  const open = useRef<DraftVersion>({ route: routeForSave, editedAt, conflictId, conflictRevision })
  useEffect(() => {
    open.current = { route: routeForSave, editedAt, conflictId, conflictRevision }
  }, [routeForSave, editedAt, conflictId, conflictRevision])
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
    unsaved.current =
      draftCheck === 'done'
        ? { route: routeForSave, editedAt }
        : { route: routeForSave, editedAt: opening.editedAt, conflictId, conflictRevision }
    const timer = window.setTimeout(flushDraft, 400)
    return () => window.clearTimeout(timer)
  }, [routeForSave, editedAt, conflictId, conflictRevision, draftCheck, opening, flushDraft])
  useEffect(() => onAppHide(flushDraft), [flushDraft])

  // A draft too large for localStorage is stored without its photo. The library may still have it.
  const routeId = route.id
  // Undo states count too. Attaching another photo must not stop the original from loading,
  // because the next save replaces it in the library.
  const missing = [route, ...history.past, ...history.future].find((r) => r.id === routeId && awaitsPhoto(r.image))
  const photoMissing = missing !== undefined
  // Finds the photo even if this route is not in the library, as long as another route of the photo is.
  const missingSignature = missing?.image.signature
  useEffect(() => {
    if (!photoMissing || reconciling) return
    let cancelled = false
    loadClimbPhoto(routeId, missingSignature)
      .then((photo) => {
        // The reducer checks it against the photo each state is missing.
        if (photo && !cancelled) dispatch({ type: 'restore-photo', routeId, photo })
      })
      .catch(() => {
        // The canvas already says the photo is missing and how to attach it.
      })
    return () => {
      cancelled = true
    }
  }, [routeId, photoMissing, missingSignature, reconciling])

  const apply = useCallback((fn: (r: Route) => Route, opts?: CommitOptions) => {
    dispatch({ type: 'apply', fn, opts })
  }, [])
  const amendRoute = useCallback((fn: (r: Route) => Route) => dispatch({ type: 'amend', fn }), [])
  /** As `amend`, but also in every state that undo and redo return to. `fn` gets the states of other climbs too. */
  const amendAll = useCallback((fn: (r: Route) => Route) => dispatch({ type: 'amend-all', fn }), [])
  const replace = useCallback((next: Route, leaving?: Route['session']) => dispatch({ type: 'commit', route: next, leaving }), [])
  /** Drop a climb deleted from the library. If it is open, `fallback` replaces it and its draft at once. */
  const forget = useCallback(
    (deletedId: string, fallback: Route) => {
      if (routeId === deletedId) {
        unsaved.current = null
        removeStored(DRAFT_STORAGE_KEY)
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
      routeForSave,
      revision,
      editedAt,
      draftCheck,
      retryDraftCheck,
      keepDraft,
      apply,
      amend: amendRoute,
      amendAll,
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
      /** Everything undo, redo or a cancelled gesture can bring back, and the open route. */
      states: [...history.past, history.present, ...history.future, ...(history.droppedFuture ?? [])],
      draftStatus,
    }),
    [
      route,
      routeForSave,
      revision,
      editedAt,
      draftCheck,
      retryDraftCheck,
      keepDraft,
      apply,
      amendRoute,
      amendAll,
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
