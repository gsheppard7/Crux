import { memo, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { moveDurations } from '../avatar/timing'
import { formatFeetInches, type ClimberProfile } from '../climber/profile'
import { buildContext } from '../planner/context'
import { planClient, type PlanClient } from '../planner/planClient'
import type { PlanBetaOptions } from '../planner/search'
import { planStamp } from '../planner/stamp'
import type { Beta, BetaStep, PlanResult } from '../planner/types'
import type { Route } from '../model/schema'
import { REDUCED_MOTION_QUERY, usePlayback } from '../state/usePlayback'
import { onAppHide } from '../state/useRouteEditor'
import { BarButton, StepBar, StudioSheet } from '../studio/StudioSteps'
import { useMediaQuery } from '../ui/useMediaQuery'
import { Button } from './form'

export interface BetaPlayback {
  beta: Beta | null
  time: number
  ctx: ReturnType<typeof buildContext> | null
}

function profileSignature(profile: ClimberProfile): string {
  return JSON.stringify(
    Object.entries(profile)
      .filter(([, value]) => value !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : 1)),
  )
}

/** The Beta step's controls: find, play and step. The rest is in a sheet. */
export function BetaPanel({
  route,
  profile,
  sessionStamp,
  initialPlan,
  initialBetaIndex,
  onEditClimber,
  onPlayback,
  onPlanSaved,
  visible = true,
  sheetHidden = false,
  onSheetOpen,
  client = planClient,
}: {
  /** False while another step or tab is open. Playback then waits. */
  visible?: boolean
  /** Something else is using the space over the photo. */
  sheetHidden?: boolean
  /** Called when the user opens the details. */
  onSheetOpen?: () => void
  /** Override for tests; defaults to the shared worker client. */
  client?: PlanClient
  route: Route
  profile: ClimberProfile
  /** When the parent loads a saved climb, pass `route.session?.stamp` to restore plan state. */
  sessionStamp: string
  initialPlan: PlanResult | null
  initialBetaIndex: number
  onEditClimber: () => void
  onPlayback: (p: BetaPlayback) => void
  onPlanSaved: (plan: PlanResult, betaIndex: number, stamp: string) => void
}) {
  const [result, setResult] = useState<PlanResult | null>(initialPlan)
  const [planningKey, setPlanningKey] = useState<string | null>(null)
  const [planError, setPlanError] = useState<{ key: string; message: string } | null>(null)
  const [betaIndex, setBetaIndex] = useState(initialBetaIndex)
  const [speed, setSpeed] = useState(1)
  const [detailsOpen, setDetailsOpen] = useState(false)
  const [savedStamp, setSavedStamp] = useState(sessionStamp)
  const stamp = useMemo(() => planStamp(route, profile), [route, profile])
  const profileKey = useMemo(() => profileSignature(profile), [profile])
  const requestKey = JSON.stringify([route.id, stamp, profileKey])
  if (planningKey !== null && planningKey !== requestKey) setPlanningKey(null)
  if (planError !== null && planError.key !== requestKey) setPlanError(null)
  const busy = planningKey === requestKey
  const error = planError?.key === requestKey ? planError.message : null
  const activeRef = useRef<{
    id: number
    controller: AbortController
    routeId: string
    stamp: string
    profileKey: string
  } | null>(null)
  const requestSeqRef = useRef(0)
  const mountedRef = useRef(true)
  const latestRef = useRef({ routeId: route.id, stamp, profileKey })
  const betas = result?.ok ? result.betas : result?.partial ? [result.partial] : []
  const beta = betas[Math.min(betaIndex, Math.max(0, betas.length - 1))] ?? null
  const stale = result !== null && savedStamp !== stamp

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      activeRef.current?.controller.abort()
      activeRef.current = null
    }
  }, [])

  useEffect(() => {
    latestRef.current = { routeId: route.id, stamp, profileKey }
    const active = activeRef.current
    if (active && (active.routeId !== route.id || active.stamp !== stamp || active.profileKey !== profileKey)) {
      active.controller.abort()
      activeRef.current = null
    }
  }, [route.id, stamp, profileKey])

  const cancel = () => {
    activeRef.current?.controller.abort()
    activeRef.current = null
    setPlanningKey(null)
    setPlanError(null)
  }

  const run = (opts?: PlanBetaOptions) => {
    activeRef.current?.controller.abort()
    const controller = new AbortController()
    const requestId = ++requestSeqRef.current
    const requestRouteId = route.id
    const requestStamp = stamp
    const requestProfileKey = profileKey
    const key = requestKey
    activeRef.current = { id: requestId, controller, routeId: requestRouteId, stamp: requestStamp, profileKey: requestProfileKey }
    setPlanError(null)
    setPlanningKey(key)
    void client
      .plan(route, profile, opts, controller.signal)
      .then((res) => {
        if (!mountedRef.current || activeRef.current?.id !== requestId) return
        if (
          latestRef.current.routeId !== requestRouteId ||
          latestRef.current.stamp !== requestStamp ||
          latestRef.current.profileKey !== requestProfileKey
        )
          return
        activeRef.current = null
        setPlanningKey(null)
        setPlanError(null)
        setResult(res)
        setBetaIndex(0)
        setSavedStamp(requestStamp)
        onPlanSaved(res, 0, requestStamp)
      })
      .catch((e) => {
        if (!mountedRef.current || activeRef.current?.id !== requestId) return
        if (controller.signal.aborted) return
        if (
          latestRef.current.routeId !== requestRouteId ||
          latestRef.current.stamp !== requestStamp ||
          latestRef.current.profileKey !== requestProfileKey
        )
          return
        activeRef.current = null
        setPlanningKey(null)
        setPlanError({ key, message: e instanceof Error ? e.message : 'Could not plan a beta.' })
      })
  }

  const hasHolds = route.holds.some((h) => h.inRoute)
  const find = busy ? (
    <BarButton label="Cancel beta planning" onClick={cancel}>
      Cancel
    </BarButton>
  ) : (
    <BarButton primary={!result || stale} disabled={!hasHolds} onClick={() => run()}>
      Find beta
    </BarButton>
  )

  if (!result) {
    return (
      <>
        {busy && !sheetHidden && (
          <div role="status" aria-live="polite" className="studio-panel px-4 py-2.5 text-sm text-stone-200">
            Planning beta…
          </div>
        )}
        {!busy && error && !sheetHidden && (
          <div role="alert" className="studio-panel px-4 py-2.5 text-sm text-rose-100">
            {error}
          </div>
        )}
        {!busy && !error && !hasHolds && !sheetHidden && (
          <div className="studio-panel px-4 py-2.5 text-sm text-stone-300">There are no holds in the route yet. Tap some in the Holds step first.</div>
        )}
        <StepBar label="Beta controls">
          {find}
          <BarButton onClick={onEditClimber}>Climber · {formatFeetInches(profile.heightM)}</BarButton>
        </StepBar>
      </>
    )
  }
  return (
    <BetaResult
      key={`${beta?.id ?? 'none'}-${sessionStamp}`}
      find={find}
      planning={busy}
      planError={error}
      result={result}
      betas={betas}
      beta={beta}
      betaIndex={betaIndex}
      setBetaIndex={(i) => {
        setBetaIndex(i)
        onPlanSaved(result, i, savedStamp)
      }}
      speed={speed}
      setSpeed={setSpeed}
      detailsOpen={detailsOpen}
      setDetailsOpen={(open) => {
        setDetailsOpen(open)
        if (open) onSheetOpen?.()
      }}
      stale={stale}
      visible={visible}
      sheetHidden={sheetHidden}
      route={route}
      profile={profile}
      onEditClimber={onEditClimber}
      onPlayback={onPlayback}
    />
  )
}

