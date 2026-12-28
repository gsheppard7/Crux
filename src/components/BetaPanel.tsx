import { memo, useEffect, useMemo, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import type { ClimberProfile } from '../climber/profile'
import { buildContext } from '../planner/context'
import { planBeta, type PlanOptions } from '../planner/search'
import { planStamp } from '../planner/stamp'
import type { Beta, BetaStep, PlanResult } from '../planner/types'
import type { Route } from '../model/schema'
import { usePlayback } from '../state/usePlayback'
import { Button, Section } from './form'

export interface BetaPlayback {
  beta: Beta | null
  time: number
  ctx: ReturnType<typeof buildContext> | null
}

export function BetaPanel({
  route,
  profile,
  sessionStamp,
  initialPlan,
  initialBetaIndex,
  onEditClimber,
  onPlayback,
  onPlanSaved,
  controlsSlot = null,
}: {
  /** Where to show the playback controls instead of in the panel (phones: under the photo). */
  controlsSlot?: HTMLElement | null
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
  const [busy, setBusy] = useState(false)
  const [betaIndex, setBetaIndex] = useState(initialBetaIndex)
  const [speed, setSpeed] = useState(1)
  const [savedStamp, setSavedStamp] = useState(sessionStamp)
  const stamp = useMemo(() => planStamp(route, profile), [route, profile])
  const betas = result?.ok ? result.betas : result?.partial ? [result.partial] : []
  const beta = betas[Math.min(betaIndex, Math.max(0, betas.length - 1))] ?? null
  const stale = result !== null && savedStamp !== stamp

  const run = (opts?: PlanOptions) => {
    setBusy(true)
    window.setTimeout(() => {
      try {
        const res = planBeta(route, profile, opts)
        setResult(res)
        setBetaIndex(0)
        setSavedStamp(stamp)
        onPlanSaved(res, 0, stamp)
      } finally {
        setBusy(false)
      }
    }, 20)
  }

  return (
    <Section
      title="Beta"
      right={
        <button type="button" className="min-h-11 px-2 text-sm font-medium text-amber-400 hover:underline" onClick={onEditClimber}>
          Edit climber
        </button>
      }
    >
      <Button variant="primary" className="min-h-12 w-full rounded-2xl! text-base! font-semibold!" disabled={busy} onClick={() => run()}>
        {busy ? 'Working…' : 'Find beta'}
      </Button>
      {stale && (
        <p className="rounded-2xl bg-orange-400/15 px-3.5 py-2.5 text-sm text-orange-200">
          Route or climber changed — re-run to refresh. The climber is hidden until then.
        </p>
      )}

      {result && (
        <BetaResult
          key={`${beta?.id ?? 'none'}-${sessionStamp}`}
          result={result}
          betas={betas}
          beta={beta}
          betaIndex={betaIndex}
          setBetaIndex={(i) => {
            setBetaIndex(i)
            if (result) onPlanSaved(result, i, savedStamp)
          }}
          speed={speed}
          setSpeed={setSpeed}
          stale={stale}
          route={route}
          profile={profile}
          onPlayback={onPlayback}
          controlsSlot={controlsSlot}
        />
      )}
    </Section>
  )
}

function BetaResult({
  result,
  betas,
  beta,
  betaIndex,
  setBetaIndex,
  speed,
  setSpeed,
  stale,
  route,
  profile,
  onPlayback,
  controlsSlot,
}: {
  controlsSlot: HTMLElement | null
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
  const playback = usePlayback(beta?.steps.length ?? 0, speed)
  // An outdated beta drawn on the changed route would miss its holds, so hide the avatar.
  const ctx = useMemo(() => (beta && !stale ? buildContext(route, profile) : null), [beta, stale, route, profile])

  useEffect(() => {
    onPlayback({ beta, time: playback.time, ctx })
  }, [beta, playback.time, ctx, onPlayback])
  // Without this, the climber stays drawn over the next route when that route has no beta.
  useEffect(() => () => onPlayback({ beta: null, time: 0, ctx: null }), [onPlayback])

  return (
    <div className="space-y-4 text-sm text-stone-300">
      {!result.ok && <p className="rounded-2xl bg-rose-500/15 px-3.5 py-2.5 font-medium text-rose-100">{result.reason}</p>}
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
          {controlsSlot ? (
            createPortal(<Player beta={beta} playback={playback} speed={speed} setSpeed={setSpeed} />, controlsSlot)
          ) : (
            <div className="sticky top-2 z-10 rounded-3xl border border-white/10 bg-stone-950/85 p-2 shadow-lg shadow-black/30 backdrop-blur-xl">
              <Player beta={beta} playback={playback} speed={speed} setSpeed={setSpeed} />
            </div>
          )}
          <BetaDetails beta={beta} />
          <StepList steps={beta.steps} current={playback.stepIndex} onStep={playback.setStep} />
        </>
      )}
      <PlanDetails result={result} />
    </div>
  )
}

const stepName = (step: BetaStep, count: number) => (step.index === 0 ? 'Start' : `Step ${step.index} of ${count - 1}`)

function Player({
  beta,
  playback,
  speed,
  setSpeed,
}: {
  beta: Beta
  playback: ReturnType<typeof usePlayback>
  speed: number
  setSpeed: (s: number) => void
}) {
  const count = beta.steps.length
  const step = beta.steps[playback.stepIndex]
  const atStart = playback.time <= 0
  const atEnd = playback.time >= count
  return (
    <div role="group" aria-label="Beta player">
      <p className="flex items-baseline gap-2 text-sm" aria-live={playback.playing ? 'off' : 'polite'}>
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
        step={0.01}
        value={playback.time}
        onChange={(e) => {
          playback.pause()
          playback.setTime(Number(e.target.value))
        }}
        className="block h-11 w-full cursor-pointer accent-amber-500"
      />
      <div className="flex flex-wrap items-center justify-between gap-0.5">
        <PlayerButton label="First" disabled={atStart} onClick={playback.first}>
          <path d="M6 5v14M19 5.5v13L9 12z" />
        </PlayerButton>
        <PlayerButton label="Previous" disabled={atStart} onClick={playback.prev}>
          <path d="M17 5.5v13L7 12z" />
        </PlayerButton>
        <PlayerButton label={playback.playing ? 'Pause' : 'Play'} primary onClick={playback.toggle}>
          {playback.playing ? <path d="M8 5.5v13M16 5.5v13" strokeWidth={4} /> : <path d="M8 5.5v13L18.5 12z" />}
        </PlayerButton>
        <PlayerButton label="Next" disabled={atEnd} onClick={playback.next}>
          <path d="M7 5.5v13L17 12z" />
        </PlayerButton>
        <PlayerButton label="Last" disabled={atEnd} onClick={playback.last}>
          <path d="M18 5v14M5 5.5v13L15 12z" />
        </PlayerButton>
        <select
          className="h-11 rounded-full border-0 bg-white/10 px-1.5 text-sm font-semibold text-white"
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
    </div>
  )
}

function PlayerButton({
  label,
  primary,
  disabled,
  onClick,
  children,
}: {
  label: string
  primary?: boolean
  disabled?: boolean
  onClick: () => void
  /** Icon paths on a 24 × 24 grid. */
  children: ReactNode
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={onClick}
      className={`grid h-11 shrink-0 place-items-center rounded-full disabled:opacity-35 ${
        primary ? 'w-12 bg-amber-500 text-stone-950 hover:bg-amber-400' : 'w-9 text-white hover:bg-white/10 max-md:w-11'
      }`}
    >
      <svg viewBox="0 0 24 24" className="h-5 w-5" fill="currentColor" stroke="currentColor" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" aria-hidden="true">
        {children}
      </svg>
    </button>
  )
}

const BetaDetails = memo(function BetaDetails({ beta }: { beta: Beta }) {
  return (
    <div className="space-y-2">
      <p className="text-stone-200">{beta.summary}</p>
      <p className="font-semibold text-white">Verdict: {beta.verdict}</p>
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
        const effort = Math.max(s.statics.uMax, s.uMid ?? 0)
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
