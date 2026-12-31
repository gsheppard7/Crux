import { useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState, type Ref } from 'react'
import type { Hold, Route, RouteImage, Studio, StudioStep } from './model/schema'
import { fitView, type Normalized, type ViewState } from './model/coords'
import {
  aspectRatioMismatch,
  clearHolds,
  createEmptyRoute,
  createHold,
  getHold,
  mergeDetected,
  duplicateHold,
  newRouteFromPhoto,
  removeHold,
  replaceImage,
  toggleFinish,
  toggleInRoute,
  toggleStart,
  moveHold,
  updateHold,
  validateRoute,
  setMeta,
  setSession,
} from './model/route'
import { photoSignature } from './model/photo'
import { sessionFromParts } from './model/session'
import { copyAsNewClimb, duplicateRoute } from './planner/stamp'
import type { PlanResult } from './planner/types'
import { parseRouteJson, routeFileName, serializeRoute } from './model/serialize'
import { openSample, sampleRoutes } from './samples/sampleRoutes'
import {
  loadDraftSession,
  onAppHide,
  parkClimb,
  parkedClimb,
  parkedClimbs,
  unparkClimb,
  useRouteEditor,
  type RouteVersion,
} from './state/useRouteEditor'
import { downloadText, mayBeImage, readImageFile } from './lib/imageFile'
import { bodyDims, loadClimber, saveClimber, type ClimberProfile } from './climber/profile'
import {
  deleteClimb,
  draftProgress,
  listRoutesForPhoto,
  loadClimb,
  nextEditStamp,
  onLibraryChange,
  saveClimb,
  savedEditStamp,
  type SaveOptions,
} from './lib/library'
import { cleanUpVideos, dropVideo, protectVideos } from './media/videoCleanup'
import { VideoPicker } from './media/VideoPicker'
import type { VideoRef } from './media/videoRef'
import type { Rgb } from './integration/holdColor'
import {
  addTappedHold,
  chooseColorRoute,
  circleAt,
  holdsOfColor,
  reviewStep,
  segmentTap,
  shapeTappedHold,
  type HoldReview,
} from './integration/holdTools'
import { EditorCanvas, type CanvasFigure, type Tool } from './components/EditorCanvas'
import { Kbd } from './components/HoldInspector'
import type { BetaPlayback } from './components/BetaPanel'
import { ClimberModal } from './components/ClimberModal'
import { LibraryModal } from './components/LibraryModal'
import type { DetectionMeta } from './components/DetectPanel'
import { AvatarOverlay } from './components/AvatarOverlay'
import { Modal } from './components/Modal'
import { Button, MenuItem } from './components/form'
import { PhoneHeader } from './components/PhoneShell'
import { usePhotoScan, type ScanStatus } from './integration/usePhotoScan'
import { BetaStep } from './studio/BetaStep'
import { applyFigureScale, figureOf, placeFigure } from './studio/climberScale'
import { HoldsStep } from './studio/HoldsStep'
import { SHEET_MAX_HEIGHT, STUDIO_VARS } from './studio/layout'
import { MoreSheet } from './studio/MoreSheet'
import { PostStep } from './studio/PostStep'
import { RouteChip, RouteSwitcher, type PhotoRoute } from './studio/RouteSwitcher'
import { SizeStep } from './studio/SizeStep'
import { StepTabs } from './studio/StudioSteps'
import { loadAvatarColor, saveAvatarColor } from './ui/avatarTheme'
import { PHONE_QUERY, useMediaQuery } from './ui/useMediaQuery'
import './components/studio.css'

type Toast = { message: string; tone: 'ok' | 'warn' | 'error' }

const isTypingTarget = (t: EventTarget | null) =>
  t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))

/** What is left open after deleting the open climb. An empty photo name marks it as never having had one. */
const blankRoute = () => createEmptyRoute({ image: { name: '', width: 1200, height: 1600, dataUrl: null } })
/**
 * Looks like `blankRoute()` with nothing added, so it must not be added to the
 * library. A saved climb can look the same after its last hold is removed, and
 * that change must be saved. Only the library can tell the two apart.
 */
const looksUntouched = (r: Route) =>
  r.image.name === '' &&
  !r.image.dataUrl &&
  r.holds.length === 0 &&
  r.name === 'Untitled route' &&
  r.grade === '' &&
  r.notes === '' &&
  r.footRule === 'open' &&
  r.wall.angleDeg === 0 &&
  r.wall.scaleSource === 'default' &&
  r.wall.floorV === null

const baseName = (name: string) => name.replace(/\.[^.]+$/, '') || 'Untitled route'

/** A climb that starts from a photo is a draft, at the first step. */
const NEW_STUDIO: Studio = { step: 'holds', sizeSet: false, figure: null, postId: null }
/** Its other holds stay on the photo, so only holds in the route count for the feet. */
const startedFromPhoto = (r: Route): Route => ({ ...r, footRule: 'route-only', studio: NEW_STUDIO })

const countOf = (n: number, thing: string) => `${n} ${thing}${n === 1 ? '' : 's'}`

/** The short status over the photo in the Holds step. */
function holdsStatus(route: Route, scan: ScanStatus, problems: number): { title: string; detail: string } {
  if (scan === 'scanning') return { title: 'Finding holds…', detail: 'Looking for the route in your photo.' }
  if (scan === 'none') return { title: 'No route found', detail: 'Tap the holds to add them, or choose a color and detect again.' }
  if (scan === 'failed') return { title: 'Scan failed', detail: 'Tap Detect again, or tap the holds to add them.' }
  if (route.holds.length === 0) {
    return route.image.dataUrl
      ? { title: 'No holds yet', detail: 'Tap the holds to add them, or tap Detect again.' }
      : { title: 'Start a climb', detail: 'Choose a wall photo to find its holds automatically.' }
  }
  const title = `${countOf(route.holds.filter((h) => h.inRoute).length, 'hold')} on route`
  if (!route.image.dataUrl) return { title, detail: 'The wall photo is missing. Choose it to see the holds in place.' }
  if (scan === 'choices') return { title, detail: 'Best match selected. Tap Color to change routes.' }
  if (problems > 0) return { title, detail: `Tap a hold to change it. ${countOf(problems, 'thing')} to check under ⋯` }
  return { title, detail: 'Tap a hold to take it out or put it in.' }
}

function sizeStatus(route: Route, ready: boolean): { title: string; detail: string } {
  if (!ready) return { title: 'No photo yet', detail: 'Choose one in Holds first.' }
  const { scaleSource } = route.wall
  if (scaleSource !== 'default' && scaleSource !== 'climber') return { title: 'Wall size is set', detail: 'Check that the climber looks right.' }
  return { title: 'How tall are you here?', detail: 'Drag the climber to the wall. Pinch it until the size looks right.' }
}

/** The route with this climber and avatar color, keeping its plan. */
const sessionWith = (r: Route, climber: ClimberProfile, avatarColor: string): Route =>
  setSession(
    r,
    sessionFromParts(climber, avatarColor, (r.session?.plan as PlanResult | null) ?? null, r.session?.betaIndex ?? 0, r.session?.stamp ?? ''),
  )

/** A climb from the library, or its parked version if the library does not have that yet. */
async function loadLatestClimb(id: string): Promise<Route> {
  const parked = parkedClimb(id)
  if (parked && parked.editedAt > ((await savedEditStamp(id)) ?? -1)) return parked.route
  return loadClimb(id)
}