function BetaResult({
  find,
  planning,
  planError,
  result,
  betas,
  beta,
  betaIndex,
  setBetaIndex,
  speed,
  setSpeed,
  detailsOpen,
  setDetailsOpen,
  stale,
  visible,
  sheetHidden,
  route,
  profile,
  onEditClimber,
  onPlayback,
}: {
  find: ReactNode
  planning: boolean
  planError: string | null
  detailsOpen: boolean
  setDetailsOpen: (open: boolean) => void
  visible: boolean
  sheetHidden: boolean
  onEditClimber: () => void
  result: PlanResult
  betas: Beta[]
  beta: Beta | null
  betaIndex: number
  setBetaIndex: (i: number) => void
  speed: number
  setSpeed: (s: number) => void
  /** The route or climber no longer matches the plan. */
  stale: boolean
  route: Route
  profile: ClimberProfile
  onPlayback: (p: BetaPlayback) => void
}) {
  const count = beta?.steps.length ?? 0
  // An outdated beta drawn on the changed route would miss its holds, so hide the avatar.
  const ctx = useMemo(() => (beta && !stale ? buildContext(route, profile) : null), [beta, stale, route, profile])
  const durations = useMemo(() => (beta && ctx ? moveDurations(beta, ctx) : undefined), [beta, ctx])
  // Without steps the clock stands still, and goes on from the same time later.
  const playback = usePlayback(visible ? count : 0, speed, durations)
  const { setPlaying, setStep } = playback
  // iOS stops the frames in the background, and the first one afterwards would skip all that time.
  useEffect(() => onAppHide(() => setPlaying(false)), [setPlaying])
  // With reduced motion only settled positions are shown, also after a pause or a change of the setting.
  const reducedMotion = useMediaQuery(REDUCED_MOTION_QUERY)
  const time = reducedMotion ? Math.ceil(playback.time) : playback.time
  const step = beta?.steps[playback.stepIndex]
  const atEnd = time >= count
  /** Show the climber settled at the end of this move. */
  const showMove = useCallback((i: number) => setStep(i + 1), [setStep])
  const showDetails = detailsOpen && !sheetHidden
  const warnings = result.warnings.length

  useEffect(() => {
    onPlayback({ beta, time, ctx })
  }, [beta, time, ctx, onPlayback])
  // Without this, the climber stays drawn over the next route when that route has no beta.
  useEffect(() => () => onPlayback({ beta: null, time: 0, ctx: null }), [onPlayback])

  return (
    <>
    {/* What is playing now, in a strip that covers little of the photo. */}
    <div role="group" aria-label="Beta player" hidden={sheetHidden || detailsOpen} className="studio-panel px-4 pt-2.5 pb-2 text-sm">
      {planning && (
        <p role="status" aria-live="polite" className="text-amber-300">
          Planning beta…
        </p>
      )}
      {planError && (
        <p role="alert" className="text-rose-100">
          {planError}
        </p>
      )}
      {stale && <p className="text-orange-200">Route or climber changed — re-run to refresh. The climber is hidden until then.</p>}
      {!result.ok && <p className="font-medium text-rose-100">{result.reason}</p>}
      {beta && (
        <>
          <p className="flex items-baseline gap-2" aria-live={playback.playing ? 'off' : 'polite'}>
            {step && <span className="shrink-0 font-medium text-amber-400 tabular-nums">{stepName(step, count)}</span>}
            <span className="min-w-0 truncate font-semibold text-white" data-testid="current-move" title={step?.title}>
              {step?.title}
            </span>
          </p>
          <input
            type="range"
            aria-label="Playback position"
            aria-valuetext={step && `${stepName(step, count)}: ${step.title}`}
            min={0}
            max={count}
            step={reducedMotion ? 1 : 0.01}
            value={time}
            onChange={(e) => {
              playback.pause()
              playback.setTime(Number(e.target.value))
            }}
            className="block h-11 w-full cursor-pointer accent-amber-500"
          />
        </>
      )}
      <p className="text-xs text-stone-400">
        An estimate, not proof that a move is possible or safe.
        {warnings > 0 && <span className="text-orange-200"> {warnings === 1 ? '1 warning' : `${warnings} warnings`} in Details.</span>}
      </p>
    </div>

    <StudioSheet title="Beta details" hidden={!showDetails} onClose={() => setDetailsOpen(false)}>
    <div className="space-y-4 px-4 text-sm text-stone-300">
      {result.warnings.length > 0 && (
        <ul aria-label="Warnings" className="space-y-1 rounded-2xl bg-orange-400/10 px-3.5 py-2.5 text-orange-200">
          {result.warnings.map((w) => (
            <li key={w}>{w}</li>
          ))}
        </ul>
      )}
      {result.ok && betas.length > 1 && (
        <div className="flex flex-wrap gap-2">
          {betas.map((b, i) => (
            <button
              key={b.id}
              type="button"
              aria-pressed={i === betaIndex}
              onClick={() => setBetaIndex(i)}
              className={`min-h-11 rounded-full px-4 text-sm font-semibold ${i === betaIndex ? 'bg-amber-500 text-stone-950' : 'bg-white/10 text-stone-200 hover:bg-white/15'}`}
            >
              {b.label}
            </button>
          ))}
        </div>
      )}
      {beta && (
        <>
          <BetaDetails beta={beta} />
          {!result.ok && <p className="text-orange-200">This is only the furthest part that could be worked out. It does not reach the finish.</p>}
          {result.ok && betas.length === 1 && <p className="text-stone-400">No clearly different way up was found.</p>}
          <div className="flex flex-wrap items-center gap-2">
            <Button disabled={time <= 0} onClick={playback.first}>
              First
            </Button>
            <Button disabled={atEnd} onClick={playback.last}>
              Last
            </Button>
            <select
              className="h-11 rounded-full border-0 bg-white/10 px-3 text-sm font-semibold text-white"
              value={speed}
              onChange={(e) => setSpeed(Number(e.target.value))}
              aria-label="Playback speed"
            >
              {[0.5, 1, 1.5, 2].map((s) => (
                <option key={s} value={s}>
                  {s}×
                </option>
              ))}
            </select>
          </div>
          <StepList steps={beta.steps} current={playback.stepIndex} onStep={showMove} />
        </>
      )}
      <Button variant="ghost" onClick={onEditClimber}>
        Edit climber
      </Button>
      <PlanDetails result={result} />
    </div>
    </StudioSheet>

    <StepBar label="Beta controls">
      {find}
      {beta && (
        <>
          <BarButton label="Previous" disabled={playback.stepIndex === 0} onClick={playback.prev}>
            <Icon>
              <path d="M17 5.5v13L7 12z" />
            </Icon>
          </BarButton>
          <BarButton label={playback.playing ? 'Pause' : 'Play'} primary={!stale} onClick={playback.toggle}>
            <Icon>{playback.playing ? <path d="M8 5.5v13M16 5.5v13" strokeWidth={4} /> : <path d="M8 5.5v13L18.5 12z" />}</Icon>
          </BarButton>
          <BarButton label="Next" disabled={atEnd || count === 1} onClick={playback.next}>
            <Icon>
              <path d="M7 5.5v13L17 12z" />
            </Icon>
          </BarButton>
        </>
      )}
      <BarButton expanded={showDetails} onClick={() => setDetailsOpen(!showDetails)}>
        Details
      </BarButton>
    </StepBar>
    </>
  )
}

