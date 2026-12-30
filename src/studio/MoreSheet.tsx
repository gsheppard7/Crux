import { useState } from 'react'
import { MenuItem, Segmented } from '../components/form'
import { HoldList } from '../components/HoldList'
import { IssuesPanel } from '../components/IssuesPanel'
import { RoutePanel } from '../components/RoutePanel'
import type { RouteIssue } from '../model/route'
import type { Hold, Route } from '../model/schema'
import type { CommitOptions } from '../state/useRouteEditor'
import { StudioSheet } from './StudioSteps'

export interface MoreAction {
  title: string
  detail?: string
  disabled?: boolean
  onClick: () => void
}

type Tab = 'actions' | 'wall' | 'holds' | 'checks'

/**
 * Everything that most climbs never need, away from the steps: files, exact
 * wall settings, the hold list and the checks.
 */
export function MoreSheet({
  open,
  onClose,
  actions,
  route,
  selected,
  issues,
  apply,
  onSelectHold,
}: {
  open: boolean
  onClose: () => void
  actions: MoreAction[]
  route: Route
  selected: Hold | undefined
  issues: RouteIssue[]
  apply: (fn: (r: Route) => Route, opts?: CommitOptions) => void
  /** Open the details of a hold in the list. */
  onSelectHold: (id: string) => void
}) {
  const [tab, setTab] = useState<Tab>('actions')
  const problems = issues.filter((i) => i.level !== 'info').length
  return (
    <StudioSheet title="More" hidden={!open} onClose={onClose}>
      <div className="px-3 pb-2">
        <Segmented
          ariaLabel="More sections"
          value={tab}
          onChange={setTab}
          options={[
            { value: 'actions', label: 'Actions' },
            { value: 'wall', label: 'Wall' },
            { value: 'holds', label: 'Holds' },
            { value: 'checks', label: problems > 0 ? `Checks (${problems})` : 'Checks' },
          ]}
        />
      </div>
      {/* The tabs are hidden, not removed, so nothing entered in them is lost. */}
      <div role="group" aria-label="More actions" hidden={tab !== 'actions'} className="px-1">
        {actions.map((a) => (
          <MenuItem
            key={a.title}
            title={a.title}
            detail={a.detail}
            disabled={a.disabled}
            onClick={() => {
              onClose()
              a.onClick()
            }}
          />
        ))}
      </div>
      <div hidden={tab !== 'wall'}>
        <RoutePanel route={route} selected={selected} apply={apply} />
      </div>
      <div hidden={tab !== 'holds'}>
        <HoldList route={route} selectedId={selected?.id ?? null} onSelect={(id) => id && onSelectHold(id)} apply={apply} />
      </div>
      <div hidden={tab !== 'checks'}>
        <IssuesPanel issues={issues} onSelect={onSelectHold} />
      </div>
    </StudioSheet>
  )
}
