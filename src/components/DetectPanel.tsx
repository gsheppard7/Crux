import { useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import type { DetectionResult, RouteProposal } from '../contracts/detection'
import type { Hold, Route } from '../model/schema'
import { classicalDetector } from '../integration/classicalDetector'
import { detectionToHolds } from '../integration/detectionToHolds'
import { hexToRgb, matchesNamedColor, NAMED_COLORS, type NamedColorName, type Rgb } from '../integration/holdColor'
import { holdsOfColor } from '../integration/holdTools'
import { loadImageData, runDetector } from '../integration/runDetector'
import { BarButton, StepBar, StudioSheet } from '../studio/StudioSteps'
import { Button, Field, Toggle } from './form'

/** The climb and photo a detection was made on. */
export interface DetectionSource {
  routeId: string
  photo: string | null
  /** Tells apart versions of a climb with the same ID and photo. */
  revision: number
}

export interface DetectionMeta {
  startHoldIds: string[]
  finishHoldIds: string[]
  /** Ignore the holds if the route has moved on from this. */
  source: DetectionSource
}

export interface DetectPanelProps {
  route: Route
  /** Changes when the route is replaced, a hold is removed or a wall setting changes. Results made before are dropped. */
  revision: number
  /** Called once a proposal is chosen. Parent merges holds / floorV into the route. */
  onApply: (holds: Hold[], floorV: number | null, replaceModelHolds: boolean, meta: DetectionMeta) => void
  /** Holds of this color are already on the photo, so they become the route without a detection. */
  onChooseColor: (holdIds: string[]) => void
  pickMode: boolean
  onRequestPick: () => void
  sampledColor: Rgb | null
  onClearSample: () => void
  /** Something else, such as a hold's details, is using the space over the photo. */
  sheetHidden?: boolean
  /** Called when the user opens one of this panel's sheets, or starts a detection that will. */
  onSheetOpen?: () => void
  /** More buttons for the same row. */
  children?: ReactNode
}

interface Run {
  source: DetectionSource
  result: DetectionResult
  includeOther: boolean
  /** Index of the applied proposal, or null while the user has not chosen. */
  chosen: number | null
}

/**
 * At or below this, ask the user to check the route. The grouping step gives at
 * most 0.8 to routes it had to separate by guesswork. Not calibrated on photos.
 */
const LOW_CONFIDENCE = 0.8

function rgbCss(c: Rgb): string {
  return `rgb(${Math.round(c.r)}, ${Math.round(c.g)}, ${Math.round(c.b)})`
}

const sourceOf = (route: Route, revision: number): DetectionSource => ({ routeId: route.id, photo: route.image.dataUrl, revision })
const sameSource = (a: DetectionSource, b: DetectionSource) => a.routeId === b.routeId && a.photo === b.photo && a.revision === b.revision

const countHolds = (n: number) => `${n} hold${n === 1 ? '' : 's'}`
const percent = (confidence: number) => `about ${Math.round(confidence * 100)}% confidence`

function colorLabel(hex: string | null): string {
  const rgb = hex === null ? null : hexToRgb(hex)
  return (rgb && NAMED_COLORS.find((c) => matchesNamedColor(rgb, c.name))?.label) ?? 'Unnamed color'
}

/** Where a proposal starts and finishes, to tell routes of one color apart. */
function describePath(result: DetectionResult, proposal: RouteProposal): string {
  const side = (ids: string[]) => {
    const us = result.holds.filter((h) => ids.includes(h.id)).map((h) => h.center.u)
    if (us.length === 0) return null
    const u = us.reduce((sum, x) => sum + x, 0) / us.length
    return u < 0.4 ? 'left' : u > 0.6 ? 'right' : 'middle'
  }
  const start = side(proposal.startIds)
  const finish = side(proposal.finishIds)
  return [start && `starts ${start}`, finish && `finishes ${finish}`].filter(Boolean).join(', ')
}

/** The Holds step's color choice and "Detect again", with their two sheets. */
export function DetectPanel({
  route,
  revision,
  onApply,
  onChooseColor,
  pickMode,
  onRequestPick,
  sampledColor,
  onClearSample,
  sheetHidden = false,
  onSheetOpen,
  children,
}: DetectPanelProps) {
  const [colorOpen, setColorOpen] = useState(false)
  const [namedFor, setNamedFor] = useState<{ routeId: string; name: NamedColorName } | null>(null)
  /** Another route is usually another color, so the choice ends with the route. */
  const named = namedFor?.routeId === route.id ? namedFor.name : null
  const [sensitivity, setSensitivity] = useState(0.55)
  const [keepOthers, setKeepOthers] = useState<boolean | null>(null)
  // With open feet, any hold on the photo can become a foothold in the beta, so there it stays the user's choice.
  const includeOther = keepOthers ?? route.footRule === 'route-only'
  const [replaceModel, setReplaceModel] = useState(true)
  const [advancedOpen, setAdvancedOpen] = useState(false)
  const advancedId = useId()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [lastRun, setLastRun] = useState<Run | null>(null)

  const current = sourceOf(route, revision)
  // Drop the result as soon as it no longer fits the route, so coming back does not revive it.
  const [seenSource, setSeenSource] = useState(current)
  if (!sameSource(seenSource, current)) {
    setSeenSource(current)
    setLastRun(null)
  }
  /** Counts photo and climb changes, so a detection still running notices a change that was reversed. */
  const latest = useRef({ source: current, changes: 0 })
  useLayoutEffect(() => {
    const source = sourceOf(route, revision)
    if (!sameSource(latest.current.source, source)) latest.current = { source, changes: latest.current.changes + 1 }
  })

  const canRun = Boolean(route.image.dataUrl) && !busy
  // Results for another photo or climb are never shown or applied.
  const run = lastRun && sameSource(lastRun.source, current) ? lastRun : null

  function dismiss() {
    setLastRun(null)
    setError(null)
  }

  function chooseColor(name: NamedColorName) {
    onClearSample()
    setNamedFor({ routeId: route.id, name })
    dismiss()
    const ids = holdsOfColor(route.holds, name)
    if (ids.length > 0) onChooseColor(ids)
  }

  function choose(from: Run, index: number) {
    const { holds, startHoldIds, finishHoldIds } = detectionToHolds(from.result, index, from.includeOther)
    setLastRun({ ...from, chosen: index })
    onApply(holds, from.result.wall.floorV, replaceModel, { startHoldIds, finishHoldIds, source: from.source })
  }

  async function detect() {
    const source = sourceOf(route, revision)
    if (!source.photo) return
    const { changes } = latest.current
    setColorOpen(false)
    setBusy(true)
    dismiss()
    try {
      const image = await loadImageData(source.photo)
      const result = await runDetector(classicalDetector, image, {
        color: sampledColor ? { rgb: sampledColor, tolerance: 18 } : named,
        sensitivity,
        includeOtherColors: includeOther,
        metersPerPixel: route.wall.metersPerPixel,
        wallAngleDeg: route.wall.angleDeg,
      })
      if (latest.current.changes !== changes) {
        setError('The photo, climb, holds or wall settings changed during detection, so the result was discarded. Tap Detect again.')
        return
      }
      const next: Run = { source, result, includeOther, chosen: null }
      if (result.routes.length === 1) choose(next, 0)
      else setLastRun(next)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Detection failed.')
    } finally {
      setBusy(false)
    }
  }

  const filtered = sampledColor !== null || named !== null
  const chosenColor = NAMED_COLORS.find((c) => c.name === named)
  const colorName = sampledColor ? 'from the photo' : (chosenColor?.label ?? 'Any color')
  const target = sampledColor ?? named
  const matching = target === null ? 0 : holdsOfColor(route.holds, target).length

  return (
    <>
    <StudioSheet title="Route color" hidden={!colorOpen || sheetHidden} onClose={() => setColorOpen(false)}>
      <div className="space-y-3 px-4">
        <div className="flex flex-wrap gap-1.5" role="listbox" aria-label="Named hold colors">
          <button
            type="button"
            role="option"
            aria-selected={!filtered}
            onClick={() => {
              onClearSample()
              setNamedFor(null)
            }}
            className={`h-11 rounded-full border-2 px-4 text-sm font-medium transition ${
              filtered ? 'border-stone-700 hover:border-stone-500' : 'border-amber-400 ring-1 ring-amber-400/40'
            }`}
          >
            Any color
          </button>
          {NAMED_COLORS.map((c) => {
            const selected = !sampledColor && named === c.name
            const count = holdsOfColor(route.holds, c.name).length
            return (
              <button
                key={c.name}
                type="button"
                role="option"
                aria-selected={selected}
                aria-label={c.label}
                title={`${c.label}: ${countHolds(count)} on the photo`}
                onClick={() => chooseColor(c.name)}
                className={`relative h-11 w-11 rounded-full border-2 transition ${
                  selected ? 'border-amber-400 ring-1 ring-amber-400/40' : 'border-stone-700 hover:border-stone-500'
                }`}
                style={{ backgroundColor: c.hex }}
              >
                {count > 0 && (
                  <span className="absolute -top-1 -right-1 grid h-5 min-w-5 place-items-center rounded-full bg-stone-950 px-1 text-[11px] font-bold text-white tabular-nums">
                    {count}
                  </span>
                )}
              </button>
            )
          })}
        </div>
        <p className="text-xs text-stone-400">
          {target === null
            ? 'Tap a color to make its holds the route. Detect again looks for every color.'
            : matching > 0
              ? `${countHolds(matching)} of this color on the photo. Detect again looks only for this color.`
              : 'No holds of this color on the photo yet. Tap Detect again to look only for this color.'}
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant={pickMode ? 'primary' : 'default'}
            onClick={() => {
              // The photo has to be in view to tap it.
              setColorOpen(false)
              onRequestPick()
            }}
            title="Tap the photo to sample a hold color"
          >
            {pickMode ? 'Tap the photo…' : 'Pick from photo'}
          </Button>
          {sampledColor && (
            <Button variant="ghost" onClick={onClearSample}>
              Clear sample
            </Button>
          )}
        </div>

      <div className="rounded-3xl bg-white/5 px-4">
        <button
          type="button"
          aria-expanded={advancedOpen}
          aria-controls={advancedId}
          onClick={() => setAdvancedOpen(!advancedOpen)}
          className="flex min-h-11 w-full items-center justify-between text-left text-sm font-medium text-stone-200"
        >
          Advanced settings
          <span aria-hidden="true" className={`text-xs text-stone-400 transition ${advancedOpen ? 'rotate-90' : ''}`}>
            ▸
          </span>
        </button>
        <div id={advancedId} hidden={!advancedOpen} className="space-y-2 pb-3">
          <Field label={`Sensitivity: ${sensitivity.toFixed(2)}`} hint="Higher finds more holds (and more noise).">
            {(id) => (
              <input
                id={id}
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={sensitivity}
                onChange={(e) => setSensitivity(Number(e.target.value))}
                className="min-h-11 w-full accent-amber-500"
              />
            )}
          </Field>
          <Toggle
            checked={includeOther}
            onChange={setKeepOthers}
            label="Include holds outside the route"
            title="Keep the other detected holds as off-route annotations"
          />
          <Toggle
            checked={replaceModel}
            onChange={setReplaceModel}
            label="Replace previous auto holds"
            title="Remove uncorrected auto-detected holds before applying"
          />
        </div>
      </div>
      </div>
    </StudioSheet>

    <StudioSheet title="Detection result" hidden={(!run && !error) || colorOpen || sheetHidden} onClose={dismiss}>
      <div aria-live="polite" className="space-y-2 px-4">
        {run && <RunSummary run={run} filtered={filtered} />}
        {run && run.chosen === null && run.result.routes.length > 0 && (
          <>
            <ul aria-label="Route proposals" className="space-y-1.5">
              {run.result.routes.map((p, i) => (
                <li key={p.id}>
                  <button
                    type="button"
                    onClick={() => choose(run, i)}
                    className="flex min-h-11 w-full items-center gap-3 rounded-2xl border border-white/10 bg-white/5 px-3 py-2.5 text-left hover:border-amber-500"
                  >
                    <span
                      aria-hidden="true"
                      className="h-6 w-6 shrink-0 rounded border border-stone-600"
                      style={{ backgroundColor: p.color ?? 'transparent' }}
                    />
                    <span className="min-w-0">
                      <span className="block text-sm font-medium text-stone-100">
                        {colorLabel(p.color)} · {countHolds(p.holdIds.length)}
                      </span>{' '}
                      <span className="block text-xs text-stone-400">{describePath(run.result, p)}</span>{' '}
                      <span className={`block text-xs ${p.confidence <= LOW_CONFIDENCE ? 'text-amber-200' : 'text-stone-400'}`}>
                        {percent(p.confidence)}
                        {p.confidence <= LOW_CONFIDENCE && ' (low)'}
                      </span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
            <p className="text-[11px] text-stone-500">Confidence is the detector’s own estimate, not measured accuracy.</p>
            <Button variant="ghost" onClick={() => setLastRun(null)}>
              Keep current holds
            </Button>
          </>
        )}
        {error && <p className="text-sm text-amber-200">{error}</p>}
      </div>

      {run && run.result.warnings.length > 0 && (
        <ul className="mt-2 space-y-1 px-4 text-[11px] leading-snug text-amber-200/90">
          {run.result.warnings.map((w) => (
            <li key={w}>⚠ {w}</li>
          ))}
        </ul>
      )}
    </StudioSheet>

    <StepBar label="Holds controls">
      <BarButton
        label={`Route color: ${colorName}`}
        expanded={colorOpen && !sheetHidden}
        onClick={() => {
          const show = !colorOpen || sheetHidden
          setColorOpen(show)
          if (show) onSheetOpen?.()
        }}
      >
        {filtered && (
          <span aria-hidden="true" className="studio-swatch" style={{ backgroundColor: sampledColor ? rgbCss(sampledColor) : chosenColor?.hex }} />
        )}
        Color
      </BarButton>
      <BarButton
        disabled={!canRun}
        onClick={() => {
          onSheetOpen?.()
          void detect()
        }}
      >
        {busy ? 'Detecting…' : 'Detect again'}
      </BarButton>
      {children}
    </StepBar>
    </>
  )
}

function RunSummary({ run, filtered }: { run: Run; filtered: boolean }) {
  const { routes, holds } = run.result
  if (routes.length === 0) {
    return (
      <p className="text-sm text-amber-200">
        No route found, so your holds were not changed.
        {holds.length > 0 && ` ${countHolds(holds.length)} seen, but not enough of one color to suggest a route.`}{' '}
        {filtered ? 'Try Any color, another color or a higher sensitivity.' : 'Try a higher sensitivity, or add holds by hand.'}
      </p>
    )
  }
  if (run.chosen === null) {
    return <p className="text-sm text-stone-200">Found {routes.length} possible routes. Choose the one you want to climb.</p>
  }
  const applied = routes[run.chosen]
  const others = holds.length - applied.holdIds.length
  return (
    <>
      <p className="text-sm text-stone-200">
        {colorLabel(applied.color)} route: {countHolds(applied.holdIds.length)}, {percent(applied.confidence)} (an estimate, not measured accuracy).
        {others > 0 && ` ${countHolds(others)} outside it ${run.includeOther ? 'added as off-route' : 'left out'}.`}
      </p>
      {applied.confidence <= LOW_CONFIDENCE && (
        <p className="text-sm text-amber-200">Low confidence. Check the holds, start and finish before finding beta.</p>
      )}
    </>
  )
}