const stepName = (step: BetaStep, count: number) => (step.index === 0 ? 'Start' : `Step ${step.index} of ${count - 1}`)

/** Icon paths on a 24 × 24 grid. */
function Icon({ children }: { children: ReactNode }) {
  return (
    <svg viewBox="0 0 24 24" className="h-5 w-5" fill="currentColor" stroke="currentColor" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" aria-hidden="true">
      {children}
    </svg>
  )
}

const BetaDetails = memo(function BetaDetails({ beta }: { beta: Beta }) {
  return (
    <div className="space-y-2">
      <p className="text-stone-200">{beta.summary}</p>
      <p className="font-semibold text-white">Verdict: {beta.verdict}</p>
      {/* Plans saved by the older planner have none of these. */}
      {beta.crux && <p className="text-stone-200">{beta.crux}</p>}
      {beta.confidence && (
        <p className={beta.confidence === 'low' ? 'text-orange-200' : undefined}>
          {beta.confidence === 'low' ? 'Low confidence: check these parts on the wall first.' : 'Fair confidence, for an estimate from a photo.'}
        </p>
      )}
      {beta.doubts && beta.doubts.length > 0 && (
        <ul aria-label="Doubts" className="list-disc space-y-1 pl-4 text-stone-300">
          {beta.doubts.map((d) => (
            <li key={d}>{d}</li>
          ))}
        </ul>
      )}
      {beta.caveats.length > 0 && (
        <ul aria-label="Caveats" className="list-disc space-y-1 pl-4 text-stone-400">
          {beta.caveats.map((c) => (
            <li key={c}>{c}</li>
          ))}
        </ul>
      )}
      <p className="text-stone-400">This beta is an estimate. It does not show that a move is possible or safe.</p>
    </div>
  )
})

