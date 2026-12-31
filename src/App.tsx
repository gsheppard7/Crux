import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { Hold, Route, RouteImage } from './model/schema'
import { fitView, type ViewState } from './model/coords'
import {
  aspectRatioMismatch,
  clearHolds,
  createEmptyRoute,
  getHold,
  mergeDetected,
  duplicateHold,
  removeHold,
  replaceImage,
  toggleFinish,
  toggleInRoute,
  toggleStart,
  moveHold,
  updateHold,
  validateRoute,
  setSession,
} from './model/route'
import { sessionFromParts } from './model/session'
import { copyAsNewClimb } from './planner/stamp'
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
import { loadClimber, saveClimber, type ClimberProfile } from './climber/profile'
import { deleteClimb, loadClimb, nextEditStamp, saveClimb, savedEditStamp, type SaveOptions } from './lib/library'
import type { Rgb } from './integration/holdColor'
import { EditorCanvas, type Tool } from './components/EditorCanvas'
import { HoldInspector, Kbd } from './components/HoldInspector'
import { RoutePanel } from './components/RoutePanel'
import { HoldList } from './components/HoldList'
import { IssuesPanel } from './components/IssuesPanel'
import { BetaPanel, type BetaPlayback } from './components/BetaPanel'
import { ClimberModal } from './components/ClimberModal'
import { LibraryModal } from './components/LibraryModal'
import { DetectPanel, type DetectionMeta } from './components/DetectPanel'
import { AvatarOverlay } from './components/AvatarOverlay'
import { Modal } from './components/Modal'
import { Button, MenuItem } from './components/form'
import { EditToggle, PhoneHeader, StepBar } from './components/PhoneShell'
import { usePhotoScan, type ScanStatus } from './integration/usePhotoScan'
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

