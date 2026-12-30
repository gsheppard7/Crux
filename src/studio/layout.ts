import type { CSSProperties } from 'react'

/**
 * Every fixed height of the climb studio, in CSS px. studio.css reads these as
 * custom properties, so the photo's share of the screen is decided only here.
 * Sheets lie over the photo's lower edge and take nothing from it.
 */
export const STUDIO_HEIGHTS = {
  /** Route name, undo, redo and More. Below the notch. */
  header: 50,
  /** The current step's own controls: one row of 44 px targets. */
  controls: 56,
  /** The four step buttons. */
  steps: 48,
} as const

/** The tallest a sheet may get. Longer content scrolls inside it. */
export const SHEET_MAX_HEIGHT = 280

/** The social tab bar under the studio. Its styles are in src/social/social.css; layout.test.ts checks that both agree. */
export const TAB_DOCK = { height: 64, gap: 8 } as const

/** The screen the studio is designed for, with the insets of an iPhone with a Dynamic Island. */
export const PHONE_SCREEN = { width: 390, height: 844 } as const
export const PHONE_SAFE_AREA = { top: 59, bottom: 34 } as const

/** The photo gets at least this share of the screen's height in every step. */
export const MIN_PHOTO_SHARE = 0.6

/** Height left for the photo, which is the same in every step. */
export function photoHeight(screen: { height: number } = PHONE_SCREEN, safeArea: { top: number; bottom: number } = PHONE_SAFE_AREA): number {
  const dock = TAB_DOCK.height + 2 * TAB_DOCK.gap + safeArea.bottom
  const { header, controls, steps } = STUDIO_HEIGHTS
  return screen.height - safeArea.top - header - controls - steps - dock
}

/** Set on the studio's root element. */
export const STUDIO_VARS = {
  '--studio-header': `${STUDIO_HEIGHTS.header}px`,
  '--studio-controls': `${STUDIO_HEIGHTS.controls}px`,
  '--studio-steps': `${STUDIO_HEIGHTS.steps}px`,
  '--studio-sheet-max': `${SHEET_MAX_HEIGHT}px`,
} as CSSProperties