/** What the post composer can change in the climb it was opened for. */
export interface PostActions {
  /** Keep the video chosen in the composer with the climb. */
  saveVideo: (video: VideoRef | null) => void
  /** The climb has a post now, so it is no longer a draft. */
  markPosted: (postId: string) => void
}

/** What the rest of the app can ask of the studio. */
export interface StudioHandle {
  /** Open a saved climb at the step where it was left. A failure is shown in the studio, so this never rejects. */
  openClimb: (id: string) => Promise<void>
}

/** A second touch this soon after adding a hold is a double tap, not a wish to take the hold out again. */
const DOUBLE_TAP_MS = 350

export default function App({
  initialRoute,
  active = true,
  onPost,
  ref,
}: {
  initialRoute?: () => Route
  active?: boolean
  onPost?: (route: Route, actions: PostActions) => void
  ref?: Ref<StudioHandle>
}) {
  // The draft's own climber comes first. The stored one can belong to a climb that was opened just before the app closed.
  const [draftSession] = useState(() => (initialRoute ? null : loadDraftSession()))
  const [climber, setClimber] = useState<ClimberProfile>(() => draftSession?.climber ?? loadClimber())
  const [avatarColor, setAvatarColor] = useState(() => draftSession?.avatarColor ?? loadAvatarColor())
  const [toast, setToast] = useState<Toast | null>(null)
  /** Use the climber and avatar color saved with a climb. */
  const adoptSession = useCallback((r: Route) => {
    if (!r.session) return
    setClimber(r.session.climber)
    setAvatarColor(r.session.avatarColor)
    saveClimber(r.session.climber)
    saveAvatarColor(r.session.avatarColor)
  }, [])
  const onNewerCopy = useCallback(
    (saved: Route, keptAs: string | null) => {
      adoptSession(saved)
      const kept = keptAs ? `. Your edits to the draft are in Climbs as “${keptAs}”` : ''
      setToast({ message: `Opened the copy of “${saved.name}” in Climbs, because it is newer than the draft${kept}`, tone: keptAs ? 'warn' : 'ok' })
    },
    [adoptSession],
  )
  const withSession = useCallback((r: Route) => sessionWith(r, climber, avatarColor), [climber, avatarColor])
  const editor = useRouteEditor(initialRoute, onNewerCopy, withSession, onPost ? blankRoute : undefined)
  const { route, routeForSave, revision, editedAt, draftCheck, apply, amend, amendAll, replace, forget, states } = editor
  const reconciling = draftCheck !== 'done'
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [tool, setTool] = useState<Tool>('tap')
  const phone = useMediaQuery(PHONE_QUERY)
  /** The step chosen here. Until one is, the climb opens at the step it was left at. */
  const [localStep, setLocalStep] = useState<{ id: string; step: StudioStep } | null>(null)
  const step = localStep?.id === route.id ? localStep.step : (route.studio?.step ?? 'holds')
  /** The hold tapped last, which offers its details. */
  const [lastTappedId, setLastTappedId] = useState<string | null>(null)
  /** Set while the user checks the uncertain holds one by one. */
  const [review, setReview] = useState<HoldReview | null>(null)
  const [moreOpen, setMoreOpen] = useState(false)
  const [routesOpen, setRoutesOpen] = useState(false)
  /** A photo waiting for the user to choose how to use it, and the climb it was chosen for. */
  const [photoChoice, setPhotoChoice] = useState<{ image: RouteImage; routeId: string } | null>(null)
  const pendingImage = photoChoice?.routeId === route.id ? photoChoice.image : null
  const [importErrors, setImportErrors] = useState<string[] | null>(null)
  const [helpOpen, setHelpOpen] = useState(false)
  const [exportOpen, setExportOpen] = useState(false)
  const [climberOpen, setClimberOpen] = useState(false)
  const [libraryOpen, setLibraryOpen] = useState(false)
  const [playback, setPlayback] = useState<BetaPlayback>({ beta: null, time: 0, ctx: null })
  const [pickMode, setPickMode] = useState(false)
  const [sampledColor, setSampledColor] = useState<Rgb | null>(null)
  const imageInput = useRef<HTMLInputElement>(null)
  const jsonInput = useRef<HTMLInputElement>(null)
  const onPlayback = useCallback((p: BetaPlayback) => setPlayback(p), [])
  /** Put every tool and sheet away, for another step or another climb. */
  const resetTools = useCallback(() => {
    setTool('tap')
    setPickMode(false)
    setSelectedId(null)
    setLastTappedId(null)
    setReview(null)
    setMoreOpen(false)
  }, [])
  /** Start over at the step where the climb being opened was left. */
  const resetStudio = useCallback(() => {
    resetTools()
    setLocalStep(null)
    setSampledColor(null)
  }, [resetTools])
  const goTo = (next: StudioStep) => {
    resetTools()
    setLocalStep({ id: route.id, step: next })
  }
  // Store the step with a draft, but not as an edit. Only looking at an older climb or a sample does not make it a draft.
  useEffect(() => {
    if (reconciling || localStep === null || localStep.id !== route.id || !route.studio || route.studio.step === localStep.step) return
    const { id, step } = localStep
    amend((r) => (r.id === id && r.studio ? { ...r, studio: { ...r.studio, step } } : r))
  }, [reconciling, localStep, route, amend])
  /** Climbs whose latest save failed, by ID. */
  const [saveFailures, setSaveFailures] = useState<ReadonlyMap<string, { name: string; message: string }>>(new Map())
  /** The newest version of each climb that the library has not confirmed, and those a flush is already writing. */
  const unsavedClimbs = useRef(new Map<string, RouteVersion>())
  const flushingClimbs = useRef(new Set<RouteVersion>())
  /** Climbs deleted in this session. A pending autosave must not write them again. */
  const deletedClimbs = useRef(new Set<string>())

  const versionForSave = useMemo<RouteVersion>(() => ({ route: routeForSave, editedAt }), [routeForSave, editedAt])
  /** The open climb's session now, for loads that finish after it has changed. */
  const sessionNow = useRef(routeForSave.session)
  useEffect(() => {
    sessionNow.current = routeForSave.session
  }, [routeForSave])
  /** What is open now, for work that finishes after the climb has changed. */
  const openNow = useRef({ route, revision })
  useEffect(() => {
    openNow.current = { route, revision }
  }, [route, revision])

  /** Saves can finish out of order, so each is numbered when it starts. */
  const saveAttempts = useRef(0)
  const lastFailedAttempt = useRef(new Map<string, number>())
  const lastSavedAttempt = useRef(new Map<string, number>())

  const clearFailure = useCallback((id: string) => {
    setSaveFailures((failures) => (failures.has(id) ? new Map([...failures].filter(([key]) => key !== id)) : failures))
  }, [])

  /**
   * Save to the library and show any failure until that climb's latest changes,
   * or a save of it started after the failure, are written. Saving another climb
   * does not clear it. True only if this save was written.
   */
  const persistClimb = useCallback(async (version: RouteVersion, opts?: SaveOptions): Promise<boolean> => {
    const r = version.route
    if (deletedClimbs.current.has(r.id)) return false
    const attempt = ++saveAttempts.current
    try {
      // Null means a newer save took over, which reports its own result, or that an untouched blank climb was not added.
      if (!(await saveClimb(r, { ...opts, editedAt: version.editedAt }))) return false
      lastSavedAttempt.current.set(r.id, Math.max(attempt, lastSavedAttempt.current.get(r.id) ?? 0))
      const isLatest = unsavedClimbs.current.get(r.id) === version
      if (isLatest) {
        unsavedClimbs.current.delete(r.id)
        unparkClimb(r.id)
      }
      if (isLatest || attempt > (lastFailedAttempt.current.get(r.id) ?? 0)) clearFailure(r.id)
      return true
    } catch (e) {
      // Newer changes to this climb are already saved, so nothing is missing.
      if ((lastSavedAttempt.current.get(r.id) ?? 0) > attempt || deletedClimbs.current.has(r.id)) return false
      lastFailedAttempt.current.set(r.id, Math.max(attempt, lastFailedAttempt.current.get(r.id) ?? 0))
      const message = (e as Error | null)?.message || 'Storage is unavailable.'
      setSaveFailures((failures) => new Map(failures).set(r.id, { name: r.name, message }))
      return false
    }
  }, [clearFailure])

  /**
   * Start writing all unsaved work now, including climbs left behind by a failed
   * save. The writes are asynchronous, so iOS can still cut them off.
   */
  const flushClimbs = useCallback(() => {
    for (const version of unsavedClimbs.current.values()) {
      if (flushingClimbs.current.has(version)) continue
      flushingClimbs.current.add(version)
      void persistClimb(version, { thumbnail: false, onlyExisting: looksUntouched(version.route) }).then(() => flushingClimbs.current.delete(version))
    }
  }, [persistClimb])

  /**
   * Before another climb is opened: its draft will replace the open one's, so
   * park the open climb if the library has not confirmed its latest version,
   * then save it, because its autosave timer is about to be cancelled.
   */
  const leaveOpenClimb = useCallback(() => {
    const version = unsavedClimbs.current.get(openNow.current.route.id)
    // A fingerprint alone cannot recover a replacement photo after an interrupted save.
    const safe = !version || parkClimb(version) === 'saved'
    flushClimbs()
    if (!safe) {
      setToast({ message: 'Climb kept open. Save the current climb before switching, or free up storage and try again.', tone: 'error' })
    }
    return safe
  }, [flushClimbs])

  /**
   * Save climbs that an earlier launch left parked. The open climb is skipped,
   * because opening its draft already compared the two.
   */
  const resumeParked = useCallback(() => {
    for (const version of parkedClimbs()) {
      const { id, name } = version.route
      const handled = () => id === openNow.current.route.id || unsavedClimbs.current.has(id) || deletedClimbs.current.has(id)
      if (handled()) continue
      savedEditStamp(id)
        .then((savedAt) => {
          if (handled()) return
          if (savedAt === undefined ? looksUntouched(version.route) : savedAt >= version.editedAt) {
            unparkClimb(id)
            clearFailure(id)
          } else {
            unsavedClimbs.current.set(id, version)
            void persistClimb(version)
          }
        })
        .catch((e: Error | null) => {
          // It stays parked, so nothing is lost.
          setSaveFailures((failures) => new Map(failures).set(id, { name, message: e?.message || 'Storage is unavailable.' }))
        })
    }
  }, [persistClimb, clearFailure])
  useEffect(() => resumeParked(), [resumeParked])
  const retrySaves = () => {
    flushClimbs()
    resumeParked()
  }

  /** Set to write the next version without the usual delay. */
  const saveSoon = useRef(false)
  // Debounced library autosave (full bundle: route + session).
  useEffect(() => {
    // An outdated draft must not be saved over the newer climb it is being compared with.
    if (reconciling) return
    const { route: r } = versionForSave
    unsavedClimbs.current.set(r.id, versionForSave)
    const delay = saveSoon.current ? 0 : 1200
    saveSoon.current = false
    const timer = window.setTimeout(() => void persistClimb(versionForSave, { onlyExisting: looksUntouched(r) }), delay)
    return () => window.clearTimeout(timer)
  }, [versionForSave, reconciling, persistClimb])
  useEffect(() => onAppHide(flushClimbs), [flushClimbs])
  // Leaving the studio for another tab, so the drafts listed there are up to date.
  useEffect(() => {
    if (active) return
    const timer = window.setTimeout(flushClimbs, 0)
    return () => window.clearTimeout(timer)
  }, [active, flushClimbs])

  // Videos that only this screen still refers to must not be deleted. A save can free one that was replaced.
  const statesNow = useRef(states)
  useEffect(() => {
    statesNow.current = states
  }, [states])
  useEffect(() => protectVideos(() => [...statesNow.current, ...[...unsavedClimbs.current.values()].map((version) => version.route)]), [])
  useEffect(() => onLibraryChange(() => void cleanUpVideos()), [])

  const selected = step === 'holds' ? getHold(route, selectedId) : undefined
  const issues = useMemo(() => validateRoute(route), [route])

  // View resets to "fit" whenever the photo changes, but not for another route of the same photo.
  const signature = useMemo(() => photoSignature(route.image), [route.image])
  const imageKey = `${signature || route.id}|${route.image.width}x${route.image.height}`
  const [viewEntry, setViewEntry] = useState<{ key: string; view: ViewState }>(() => ({ key: imageKey, view: fitView(route.image) }))
  const view = viewEntry.key === imageKey ? viewEntry.view : fitView(route.image)
  const setView = useCallback((v: ViewState) => setViewEntry({ key: imageKey, view: v }), [imageKey])

  useEffect(() => {
    if (!toast) return
    const id = window.setTimeout(() => setToast(null), toast.tone === 'error' ? 6000 : 3500)
    return () => window.clearTimeout(id)
  }, [toast])

  const persistSession = useCallback(
    (plan: PlanResult | null, betaIndex: number, stamp: string, c: ClimberProfile, color: string) => {
      amend((r) => setSession(r, sessionFromParts(c, color, plan, betaIndex, stamp)))
    },
    [amend],
  )

  const handlePlanSaved = useCallback(
    (plan: PlanResult, betaIndex: number, stamp: string) => {
      persistSession(plan, betaIndex, stamp, climber, avatarColor)
    },
    [persistSession, climber, avatarColor],
  )

  /** True, with a message, while the draft may be older than the saved climb. */
  const blockedByDraftCheck = useCallback(() => {
    if (draftCheck === 'done') return false
    setToast({
      message:
        draftCheck === 'failed'
          ? 'First choose “Try again” or “Keep this version” at the top.'
          : 'Still checking Climbs for a newer copy. Try again in a moment.',
      tone: 'warn',
    })
    return true
  }, [draftCheck])

  const saveClimbNow = useCallback(async () => {
    if (blockedByDraftCheck()) return
    if (routeForSave.session !== route.session) {
      amend((r) => setSession(r, routeForSave.session))
    }
    // A failure is shown by the save alert.
    if (await persistClimb(versionForSave)) {
      setToast({
        message:
          'Climb saved with photo, holds, wall & scale, climber profile, avatar color, and beta plan (when you have run Find beta).',
        tone: 'ok',
      })
    }
  }, [route, routeForSave, versionForSave, blockedByDraftCheck, amend, persistClimb])

  const loadRoute = useCallback(
    (next: Route, message: string) => {
      // The open draft cannot be saved yet, and the next climb would replace it.
      if (blockedByDraftCheck()) return
      if (!leaveOpenClimb()) return
      // Opening a deleted climb again is a deliberate choice to keep it.
      deletedClimbs.current.delete(next.id)
      replace(next, sessionNow.current)
      resetStudio()
      setPhotoChoice(null)
      adoptSession(next)
      setToast({ message, tone: 'ok' })
      void persistClimb({ route: next, editedAt: nextEditStamp() })
      return true
    },
    [blockedByDraftCheck, replace, leaveOpenClimb, persistClimb, adoptSession, resetStudio],
  )

  /**
   * Undo or redo. Opening a climb is a step too, so this can switch climbs. The
   * climber and avatar color must then switch with it, or autosave would store
   * one climb's settings in the other.
   */
  const { undoTarget, redoTarget, undo, redo } = editor
  const stepHistory = useCallback(
    (direction: 'undo' | 'redo') => {
      const target = direction === 'undo' ? undoTarget : redoTarget
      if (!target) return
      if (target.id !== route.id) {
        if (!leaveOpenClimb()) return
        adoptSession(target)
        resetStudio()
      }
      if (direction === 'undo') undo(sessionNow.current)
      else redo(sessionNow.current)
    },
    [undoTarget, redoTarget, undo, redo, route, leaveOpenClimb, adoptSession, resetStudio],
  )

  /** Open a climb from the library, unless this session has edits to it that the library does not. */
  const openId = route.id
  const openName = route.name
  const openClimb = useCallback(
    async (id: string) => {
      if (blockedByDraftCheck()) return
      if (id === openId) {
        // The editor is at least as new as the saved copy. Loading that copy would also save it over the edits.
        setToast({ message: `Loaded “${openName}” (it was already open, with your latest changes)`, tone: 'ok' })
        return
      }
      // Looked up before reading, because a save that finishes meanwhile removes the entry.
      const next = unsavedClimbs.current.get(id)?.route ?? (await loadLatestClimb(id))
      loadRoute(next, `Loaded “${next.name}”`)
    },
    [blockedByDraftCheck, openId, openName, loadRoute],
  )
  /** Requests from outside the studio that came while the draft was still being compared with its saved copy. */
  const afterDraftCheck = useRef<(() => void)[]>([])
  const openClimbNow = useRef(openClimb)
  useEffect(() => {
    openClimbNow.current = openClimb
    if (draftCheck === 'pending') return
    for (const proceed of afterDraftCheck.current.splice(0)) proceed()
  }, [openClimb, draftCheck])
  useImperativeHandle(
    ref,
    () => ({
      openClimb: async (id) => {
        if (draftCheck === 'pending') await new Promise<void>((resolve) => void afterDraftCheck.current.push(resolve))
        try {
          await openClimbNow.current(id)
        } catch (e) {
          setToast({ message: (e as Error | null)?.message || 'Could not open this climb.', tone: 'error' })
        }
      },
    }),
    [draftCheck],
  )

  const removeClimb = useCallback(
    /** If the climb is open, `next` opens in its place. Without it, that is a blank climb. */
    async (id: string, next?: Route) => {
      deletedClimbs.current.add(id)
      try {
        // A climb that cannot be read can still be deleted. Its video then stays.
        const doomed = openNow.current.route.id === id ? openNow.current.route : await loadLatestClimb(id).catch(() => null)
        await deleteClimb(id)
        dropVideo(doomed?.video)
      } catch (e) {
        deletedClimbs.current.delete(id)
        throw e
      }
      unsavedClimbs.current.delete(id)
      unparkClimb(id)
      clearFailure(id)
      if (openNow.current.route.id === id) {
        resetStudio()
        if (next) adoptSession(next)
      }
      forget(id, next ?? blankRoute())
      // Undo forgets the climb with the next render. If this runs before that, the next save tries again.
      window.setTimeout(() => void cleanUpVideos(), 0)
      setToast({ message: 'Climb removed from library', tone: 'warn' })
    },
    [forget, clearFailure, adoptSession, resetStudio],
  )

  /**
   * Before a change of route on this photo: wait until the library has the open
   * one, so it need not be parked. Storage for parked climbs is often too small
   * for a photo. If the write fails, `leaveOpenClimb` still decides whether the
   * climb can be left. False, with a message, if nothing may be opened yet.
   */
  const settleOpenClimb = async (): Promise<boolean> => {
    if (blockedByDraftCheck()) return false
    const version = unsavedClimbs.current.get(openNow.current.route.id)
    // Without a new thumbnail, so switching does not wait for one. The next save of the climb makes it.
    if (version) await persistClimb(version, { thumbnail: false, onlyExisting: looksUntouched(version.route) })
    return true
  }
  /** The routes of the open photo, including any that the library does not have yet. */
  const listRoutes = async (): Promise<PhotoRoute[]> => {
    const rows = new Map<string, PhotoRoute>()
    const add = ({ id, name, grade }: PhotoRoute) => {
      if (!deletedClimbs.current.has(id)) rows.set(id, { id, name, grade })
    }
    for (const climb of await listRoutesForPhoto(signature)) add(climb)
    for (const { route: r } of unsavedClimbs.current.values()) {
      if (signature && photoSignature(r.image) === signature) add(r)
    }
    add(route)
    return [...rows.values()]
  }
  const createRoute = async () => {
    if (!(await settleOpenClimb())) return
    const names = (await listRoutes()).map((r) => r.name)
    let n = names.length + 1
    while (names.includes(`Route ${n}`)) n++
    const next: Route = { ...newRouteFromPhoto(routeForSave), name: `Route ${n}`, footRule: 'route-only' }
    loadRoute(next, `Started “${next.name}” on this photo. Tap a color or its holds`)
  }
  const duplicateOpenRoute = async () => {
    if (!(await settleOpenClimb())) return
    const copy = duplicateRoute(routeForSave)
    loadRoute(copy, `Opened “${copy.name}”`)
  }
  const switchRoute = async (id: string) => {
    if (await settleOpenClimb()) await openClimb(id)
  }
  const deleteRoute = async (id: string) => {
    if (id !== route.id) return removeClimb(id)
    if (blockedByDraftCheck()) return
    const sibling = (await listRoutes()).find((r) => r.id !== id)
    // Read before the delete, so a route that cannot be opened stops it.
    const next = sibling && (unsavedClimbs.current.get(sibling.id)?.route ?? (await loadLatestClimb(sibling.id)))
    await removeClimb(id, next)
  }

  const applyDetected = useCallback(
    (holds: Hold[], floorV: number | null, replaceModelHolds: boolean, { startHoldIds, finishHoldIds, source }: DetectionMeta) => {
      const found = { holds, floorV, startHoldIds, finishHoldIds }
      // Checked here too, because a photo or climb change may be queued ahead of this edit.
      apply((r) => (r.id === source.routeId && r.image.dataUrl === source.photo ? mergeDetected(r, found, replaceModelHolds) : r), {
        ifRevision: source.revision,
      })
      setToast({ message: `Found ${countOf(holds.length, 'hold')}, ${holds.filter((h) => h.inRoute).length} on the route`, tone: 'ok' })
    },
    [apply],
  )

  const { scan, status: scanStatus } = usePhotoScan(route, revision, applyDetected)

  /** Every color is already on the photo, so another one needs no detection. */
  const chooseColor = (ids: string[]) => {
    apply((r) => chooseColorRoute(r, ids))
    setToast({ message: 'The route is now the holds of this color. Holds you corrected stay as they are', tone: 'ok' })
  }
  /** The hold added last, and when. */
  const justAdded = useRef({ id: '', at: 0 })
  const tapHold = (id: string) => {
    if (id === justAdded.current.id && performance.now() - justAdded.current.at < DOUBLE_TAP_MS) return
    apply((r) => toggleInRoute(r, id))
    setLastTappedId(id)
    if (id !== selectedId) setSelectedId(null)
  }
  const tapPhoto = async (point: Normalized) => {
    const { id, image, holds } = openNow.current.route
    if (!image.dataUrl) return
    const onThisPhoto = (r: Route) => r.id === id && r.image.dataUrl === image.dataUrl
    setSelectedId(null)
    // The circle comes at once. Its shape follows, and belongs to the same undo step.
    const hold = createHold(circleAt(image, point, holds))
    apply((r) => (onThisPhoto(r) ? addTappedHold(r, holds, hold) : r))
    setLastTappedId(hold.id)
    justAdded.current = { id: hold.id, at: performance.now() }
    const shape = await segmentTap(image, point, holds)
    if (shape.outline) amendAll((r) => (onThisPhoto(r) ? shapeTappedHold(r, hold, shape) : r))
  }

  /** In every undo state too, because the replaced video may be deleted. */
  const setVideo = (id: string, video: VideoRef | null) => {
    const { route: open } = openNow.current
    if (open.id === id && open.video?.id !== video?.id) dropVideo(open.video)
    amendAll((r) => (r.id === id ? { ...r, video } : r))
  }
  /** The climb whose video is being saved. Its picker stays mounted until then, because it drops a video that finishes after it is gone. */
  const [savingVideoFor, setSavingVideoFor] = useState<string | null>(null)
  const postClimb = () => {
    const { id } = route
    onPost?.(routeForSave, {
      saveVideo: (video) => setVideo(id, video),
      markPosted: (postId) => {
        saveSoon.current = true
        amend((r) => (r.id === id ? { ...r, studio: { ...(r.studio ?? { ...NEW_STUDIO, step: 'post' as const }), postId } } : r))
      },
    })
  }

  const photoReads = useRef(0)
  const handleImageFile = useCallback(
    async (file: File) => {
      const read = ++photoReads.current
      const chosenFor = openNow.current
      try {
        const image = await readImageFile(file)
        // A photo chosen later replaces this one.
        if (read !== photoReads.current) return
        const now = openNow.current
        const routeId = chosenFor.route.id
        if (now.route.id !== routeId || now.revision !== chosenFor.revision) {
          setToast({ message: `The climb changed while “${file.name}” was loading, so the photo was not used. Choose it again.`, tone: 'warn' })
        } else if (now.route.holds.length === 0) {
          // Checked again here, because another edit may be queued ahead of this one.
          apply((r) =>
            r.id === routeId && r.holds.length === 0
              ? startedFromPhoto({ ...replaceImage(r, image, false), name: r.name === 'Untitled route' ? baseName(file.name) : r.name })
              : r,
          )
          scan(image, routeId)
          resetStudio()
          setToast({ message: `Loaded photo ${image.width}×${image.height}`, tone: 'ok' })
        } else {
          setPhotoChoice({ image, routeId })
        }
      } catch (e) {
        if (read === photoReads.current) setToast({ message: (e as Error).message, tone: 'error' })
      }
    },
    [apply, scan, resetStudio],
  )

  const handleJsonFile = useCallback(
    async (file: File) => {
      let text: string
      try {
        text = await file.text()
      } catch {
        // For example a file that is still in iCloud.
        setToast({ message: `“${file.name}” could not be read. Make sure it is on this device, then import it again.`, tone: 'error' })
        return
      }
      const result = parseRouteJson(text)
      if (!result.ok) {
        setImportErrors(result.errors)
        return
      }
      const warnings = result.issues.filter((i) => i.level === 'warning').length
      loadRoute(
        // Always a new climb. The file may share its ID with a saved climb that has other edits.
        copyAsNewClimb(result.route),
        `Imported “${result.route.name}” (${result.route.holds.length} holds)${warnings ? ` — ${warnings} warning${warnings > 1 ? 's' : ''}` : ''}${
          result.route.image.dataUrl ? '' : ' — photo not embedded'
        }`,
      )
    },
    [loadRoute],
  )

  const handleFile = useCallback(
    (file: File) => {
      // JSON first, because a dropped file can have no type and would then count as a possible photo.
      if (/\.json$/i.test(file.name) || file.type === 'application/json') void handleJsonFile(file)
      else if (mayBeImage(file)) void handleImageFile(file)
      else setToast({ message: `Unsupported file “${file.name}”. Drop a photo or a .json route.`, tone: 'error' })
    },
    [handleImageFile, handleJsonFile],
  )

  const exportRoute = (embedImage: boolean) => {
    downloadText(routeFileName(route), serializeRoute(routeForSave, { embedImage }))
    setExportOpen(false)
    // The browser or share sheet finishes the job, and may fail or be cancelled.
    setToast({ message: `Export started: ${routeFileName(route)}${embedImage ? '' : ' (without photo)'}`, tone: 'ok' })
  }

  // Keyboard shortcuts. Undo, redo, fit and help work in every step. The others change holds, so only in Holds.
  const latest = useRef({ selectedId, route, tool, step, moreOpen })
  const clipboardId = useRef<string | null>(null)
  useEffect(() => {
    latest.current = { selectedId, route, tool, step, moreOpen }
  })
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!active || isTypingTarget(e.target)) return
      const mod = e.metaKey || e.ctrlKey
      const { selectedId, route, tool, step, moreOpen } = latest.current
      const sel = getHold(route, selectedId)
      if (mod && e.key.toLowerCase() === 'z') {
        e.preventDefault()
        stepHistory(e.shiftKey ? 'redo' : 'undo')
        return
      }
      if (mod && e.key.toLowerCase() === 'y') {
        e.preventDefault()
        stepHistory('redo')
        return
      }
      if (!mod && !e.altKey) {
        if (e.key === '0') {
          setView(fitView(route.image))
          return
        }
        if (e.key === '?') {
          setHelpOpen(true)
          return
        }
        if (e.key === 'Escape' && moreOpen) {
          setMoreOpen(false)
          return
        }
      }
      if (step !== 'holds') return
      if (mod && e.key.toLowerCase() === 'c') {
        if (!sel) return
        e.preventDefault()
        clipboardId.current = sel.id
        return
      }
      if (mod && e.key.toLowerCase() === 'v') {
        const src = clipboardId.current
        if (!src) return
        e.preventDefault()
        const image = route.image
        const du = 28 / image.width
        const dv = 28 / image.height
        let pasted: string | null = null
        apply((r) => {
          const result = duplicateHold(r, src, { du, dv })
          pasted = result.id
          return result.route
        })
        if (pasted) {
          clipboardId.current = pasted
          setSelectedId(pasted)
        }
        return
      }
      if (mod || e.altKey) return
      switch (e.key) {
        case 'a':
        case 'A':
        case 'v':
        case 'V':
          setTool('tap')
          return
        case 'o':
        case 'O':
          setSelectedId(null)
          setTool('outline')
          return
        case 'Escape':
          setSelectedId(null)
          setPickMode(false)
          setTool('tap')
          // With details open over the check, this closes only the details.
          if (!sel) setReview(null)
          return
      }
      if (!sel) return
      const id = sel.id
      switch (e.key) {
        case 'Delete':
        case 'Backspace':
          if (tool === 'outline') return
          e.preventDefault()
          apply((r) => removeHold(r, id))
          setSelectedId(null)
          return
        case 's':
        case 'S':
          apply((r) => toggleStart(r, id))
          return
        case 'f':
        case 'F':
          apply((r) => toggleFinish(r, id))
          return
        case 'r':
        case 'R':
          apply((r) => toggleInRoute(r, id))
          return
        case '[':
        case ']': {
          const k = e.key === ']' ? 1.1 : 1 / 1.1
          apply((r) => updateHold(r, id, { radius: sel.radius * k }), { coalesceKey: `edit:${id}:radius` })
          return
        }
        case 'ArrowUp':
        case 'ArrowDown':
        case 'ArrowLeft':
        case 'ArrowRight': {
          e.preventDefault()
          const px = e.shiftKey ? 10 : 1
          const du = e.key === 'ArrowLeft' ? -px : e.key === 'ArrowRight' ? px : 0
          const dv = e.key === 'ArrowUp' ? -px : e.key === 'ArrowDown' ? px : 0
          apply(
            (r) => moveHold(r, id, { u: sel.u + du / r.image.width, v: sel.v + dv / r.image.height }),
            { coalesceKey: `nudge:${id}` },
          )
          return
        }
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [active, apply, stepHistory, setView])

  const clearAllHolds = () => {
    apply(clearHolds)
    setSelectedId(null)
    setToast({ message: 'Cleared all holds (undo to restore)', tone: 'warn' })
  }

  const mismatch = pendingImage ? aspectRatioMismatch(route.image, pendingImage) : 0
  const hasPhoto = Boolean(route.image.dataUrl)
  const hasHolds = route.holds.length > 0
  const hasWall = hasPhoto || hasHolds
  const inHolds = step === 'holds'
  const status = inHolds
    ? pickMode
      ? { title: 'Pick a color', detail: 'Tap a hold of your route.' }
      : holdsStatus(route, scanStatus, issues.filter((i) => i.level !== 'info').length)
    : step === 'size'
      ? sizeStatus(route, hasWall)
      : null
  const lastTapped = inHolds && !selected && tool === 'tap' && !pickMode ? getHold(route, lastTappedId) : undefined
  /** The uncertain hold on show in the check, unless something else is using its place. */
  const checked = review && inHolds && !selected && !moreOpen && tool === 'tap' && !pickMode ? reviewStep(route, review) : null
  const showPost = step === 'post' || savingVideoFor === route.id
  const progress = useMemo(() => (showPost ? draftProgress(routeForSave) : null), [showPost, routeForSave])

  const dims = useMemo(() => bodyDims(climber), [climber])
  const { heightM } = climber
  const figure: CanvasFigure | undefined =
    step === 'size' && hasWall
      ? {
          figure: figureOf(route, heightM),
          dims,
          color: avatarColor,
          onChange: (next, change, session) =>
            apply((r) => (change === 'move' ? placeFigure(r, next) : applyFigureScale(r, next, heightM)), { coalesceKey: session, sticky: true }),
        }
      : undefined

  const choosePhoto = () => imageInput.current?.click()
  const openClimber = () => setClimberOpen(true)
  /** Open a hold's details from a list. */
  const showHold = (id: string) => {
    goTo('holds')
    setSelectedId(id)
  }
  const chip = <RouteChip name={route.name || 'Untitled route'} grade={route.grade} onOpen={() => setRoutesOpen(true)} />
  const moreActions = [
    { title: 'Open climbs', detail: 'Drafts, saved climbs and samples', onClick: () => setLibraryOpen(true) },
    { title: hasPhoto ? 'Choose another photo' : 'Choose photo', onClick: choosePhoto },
    { title: 'Save now', detail: 'Climbs also save by themselves', onClick: () => void saveClimbNow() },
    { title: 'Climber', detail: 'Body, strength and avatar color', onClick: openClimber },
    { title: 'Import JSON', onClick: () => jsonInput.current?.click() },
    { title: 'Export with photo', disabled: !hasPhoto, onClick: () => exportRoute(true) },
    { title: 'Export without photo', onClick: () => exportRoute(false) },
    { title: 'Clear holds', disabled: !hasHolds, onClick: clearAllHolds },
    { title: 'Help', detail: 'Gestures and shortcuts', onClick: () => setHelpOpen(true) },
  ]
  return (
    // Inside the social app, the space around it ends above the tab bar, which handles the bottom inset.
    <div
      style={STUDIO_VARS}
      className={`studio safe-x text-stone-100 ${phone ? 'studio-phone' : ''} ${onPost ? 'h-full' : 'safe-bottom h-dvh'}`}
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault()
        const file = e.dataTransfer.files[0]
        if (file) handleFile(file)
      }}
    >
      {phone && (
        <PhoneHeader
          canUndo={editor.canUndo}
          canRedo={editor.canRedo}
          onUndo={() => stepHistory('undo')}
          onRedo={() => stepHistory('redo')}
          moreOpen={moreOpen}
          onMore={() => setMoreOpen(!moreOpen)}
        >
          {chip}
        </PhoneHeader>
      )}
      {/* Desktop toolbar. It stays mounted on phones because it also holds the file inputs. */}
      <header hidden={phone} className="safe-header flex flex-wrap items-center gap-2 border-b border-white/10 px-4 pb-2">
        <div className="mr-2 flex max-w-72 items-center gap-2">
          <img src="/favicon.svg" alt="" className="h-7 w-7" />
          {!phone && chip}
        </div>

        <select
          aria-label="Load sample route"
          className="min-h-11 rounded-full border border-white/10 bg-stone-800 px-4 text-sm"
          value=""
          onChange={(e) => {
            const sample = sampleRoutes.find((s) => s.id === e.target.value)
            if (sample) loadRoute(openSample(sample),`Loaded sample “${sample.name}”`)
          }}
        >
          <option value="" disabled>
            Load sample…
          </option>
          {sampleRoutes.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name} ({s.grade})
            </option>
          ))}
        </select>

        <Button onClick={() => setLibraryOpen(true)} title="Open saved climbs and samples">
          Climbs
        </Button>
        <Button onClick={() => void saveClimbNow()} title="Save route, photo, climber, avatar color, and beta to this browser’s library">
          Save climb
        </Button>
        <Button onClick={choosePhoto} title="Upload a wall photo (or drop one anywhere)">
          {hasPhoto ? 'Upload photo' : 'Attach photo'}
        </Button>
        <Button onClick={() => jsonInput.current?.click()} title="Open a .crux.json route file">
          Import JSON
        </Button>
        <div className="relative">
          <Button onClick={() => setExportOpen(!exportOpen)} title="Save the route as JSON">
            Export JSON ▾
          </Button>
          {exportOpen && (
            <div className="absolute top-full left-0 z-40 mt-2 w-72 rounded-3xl border border-white/10 bg-stone-900/90 p-2 shadow-2xl backdrop-blur-2xl">
              <MenuItem onClick={() => exportRoute(true)} title="With photo" detail="Portable single file; larger." disabled={!route.image.dataUrl} />
              <MenuItem onClick={() => exportRoute(false)} title="Without photo" detail="Small file; re-attach the photo after import." />
            </div>
          )}
        </div>

        <div className="mx-1 h-6 w-px bg-stone-700" />
        <Button variant="ghost" onClick={openClimber} title="Edit climber body & strength">
          Climber
        </Button>
        <div className="mx-1 h-6 w-px bg-stone-700" />
        <Button variant="ghost" onClick={() => stepHistory('undo')} disabled={!editor.canUndo} title="Undo (⌘Z)">
          ↶ Undo
        </Button>
        <Button variant="ghost" onClick={() => stepHistory('redo')} disabled={!editor.canRedo} title="Redo (⇧⌘Z)">
          ↷ Redo
        </Button>

        <div className="ml-auto flex items-center gap-2">
          <span className={`text-xs text-stone-500 ${editor.draftStatus === 'failed' ? '' : 'hidden md:inline'}`} title="Drafts are stored in this browser's localStorage">
            {editor.draftStatus === 'saved'
              ? 'Draft autosaved'
              : editor.draftStatus === 'saved-without-image'
                ? 'Draft autosaved (photo too large to keep locally)'
                : editor.draftStatus === 'failed'
                  ? 'Autosave failed — export to keep your work'
                  : ''}
          </span>
          <Button variant="ghost" onClick={() => setHelpOpen(true)} title="Gestures and shortcuts (?)">
            ?
          </Button>
          {!phone && (
            <Button variant="ghost" onClick={() => setMoreOpen(!moreOpen)} title="Exact wall size, hold list, checks and more" aria-label="More actions">
              ⋯
            </Button>
          )}
        </div>

        <input
          ref={imageInput}
          type="file"
          accept="image/*"
          hidden
          data-testid="image-input"
          onChange={(e) => {
            const f = e.target.files?.[0]
            if (f) void handleImageFile(f)
            e.target.value = ''
          }}
        />
        <input
          ref={jsonInput}
          type="file"
          accept=".json,application/json"
          hidden
          data-testid="json-input"
          onChange={(e) => {
            const f = e.target.files?.[0]
            if (f) void handleJsonFile(f)
            e.target.value = ''
          }}
        />
      </header>

      <div className="studio-body">
        <main className="studio-stage">
          <EditorCanvas
            route={route}
            selectedId={selected?.id ?? null}
            onSelect={setSelectedId}
            onTapHold={tapHold}
            onTapPhoto={(point) => void tapPhoto(point)}
            tool={tool}
            onToolChange={setTool}
            view={view}
            onViewChange={setView}
            apply={apply}
            cancelEdit={editor.cancelEdit}
            compact={phone}
            // A hold added during a scan would make the scan discard its result.
            readOnly={!inHolds || scanStatus === 'scanning'}
            // With open feet, the other holds are part of the climb.
            showOffRoute={inHolds || route.footRule === 'open'}
            figure={figure}
            active={active}
            highlight={checked ? [checked.hold.id, ...(checked.partner ? [checked.partner.id] : [])] : undefined}
            coveredBottom={SHEET_MAX_HEIGHT}
            pickMode={pickMode}
            onPickColor={(rgb) => {
              setSampledColor(rgb)
              setPickMode(false)
              const ids = holdsOfColor(route.holds, rgb)
              if (ids.length > 0) chooseColor(ids)
              else setToast({ message: 'No holds of this color yet. Tap Detect again to look for them', tone: 'warn' })
            }}
            overlay={
              playback.beta && playback.ctx && step === 'beta'
                ? (t, image) => (
                    <AvatarOverlay
                      beta={playback.beta!}
                      ctx={playback.ctx!}
                      time={playback.time}
                      transform={t}
                      image={image}
                      avatarColor={avatarColor}
                    />
                  )
                : undefined
            }
          />
          {!hasWall && <div className="studio-empty" aria-hidden="true" />}
          {scanStatus === 'scanning' && <div className="studio-scan" data-testid="scan-veil" aria-hidden="true" />}
          {status && (
            <div className="studio-status" data-status={inHolds ? scanStatus : undefined}>
              <strong>{status.title}</strong>
              <p role="status">{status.detail}</p>
            </div>
          )}
          {lastTapped && (
            <div className="studio-details">
              <Button className="max-w-full bg-stone-950/80! backdrop-blur-xl" aria-label={`Details for hold ${lastTapped.label}`} onClick={() => setSelectedId(lastTapped.id)}>
                <span className="truncate">Hold {lastTapped.label} · Details</span>
              </Button>
            </div>
          )}

          <div className="studio-alerts">
            {phone && editor.draftStatus === 'failed' && (
              <div className="border-b border-amber-700 bg-amber-950 px-3 py-2 text-sm text-amber-100">Autosave failed. Export from the ⋯ menu to keep your work.</div>
            )}
            {draftCheck === 'failed' && (
              <div role="alert" className="flex flex-wrap items-center gap-2 border-b border-amber-700 bg-amber-950 px-3 py-2 text-sm text-amber-100">
                <span className="min-w-0 flex-1">
                  Could not check Climbs for a newer copy of this climb, so changes are not saved there. Try again, or keep this version, which replaces
                  any saved copy.
                </span>
                <Button onClick={editor.retryDraftCheck}>Try again</Button>
                <Button onClick={editor.keepDraft}>Keep this version</Button>
              </div>
            )}
            {[...saveFailures].map(([id, failure]) => (
              <div
                key={id}
                role="alert"
                className="flex flex-wrap items-center gap-2 border-b border-rose-700 bg-rose-950 px-3 py-2 text-sm text-rose-100"
              >
                <span className="min-w-0 flex-1">
                  {id === route.id
                    ? `Your latest changes are not saved in Climbs (${failure.message}). Use Export JSON to keep a copy.`
                    : `Changes to “${failure.name}” are not saved in Climbs (${failure.message}). Try again, or open it to export a copy.`}
                </span>
                <Button onClick={retrySaves}>Try again</Button>
                {id !== route.id && (
                  <Button onClick={() => void openClimb(id).catch((e: Error) => setToast({ message: e.message, tone: 'error' }))}>Open climb</Button>
                )}
              </div>
            ))}
          </div>
        </main>
      </div>

      {/* Only the current step's controls show. Holds and Beta are hidden, not removed, so what was chosen or found in them is kept. */}
      <div className="studio-dock">
        <div className="studio-step" hidden={!inHolds}>
          <HoldsStep
            route={route}
            revision={revision}
            onApply={applyDetected}
            onChooseColor={chooseColor}
            pickMode={pickMode}
            onRequestPick={() => {
              setSelectedId(null)
              setPickMode(true)
            }}
            sampledColor={sampledColor}
            onClearSample={() => setSampledColor(null)}
            onSheetOpen={() => {
              setSelectedId(null)
              setPickMode(false)
              setTool('tap')
              setMoreOpen(false)
              setReview(null)
            }}
            review={review}
            onReview={setReview}
            selected={selected}
            onSelect={setSelectedId}
            apply={apply}
            tool={tool}
            onToolChange={(next) => {
              setPickMode(false)
              if (next === 'outline') setSelectedId(null)
              setTool(next)
            }}
            onChoosePhoto={choosePhoto}
            onOpenClimbs={() => setLibraryOpen(true)}
            sheetHidden={moreOpen}
          />
        </div>
        {step === 'size' && (
          <div className="studio-step">
            <SizeStep climber={climber} disabled={!hasWall} apply={apply} onEditClimber={openClimber} onDone={() => goTo('beta')} />
          </div>
        )}
        <div className="studio-step" hidden={step !== 'beta'}>
          <BetaStep
            route={route}
            climber={climber}
            visible={active && step === 'beta'}
            sheetHidden={moreOpen}
            onSheetOpen={() => setMoreOpen(false)}
            onEditClimber={openClimber}
            onPlayback={onPlayback}
            onPlanSaved={handlePlanSaved}
          />
        </div>
        {progress && (
          <div className="studio-step" hidden={step !== 'post'}>
            <PostStep
              route={route}
              progress={progress}
              apply={apply}
              onPost={onPost && postClimb}
              busy={savingVideoFor === route.id}
              videoControl={
                onPost && (
                  <VideoPicker
                    key={route.id}
                    video={route.video ?? null}
                    onChange={(video) => setVideo(route.id, video)}
                    onBusyChange={(busy) => setSavingVideoFor((id) => (busy ? route.id : id === route.id ? null : id))}
                  />
                )
              }
              sheetHidden={moreOpen}
            />
          </div>
        )}
        <MoreSheet
          open={moreOpen}
          onClose={() => setMoreOpen(false)}
          actions={moreActions}
          route={route}
          selected={selected}
          issues={issues}
          apply={apply}
          onSelectHold={showHold}
        />
        <StepTabs step={step} onStep={goTo} />
      </div>

      {toast && (
        <div
          role="status"
          className={`pointer-events-none absolute z-50 rounded-3xl border px-5 py-3 text-sm shadow-2xl ${
            phone ? 'safe-toast-phone inset-x-4' : 'safe-toast left-1/2 max-w-xl -translate-x-1/2'
          } ${
            toast.tone === 'error'
              ? 'border-rose-700 bg-rose-950 text-rose-100'
              : toast.tone === 'warn'
                ? 'border-amber-700 bg-amber-950 text-amber-100'
                : 'border-emerald-800 bg-emerald-950 text-emerald-100'
          }`}
        >
          {toast.message}
        </div>
      )}

      {pendingImage && (
        <Modal
          title="Use this photo how?"
          onClose={() => setPhotoChoice(null)}
          footer={
            <>
              <Button variant="ghost" onClick={() => setPhotoChoice(null)}>
                Cancel
              </Button>
              <Button
                onClick={() => {
                  const img = pendingImage
                  apply((r) => replaceImage(r, img, true))
                  setPhotoChoice(null)
                  setToast({ message: 'Photo replaced; holds kept', tone: mismatch > 0.02 ? 'warn' : 'ok' })
                }}
              >
                Keep {route.holds.length} holds
              </Button>
              <Button
                variant="primary"
                onClick={() => {
                  // Closes this dialog too, unless the current climb cannot be left yet.
                  const fresh = startedFromPhoto(createEmptyRoute({ image: pendingImage, name: baseName(pendingImage.name) }))
                  if (loadRoute(fresh, 'New route started from photo')) scan(pendingImage, fresh.id)
                }}
              >
                New route from photo
              </Button>
            </>
          }
        >
          <p>
            The current route has {route.holds.length} holds. Start a fresh route on <b>{pendingImage.name}</b>, or keep the holds (useful when re-attaching the
            original photo)?
          </p>
          <p className="text-stone-400">
            New photo: {pendingImage.width}×{pendingImage.height}. Current: {route.image.width}×{route.image.height}.
          </p>
          {mismatch > 0.02 && (
            <p className="rounded-md border border-amber-700 bg-amber-950/60 p-2 text-amber-100">
              Aspect ratios differ by {(mismatch * 100).toFixed(0)}%. Kept holds will stay in the same relative positions but will likely be misaligned with this
              photo.
            </p>
          )}
          <p className="text-stone-500">Either choice can be undone.</p>
        </Modal>
      )}

      {importErrors && (
        <Modal title="Couldn't import route" onClose={() => setImportErrors(null)} footer={<Button onClick={() => setImportErrors(null)}>OK</Button>}>
          <p>The file was not loaded, and your current route is unchanged.</p>
          <ul className="list-disc space-y-1 pl-5 font-mono text-xs text-rose-200">
            {importErrors.map((err, i) => (
              <li key={i}>{err}</li>
            ))}
          </ul>
        </Modal>
      )}

      {helpOpen && (
        <Modal title="Shortcuts & gestures" onClose={() => setHelpOpen(false)}>
          <p>In every step you can zoom, pan, undo and redo.</p>
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2">
            <Shortcut k="Drag photo">Pan (or hold Space / middle mouse)</Shortcut>
            <Shortcut k="Wheel / pinch">Zoom · 0 to fit</Shortcut>
            <Shortcut k="⌘Z / ⇧⌘Z">Undo / redo</Shortcut>
          </dl>
          <p>In Holds:</p>
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2">
            <Shortcut k="Tap a hold">Take it out of the route, or put it in</Shortcut>
            <Shortcut k="Tap the photo">Add a missing hold to the route</Shortcut>
            <Shortcut k="Long press">Open a hold’s details: start, finish, size, delete</Shortcut>
            <Shortcut k="Drag open hold">Move it · drag the white handle to resize</Shortcut>
            <Shortcut k="A / O">Add holds by tapping / outline a hold. Enter or the first point finishes an outline</Shortcut>
            <Shortcut k="S / F / R">Toggle start / finish / in-route for the open hold</Shortcut>
            <Shortcut k="Arrows">Nudge 1 px (Shift: 10 px)</Shortcut>
            <Shortcut k="[ / ]">Shrink / grow</Shortcut>
            <Shortcut k="⌘C / ⌘V">Copy the open hold and paste a duplicate of its shape and size</Shortcut>
            <Shortcut k="Del">Delete the open hold</Shortcut>
            <Shortcut k="Tap overlapping holds">Choose which one you meant. Nothing changes until you do</Shortcut>
            <Shortcut k="Tab to the photo">Arrows or Page Up / Down go to a hold · C goes to the next overlapping one · Enter taps it · ⇧Enter opens it</Shortcut>
            <Shortcut k="Esc">Close the details</Shortcut>
          </dl>
          <p>In Size, drag the climber to move it, and pinch it or drag its handle to resize it.</p>
          <p className="text-stone-500">Drop a photo or a .crux.json file anywhere to open it.</p>
        </Modal>
      )}

      {climberOpen && (
        <ClimberModal
          profile={climber}
          avatarColor={avatarColor}
          onSave={(p, color) => {
            setClimber(p)
            setAvatarColor(color)
            saveClimber(p)
            saveAvatarColor(color)
            // Not an undo step, but it changes what is saved, so it needs its own edit stamp.
            amend((r) => sessionWith(r, p, color))
          }}
          onClose={() => setClimberOpen(false)}
        />
      )}

      {routesOpen && (
        <RouteSwitcher
          openId={route.id}
          name={route.name}
          onRename={(name) => apply((r) => setMeta(r, { name }), { coalesceKey: 'meta:name' })}
          listRoutes={listRoutes}
          onCreate={createRoute}
          onSwitch={switchRoute}
          onDuplicate={duplicateOpenRoute}
          onDelete={deleteRoute}
          onChoosePhoto={() => {
            setRoutesOpen(false)
            choosePhoto()
          }}
          onClose={() => setRoutesOpen(false)}
        />
      )}

      <LibraryModal
        open={libraryOpen}
        onClose={() => setLibraryOpen(false)}
        onOpenClimb={openClimb}
        onLoadSample={loadRoute}
        onDelete={(id) => removeClimb(id)}
      />
    </div>
  )
}

function Shortcut({ k, children }: { k: string; children: React.ReactNode }) {
  return (
    <>
      <dt>
        <Kbd>{k}</Kbd>
      </dt>
      <dd className="text-stone-300">{children}</dd>
    </>
  )
}