/** The headline and short status of the clean view. */
function studioStatus(route: Route, scan: ScanStatus, problems: number): { title: string; detail: string } {
  if (scan === 'scanning') return { title: 'Finding holds…', detail: 'Looking for the route in your photo.' }
  if (scan === 'none') return { title: 'No route found', detail: 'Tap Edit to choose a color or add holds.' }
  if (scan === 'failed') return { title: 'Scan failed', detail: 'Couldn’t scan this photo. Tap Edit to try again or add holds.' }
  if (route.holds.length === 0) {
    return route.image.dataUrl
      ? { title: 'No holds yet', detail: 'Tap Edit to detect or add holds.' }
      : { title: 'Start a climb', detail: 'Choose a wall photo to find its holds automatically.' }
  }
  const count = route.holds.filter((h) => h.inRoute).length
  const title = `${count} hold${count === 1 ? '' : 's'} on route`
  if (!route.image.dataUrl) return { title, detail: 'The wall photo is missing. Choose it to see the holds in place.' }
  if (scan === 'choices') return { title, detail: 'Best match selected. Tap Edit to change routes.' }
  if (problems > 0) return { title, detail: `${problems} thing${problems === 1 ? '' : 's'} to check before finding beta. Tap Edit.` }
  return { title, detail: 'Check the marked holds. Tap Edit to fix any mistakes.' }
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

export default function App({ initialRoute, active=true, onPost }: { initialRoute?: () => Route; active?:boolean; onPost?:(route:Route)=>void }) {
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
  const { route, routeForSave, revision, editedAt, draftCheck, apply, amend, replace, forget } = editor
  const reconciling = draftCheck !== 'done'
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [tool, setTool] = useState<Tool>('select')
  const phone = useMediaQuery(PHONE_QUERY)
  /** The manual editor is open. Otherwise the photo is read-only and the editing panels are hidden. */
  const [editing, setEditing] = useState(false)
  /** Only phones can hide the panel. */
  const [panelOpen, setPanelOpen] = useState(true)
  const [playbackSlot, setPlaybackSlot] = useState<HTMLDivElement | null>(null)
  const panelRef = useRef<HTMLDivElement>(null)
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

  // Debounced library autosave (full bundle: route + session).
  useEffect(() => {
    // An outdated draft must not be saved over the newer climb it is being compared with.
    if (reconciling) return
    const { route: r } = versionForSave
    unsavedClimbs.current.set(r.id, versionForSave)
    const timer = window.setTimeout(() => void persistClimb(versionForSave, { onlyExisting: looksUntouched(r) }), 1200)
    return () => window.clearTimeout(timer)
  }, [versionForSave, reconciling, persistClimb])
  useEffect(() => onAppHide(flushClimbs), [flushClimbs])

  const selected = getHold(route, selectedId)
  const issues = useMemo(() => validateRoute(route), [route])

  // View resets to "fit" whenever the image (or route) changes.
  const imageKey = `${route.id}|${route.image.width}x${route.image.height}`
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
      setSelectedId(null)
      setPhotoChoice(null)
      adoptSession(next)
      setToast({ message, tone: 'ok' })
      void persistClimb({ route: next, editedAt: nextEditStamp() })
      return true
    },
    [blockedByDraftCheck, replace, leaveOpenClimb, persistClimb, adoptSession],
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
      }
      if (direction === 'undo') undo(sessionNow.current)
      else redo(sessionNow.current)
    },
    [undoTarget, redoTarget, undo, redo, route, leaveOpenClimb, adoptSession],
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

  const removeClimb = useCallback(
    async (id: string) => {
      deletedClimbs.current.add(id)
      try {
        await deleteClimb(id)
      } catch (e) {
        deletedClimbs.current.delete(id)
        throw e
      }
      unsavedClimbs.current.delete(id)
      unparkClimb(id)
      clearFailure(id)
      forget(id, blankRoute())
      setToast({ message: 'Climb removed from library', tone: 'warn' })
    },
    [forget, clearFailure],
  )

  const applyDetected = useCallback(
    (holds: Hold[], floorV: number | null, replaceModelHolds: boolean, { startHoldIds, finishHoldIds, source }: DetectionMeta) => {
      const found = { holds, floorV, startHoldIds, finishHoldIds }
      // Checked here too, because a photo or climb change may be queued ahead of this edit.
      apply((r) => (r.id === source.routeId && r.image.dataUrl === source.photo ? mergeDetected(r, found, replaceModelHolds) : r), {
        ifRevision: source.revision,
      })
      setToast({ message: `Detected ${holds.length} hold${holds.length === 1 ? '' : 's'}`, tone: 'ok' })
    },
    [apply],
  )

  const { scan, status: scanStatus } = usePhotoScan(route, revision, applyDetected)

  const openEditor = () => {
    setEditing(true)
    setPanelOpen(true)
  }
  /** Every edit is already applied, so this only puts the tools away. */
  const closeEditor = useCallback(() => {
    setEditing(false)
    setPanelOpen(true)
    setPickMode(false)
    setTool('select')
    setSelectedId(null)
  }, [])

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
              ? { ...replaceImage(r, image, false), name: r.name === 'Untitled route' ? baseName(file.name) : r.name }
              : r,
          )
          scan(image, routeId)
          closeEditor()
          setToast({ message: `Loaded photo ${image.width}×${image.height}`, tone: 'ok' })
        } else {
          setPhotoChoice({ image, routeId })
        }
      } catch (e) {
        if (read === photoReads.current) setToast({ message: (e as Error).message, tone: 'error' })
      }
    },
    [apply, scan, closeEditor],
  )

  const handleJsonFile = useCallback(
    async (file: File) => {
      const text = await file.text()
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

  // Keyboard shortcuts. They all belong to the editor, so they do nothing outside it.
  const latest = useRef({ selectedId, route, tool })
  const clipboardId = useRef<string | null>(null)
  useEffect(() => {
    latest.current = { selectedId, route, tool }
  })
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!active || !editing || isTypingTarget(e.target)) return
      const mod = e.metaKey || e.ctrlKey
      const { selectedId, route, tool } = latest.current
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
        case 'v':
        case 'V':
          setTool('select')
          return
        case 'a':
        case 'A':
          setTool('add')
          return
        case 'o':
        case 'O':
          setTool('outline')
          return
        case '0':
          setView(fitView(route.image))
          return
        case 'Escape':
          setSelectedId(null)
          setTool('select')
          return
        case '?':
          setHelpOpen(true)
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
  }, [active, editing, apply, stepHistory, setView])

  // The selected hold's controls come first in the panel, so show them after a new selection.
  useEffect(() => {
    if (panelRef.current) panelRef.current.scrollTop = 0
  }, [editing, selectedId])

  const clearAllHolds = () => {
    apply(clearHolds)
    setSelectedId(null)
    setToast({ message: 'Cleared all holds (undo to restore)', tone: 'warn' })
  }

  const mismatch = pendingImage ? aspectRatioMismatch(route.image, pendingImage) : 0
  const hasPhoto = Boolean(route.image.dataUrl)
  const hasHolds = route.holds.length > 0
  const status = studioStatus(route, scanStatus, issues.filter((i) => i.level !== 'info').length)
  const toggle = {
    editing,
    onEdit: openEditor,
    onDone: closeEditor,
    needsEdit: scanStatus === 'none' || scanStatus === 'failed',
  }
  const postButton = onPost && !editing && (
    <button type="button" className="studio-post" disabled={!hasPhoto} onClick={() => onPost(routeForSave)}>
      Post
    </button>
  )
  return (
    // Inside the social app, the space around it ends above the tab bar, which handles the bottom inset.
    <div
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
          name={route.name}
          grade={route.grade}
          canUndo={editor.canUndo}
          canRedo={editor.canRedo}
          onUndo={() => stepHistory('undo')}
          onRedo={() => stepHistory('redo')}
          onSave={() => void saveClimbNow()}
          menu={[
            { title: 'Open climbs', detail: 'Saved climbs and samples', onClick: () => setLibraryOpen(true) },
            { title: 'Climber', detail: 'Body, strength and avatar color', onClick: () => setClimberOpen(true) },
            { title: 'Import JSON', onClick: () => jsonInput.current?.click() },
            { title: 'Export with photo', disabled: !route.image.dataUrl, onClick: () => exportRoute(true) },
            { title: 'Export without photo', onClick: () => exportRoute(false) },
            ...(editing ? [{ title: 'Clear holds', disabled: !hasHolds, onClick: clearAllHolds }] : []),
            { title: 'Help', detail: 'Gestures and shortcuts', onClick: () => setHelpOpen(true) },
          ]}
        />
      )}
      {phone && editor.draftStatus === 'failed' && (
        <div className="border-b border-amber-700 bg-amber-950 px-3 py-2 text-sm text-amber-100">Autosave failed. Export from the ⋯ menu to keep your work.</div>
      )}
      {/* Desktop toolbar. It stays mounted on phones because it also holds the file inputs. */}
      <header hidden={phone} className="safe-header flex flex-wrap items-center gap-2 border-b border-white/10 px-4 pb-2">
        <div className="mr-2 flex items-center gap-2">
          <img src="/favicon.svg" alt="" className="h-7 w-7" />
          <div className="leading-tight">
            <div className="text-sm font-bold tracking-wide">Crux</div>
            <div className="max-w-48 truncate text-xs text-stone-400" title={route.name}>
              {route.name}
              {route.grade ? ` · ${route.grade}` : ''}
            </div>
          </div>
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
        <Button onClick={() => imageInput.current?.click()} title="Upload a wall photo (or drop one anywhere)">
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
        <Button variant="ghost" onClick={() => setClimberOpen(true)} title="Edit climber body & strength">
          Climber
        </Button>
        <div className="mx-1 h-6 w-px bg-stone-700" />
        <Button variant="ghost" onClick={() => stepHistory('undo')} disabled={!editor.canUndo} title="Undo (⌘Z)">
          ↶ Undo
        </Button>
        <Button variant="ghost" onClick={() => stepHistory('redo')} disabled={!editor.canRedo} title="Redo (⇧⌘Z)">
          ↷ Redo
        </Button>
        {editing && (
          <Button variant="ghost" disabled={!hasHolds} onClick={clearAllHolds} title="Remove all holds from this route (undoable)">
            Clear holds
          </Button>
        )}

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
          <Button variant="ghost" onClick={() => setHelpOpen(true)} title="Keyboard shortcuts (? while editing)">
            ?
          </Button>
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

      {draftCheck === 'failed' && (
        <div role="alert" className="flex flex-wrap items-center gap-2 border-b border-amber-700 bg-amber-950 px-3 py-2 text-sm text-amber-100">
          <span className="min-w-0 flex-1">
            Could not check Climbs for a newer copy of this climb, so changes are not saved there. Try again, or keep this version, which replaces any
            saved copy.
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

      <div className="studio-body">
        <main className="studio-stage">
            <div className="relative min-h-0 min-w-0 flex-1">
              <EditorCanvas
                active={active}
                route={route}
                selectedId={selected?.id ?? null}
                onSelect={setSelectedId}
                tool={tool}
                onToolChange={setTool}
                view={view}
                onViewChange={setView}
                apply={apply}
                cancelEdit={editor.cancelEdit}
                compact={phone || !editing}
                readOnly={!editing}
                active={active}
                pickMode={pickMode}
                onPickColor={(rgb) => {
                  setSampledColor(rgb)
                  setPickMode(false)
                  setToast({ message: 'Sampled hold color from photo', tone: 'ok' })
                }}
                overlay={
                  playback.beta && playback.ctx && !editing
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
              {!hasPhoto && !hasHolds && !editing && <div className="studio-empty" aria-hidden="true" />}
              {scanStatus === 'scanning' && <div className="studio-scan" data-testid="scan-veil" aria-hidden="true" />}
            </div>
          {phone && <div ref={setPlaybackSlot} hidden={editing} data-testid="playback-slot" className="studio-playback" />}
        </main>

        <aside hidden={phone && !panelOpen} className="studio-panel" data-mode={editing ? 'edit' : 'view'} aria-label="Inspector">
          <div ref={panelRef} tabIndex={0} role="group" aria-label="Inspector content" className="inspector" data-testid="inspector-scroll">
          {/* The editing panels are hidden, not removed, so nothing entered in them is lost. */}
          <div className="review" data-status={scanStatus} hidden={editing && scanStatus !== 'scanning'}>
            <strong>{status.title}</strong>
            <p role="status">{status.detail}</p>
            {!editing && (phone || !hasPhoto) && (
              <div>
                <Button variant={hasPhoto || hasHolds ? 'default' : 'primary'} onClick={() => imageInput.current?.click()}>
                  {hasPhoto ? 'Choose another photo' : 'Choose photo'}
                </Button>
                <Button onClick={() => setLibraryOpen(true)}>Open climbs</Button>
              </div>
            )}
          </div>
          <div hidden={editing || !hasHolds}>
            <BetaPanel
              // A session without a plan has an empty stamp. Gaining one must not reset the panel.
              key={`beta-${route.id}-${route.session?.stamp || 'new'}`}
              route={route}
              profile={climber}
              sessionStamp={route.session?.stamp ?? ''}
              initialPlan={(route.session?.plan as PlanResult | null) ?? null}
              initialBetaIndex={route.session?.betaIndex ?? 0}
              onEditClimber={() => setClimberOpen(true)}
              onPlayback={onPlayback}
              onPlanSaved={handlePlanSaved}
              controlsSlot={phone ? playbackSlot : null}
            />
          </div>
          <div hidden={!editing} data-testid="manual-editor">
            <HoldInspector route={route} hold={selected} apply={apply} onSelect={setSelectedId} />
            <DetectPanel
              route={route}
              revision={editor.revision}
              onApply={applyDetected}
              pickMode={pickMode}
              onRequestPick={() => setPickMode(true)}
              sampledColor={sampledColor}
              onClearSample={() => setSampledColor(null)}
            />
            <HoldList route={route} selectedId={selected?.id ?? null} onSelect={setSelectedId} apply={apply} />
            <RoutePanel route={route} selected={selected} apply={apply} />
            <IssuesPanel issues={issues} onSelect={setSelectedId} />
          </div>
          </div>
          {!phone && (
            <div className="studio-controls">
              <EditToggle {...toggle} />
              {postButton}
            </div>
          )}
        </aside>
      </div>

      {phone && (
        <div className="studio-controls">
          <StepBar {...toggle} panelOpen={panelOpen} onTogglePanel={() => setPanelOpen(!panelOpen)} />
          {postButton}
        </div>
      )}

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
                  const fresh = createEmptyRoute({ image: pendingImage, name: baseName(pendingImage.name) })
                  if (loadRoute(fresh, 'New route started from photo')) {
                    scan(pendingImage, fresh.id)
                    closeEditor()
                  }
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
          <p>Tap Edit to use these. Pan, zoom and dropping a file always work.</p>
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2">
            <Shortcut k="A / O / V">Circle hold / outline hold / select</Shortcut>
            <Shortcut k="Click">Add: place a circle. Outline: add a corner; Enter or click the first point to finish</Shortcut>
            <Shortcut k="⌘C / ⌘V">Copy the selected hold and paste a duplicate of its shape and size</Shortcut>
            <Shortcut k="Double-click">Select tool: add a hold</Shortcut>
            <Shortcut k="Drag hold">Move it · drag the white handle to resize</Shortcut>
            <Shortcut k="Drag photo">Pan (or hold Space / middle mouse)</Shortcut>
            <Shortcut k="Wheel / pinch">Zoom at cursor · 0 to fit</Shortcut>
            <Shortcut k="Two fingers">Zoom and pan. A second finger cancels a hold you are adding or dragging</Shortcut>
            <Shortcut k="S / F / R">Toggle start / finish / in-route</Shortcut>
            <Shortcut k="Arrows">Nudge 1 px (Shift: 10 px)</Shortcut>
            <Shortcut k="[ / ]">Shrink / grow selected hold</Shortcut>
            <Shortcut k="Del">Delete selected hold</Shortcut>
            <Shortcut k="⌘Z / ⇧⌘Z">Undo / redo</Shortcut>
            <Shortcut k="Esc">Deselect</Shortcut>
          </dl>
          <p className="text-stone-500">Drop a photo or a .crux.json file anywhere to open it. Tap Done, then Find beta, to simulate a sequence.</p>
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

      <LibraryModal
        open={libraryOpen}
        onClose={() => setLibraryOpen(false)}
        onOpenClimb={openClimb}
        onLoadSample={loadRoute}
        onDelete={removeClimb}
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
