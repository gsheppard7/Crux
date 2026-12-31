import { DetectPanel, type DetectPanelProps } from '../components/DetectPanel'
import type { Tool } from '../components/EditorCanvas'
import { Button, Field, inputClass } from '../components/form'
import { diameterCm, holdName } from '../components/holdHits'
import { HoldInspector } from '../components/HoldInspector'
import { reviewStep, uncertainHolds, type HoldReview } from '../integration/holdTools'
import { confirmHold, mergeHolds, removeHold } from '../model/route'
import { HOLD_TYPES, type Hold, type HoldType, type Route } from '../model/schema'
import type { CommitOptions } from '../state/useRouteEditor'
import { HOLD_TYPE_LABELS } from '../ui/theme'
import { BarButton, StepBar, StudioSheet } from './StudioSteps'

type Apply = (fn: (r: Route) => Route, opts?: CommitOptions) => void

interface Props extends Omit<DetectPanelProps, 'children' | 'sheetHidden'> {
  /** The hold whose details are open. */
  selected: Hold | undefined
  onSelect: (id: string | null) => void
  apply: Apply
  tool: Tool
  onToolChange: (tool: Tool) => void
  onChoosePhoto: () => void
  onOpenClimbs: () => void
  /** Something else is using the space over the photo. */
  sheetHidden: boolean
  /** Set while the user checks the uncertain holds. The canvas highlights the current one. */
  review: HoldReview | null
  onReview: (review: HoldReview | null) => void
}

/** Holds: choose the color, detect again, check uncertain holds, and add or outline what is missing. Tapping is handled by the canvas. */
export function HoldsStep({
  selected,
  onSelect,
  apply,
  tool,
  onToolChange,
  onChoosePhoto,
  onOpenClimbs,
  sheetHidden,
  review,
  onReview,
  ...detect
}: Props) {
  const { route, pickMode, onRequestPick, onSheetOpen } = detect
  const details = selected && !sheetHidden && (
    <StudioSheet title={`Hold ${selected.label || selected.id}`} onClose={() => onSelect(null)}>
      <HoldInspector key={selected.id} route={route} hold={selected} apply={apply} onSelect={onSelect} />
    </StudioSheet>
  )
  if (!route.image.dataUrl) {
    return (
      <>
        {details}
        <StepBar label="Holds controls">
          <BarButton primary onClick={onChoosePhoto}>
            Choose photo
          </BarButton>
          <BarButton onClick={onOpenClimbs}>Open climbs</BarButton>
        </StepBar>
      </>
    )
  }
  const busyElsewhere = sheetHidden || selected !== undefined || tool === 'outline' || pickMode
  const uncertain = uncertainHolds(route)
  return (
    <>
      {details}
      {!review && !busyElsewhere && uncertain.length > 0 && (
        <div className="studio-review-open">
          <Button
            className="bg-stone-950/80! backdrop-blur-xl"
            aria-label={`Check ${uncertain.length} uncertain hold${uncertain.length === 1 ? '' : 's'}`}
            onClick={() => {
              onSheetOpen?.()
              onReview({ id: uncertain[0].id })
            }}
          >
            Check {uncertain.length} unsure
          </Button>
        </div>
      )}
      {review && !busyElsewhere && <UncertainHolds route={route} review={review} onReview={onReview} apply={apply} />}
      <DetectPanel
        {...detect}
        onRequestPick={() => {
          onToolChange('tap')
          onRequestPick()
        }}
        sheetHidden={busyElsewhere || review !== null}
      >
        <BarButton label="Add holds by tapping" pressed={tool === 'tap' && !pickMode} onClick={() => onToolChange('tap')}>
          Add
        </BarButton>
        <BarButton label="Outline a hold" pressed={tool === 'outline'} onClick={() => onToolChange('outline')}>
          Outline
        </BarButton>
      </DetectPanel>
    </>
  )
}

/** One uncertain hold at a time. Each answer is one undo step and goes on to the next hold. */
function UncertainHolds({ route, review, onReview, apply }: { route: Route; review: HoldReview; onReview: (review: HoldReview | null) => void; apply: Apply }) {
  const close = () => onReview(null)
  const step = reviewStep(route, review)
  if (!step) {
    return (
      <StudioSheet title="Check holds" onClose={close}>
        <div className="space-y-3 px-4">
          <p aria-live="polite" className="text-sm text-stone-200">
            No uncertain holds left.
          </p>
          <Button variant="primary" onClick={close}>
            Done
          </Button>
        </div>
      </StudioSheet>
    )
  }

  const { hold, index, total, nextId, partners, partner } = step
  const { id } = hold
  const settle = (fn: (r: Route) => Route) => {
    apply(fn)
    onReview({ id, next: nextId })
  }

  if (partner) {
    const other = partners[(partners.indexOf(partner) + 1) % partners.length]
    return (
      <StudioSheet title="Check holds" onClose={close}>
        <div className="space-y-3 px-4">
          <p aria-live="polite" className="text-sm text-stone-200">
            Merge {holdName(hold)} with {holdName(partner)}? Both are highlighted, and become one hold.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button variant="primary" onClick={() => settle((r) => mergeHolds(r, id, partner.id))}>
              Merge both
            </Button>
            {partners.length > 1 && <Button onClick={() => onReview({ id, mergeWith: other.id })}>Another hold</Button>}
            <Button variant="ghost" onClick={() => onReview({ id })}>
              Back
            </Button>
          </div>
        </div>
      </StudioSheet>
    )
  }

  return (
    <StudioSheet title="Check holds" onClose={close}>
      <div className="space-y-2 px-4">
        <p aria-live="polite" className="text-sm text-stone-200">
          <b>{holdName(hold)}</b>, {index + 1} of {total}. About {diameterCm(route, hold)} cm across. Its type is a guess.
        </p>
        <Field label="Type">
          {(fieldId) => (
            <select id={fieldId} className={inputClass} value={hold.type} onChange={(e) => settle((r) => confirmHold(r, id, e.target.value as HoldType))}>
              {HOLD_TYPES.map((t) => (
                <option key={t} value={t}>
                  {HOLD_TYPE_LABELS[t]}
                </option>
              ))}
            </select>
          )}
        </Field>
        <div className="grid grid-cols-2 gap-2">
          <Button onClick={() => settle((r) => confirmHold(r, id, hold.type))}>Looks right</Button>
          <Button variant="primary" disabled={nextId === null} onClick={() => nextId && onReview({ id: nextId })}>
            Next
          </Button>
          <Button disabled={partners.length === 0} title="Join two halves of one hold" onClick={() => onReview({ id, mergeWith: partners[0].id })}>
            Merge…
          </Button>
          <Button variant="danger" onClick={() => settle((r) => removeHold(r, id))}>
            Delete
          </Button>
        </div>
      </div>
    </StudioSheet>
  )
}
