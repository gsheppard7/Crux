import { DetectPanel, type DetectPanelProps } from '../components/DetectPanel'
import type { Tool } from '../components/EditorCanvas'
import { HoldInspector } from '../components/HoldInspector'
import type { Hold, Route } from '../model/schema'
import type { CommitOptions } from '../state/useRouteEditor'
import { BarButton, StepBar, StudioSheet } from './StudioSteps'

interface Props extends Omit<DetectPanelProps, 'children' | 'sheetHidden'> {
  /** The hold whose details are open. */
  selected: Hold | undefined
  onSelect: (id: string | null) => void
  apply: (fn: (r: Route) => Route, opts?: CommitOptions) => void
  tool: Tool
  onToolChange: (tool: Tool) => void
  onChoosePhoto: () => void
  onOpenClimbs: () => void
  /** Something else is using the space over the photo. */
  sheetHidden: boolean
}

/** Holds: choose the color, detect again, and add or outline what is missing. Tapping is handled by the canvas. */
export function HoldsStep({ selected, onSelect, apply, tool, onToolChange, onChoosePhoto, onOpenClimbs, sheetHidden, ...detect }: Props) {
  const { route, pickMode, onRequestPick } = detect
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
  return (
    <>
      {details}
      <DetectPanel
        {...detect}
        onRequestPick={() => {
          onToolChange('tap')
          onRequestPick()
        }}
        sheetHidden={sheetHidden || selected !== undefined || tool === 'outline' || pickMode}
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
