import { beforeAll, describe, expect, it, vi } from 'vitest'
import { MIN_PHOTO_SHARE, PHONE_SAFE_AREA, PHONE_SCREEN, photoHeight, SHEET_MAX_HEIGHT, STUDIO_HEIGHTS, STUDIO_VARS, TAB_DOCK } from './layout'

describe('studio heights', () => {
  it('leave at least 60% of a 390 × 844 screen for the photo', () => {
    expect(PHONE_SCREEN).toEqual({ width: 390, height: 844 })
    expect(MIN_PHOTO_SHARE * PHONE_SCREEN.height).toBeCloseTo(506.4, 6)
    expect(photoHeight()).toBeGreaterThanOrEqual(MIN_PHOTO_SHARE * PHONE_SCREEN.height)
  })

  it('add up to the whole screen', () => {
    const { header, controls, steps } = STUDIO_HEIGHTS
    const dock = TAB_DOCK.height + 2 * TAB_DOCK.gap + PHONE_SAFE_AREA.bottom
    expect(PHONE_SAFE_AREA.top + header + photoHeight() + controls + steps + dock).toBe(PHONE_SCREEN.height)
  })

  it('also hold on an iPhone 16 and on the older 390 × 844 phones with a smaller notch', () => {
    expect(photoHeight({ height: 852 })).toBeGreaterThanOrEqual(MIN_PHOTO_SHARE * 852)
    expect(photoHeight(PHONE_SCREEN, { top: 47, bottom: 34 })).toBeGreaterThanOrEqual(MIN_PHOTO_SHARE * 844)
  })

  it('leave room for 44 px targets, and sheets that show some of the photo', () => {
    for (const height of Object.values(STUDIO_HEIGHTS)) expect(height).toBeGreaterThanOrEqual(44)
    expect(photoHeight() - SHEET_MAX_HEIGHT).toBeGreaterThan(200)
  })
})

/** jsdom has no layout, so these check that the stylesheets use the values above. They do not measure a screen. */
describe('stylesheets', () => {
  let studio = ''
  let social = ''
  beforeAll(async () => {
    // Vitest empties imported CSS, so read the files. The app has no Node types.
    const fs = await vi.importActual<{ readFileSync: (path: string, encoding: 'utf8') => string }>('node:fs')
    studio = fs.readFileSync('src/components/studio.css', 'utf8')
    social = fs.readFileSync('src/social/social.css', 'utf8')
  })
  const rule = (selector: string) => {
    const start = studio.indexOf(`\n${selector} {`)
    expect(start, `${selector} is missing`).toBeGreaterThanOrEqual(0)
    return studio.slice(start, studio.indexOf('}', start))
  }

  it('take the studio heights from the custom properties', () => {
    expect(rule('.studio-header')).toContain('height: calc(var(--studio-header) + env(safe-area-inset-top, 0px))')
    expect(rule('.studio-controls')).toContain('height: var(--studio-controls)')
    expect(rule('.studio-steps')).toContain('height: var(--studio-steps)')
    for (const name of Object.keys(STUDIO_VARS)) expect(studio).toContain(`var(${name})`)
  })

  it('lay sheets and alerts over the photo instead of beside it', () => {
    expect(rule('.studio-panel')).toContain('position: absolute')
    expect(rule('.studio-panel')).toContain('max-height: var(--studio-sheet-max)')
    expect(rule('.studio-alerts')).toContain('position: absolute')
  })

  it('agree with the tab bar of the social screens', () => {
    const root = social.slice(0, social.indexOf('\n}'))
    expect(root).toContain(`--dock-height: ${TAB_DOCK.height}px;`)
    expect(root).toContain(`--dock-gap: ${TAB_DOCK.gap}px;`)
    expect(root).toContain('--dock-space: calc(var(--dock-height) + 2 * var(--dock-gap) + env(safe-area-inset-bottom, 0px))')
  })
})