/** The clock changes every frame, but this renders again only when the current step does. */
const StepList = memo(function StepList({ steps, current, onStep }: { steps: BetaStep[]; current: number; onStep: (i: number) => void }) {
  return (
    // No height limit: the panel scrolls, and a second scroll area inside it would trap touches.
    <ol aria-label="Moves" className="space-y-1">
      {steps.map((s) => {
        const active = s.index === current
        const effort = s.effort ?? Math.max(s.statics.uMax, s.uMid ?? 0)
        return (
          <li key={s.index}>
            <button
              type="button"
              aria-current={active ? 'step' : undefined}
              onClick={() => onStep(s.index)}
              className={`flex min-h-11 w-full items-start gap-3 rounded-2xl px-3 py-2.5 text-left ${active ? 'bg-amber-500/15 ring-1 ring-amber-500/50' : 'hover:bg-white/5'}`}
            >
              <span
                className={`grid h-6 min-w-6 shrink-0 place-items-center rounded-full text-xs font-bold tabular-nums ${active ? 'bg-amber-500 text-stone-950' : 'bg-white/10 text-stone-300'}`}
              >
                {s.index}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block font-medium text-white">{s.title}</span>
                {s.detail[0] && <span className="mt-0.5 block text-xs text-stone-400">{s.detail[0]}</span>}
              </span>
              <span
                title={`Estimated effort: ${Math.round(effort * 100)}% of grip capacity`}
                className="mt-2 h-1.5 w-10 shrink-0 overflow-hidden rounded-full bg-white/10"
              >
                <span
                  className={`block h-full ${effort > 1 ? 'bg-rose-500' : effort > 0.75 ? 'bg-orange-400' : 'bg-emerald-400'}`}
                  style={{ width: `${Math.min(100, effort * 100)}%` }}
                />
              </span>
            </button>
          </li>
        )
      })}
    </ol>
  )
})

const PlanDetails = memo(function PlanDetails({ result }: { result: PlanResult }) {
  const diagnostics = result.ok ? [] : result.diagnostics
  return (
    <details className="text-xs text-stone-400">
      <summary className="flex min-h-11 cursor-pointer items-center font-medium">{diagnostics.length > 0 ? 'Why it stopped' : 'Planning details'}</summary>
      {diagnostics.length > 0 && (
        <ul className="mb-2 list-disc space-y-1 pl-4">
          {diagnostics.map((d) => (
            <li key={d}>{d}</li>
          ))}
        </ul>
      )}
      <p>
        Searched {result.stats.expanded} positions in {result.stats.ms} ms
      </p>
    </details>
  )
})
