import type { HoldRole } from '../model/route'
import type { HoldType } from '../model/schema'

/** Bright enough to read over a photo, on top of the dark `MARKER_CASING`. */
export const ROLE_COLORS: Record<HoldRole, string> = {
  start: '#4ade80',
  finish: '#fb7185',
  'start-finish': '#4ade80',
  route: '#fde047',
  'off-route': '#cbd5e1',
}

/** Dark edge under hold markers and the climber, so they read on light and dark walls. */
export const MARKER_CASING = '#090c11'

/** Frosted surface for controls that float over the photo. */
export const GLASS =
  'rounded-2xl border border-white/15 bg-stone-950/65 text-white shadow-lg shadow-black/30 backdrop-blur-xl'

export const ROLE_LABELS: Record<HoldRole, string> = {
  start: 'Start',
  finish: 'Finish',
  'start-finish': 'Start + finish',
  route: 'Route',
  'off-route': 'Off route',
}

export const HOLD_TYPE_LABELS: Record<HoldType, string> = {
  jug: 'Jug',
  crimp: 'Crimp',
  edge: 'Edge',
  sloper: 'Sloper',
  pinch: 'Pinch',
  pocket: 'Pocket',
  undercling: 'Undercling',
  sidepull: 'Sidepull',
  volume: 'Volume',
  'foot-chip': 'Foot chip',
  unknown: 'Unknown',
}
