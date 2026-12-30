import { clamp, imageToNormalized, normalizedToImage, normalizedToScreen, type Point, type Size, type ViewTransform } from '../model/coords'
import { setWall } from '../model/route'
import type { Route, Studio } from '../model/schema'

/**
 * Setting the wall scale with a climber drawn on the photo. The figure is as
 * tall as the climber, so its height in image pixels gives meters per pixel.
 * It assumes that the climber stands at the wall.
 */
export interface Figure {
  /** Where the feet are, normalized. */
  u: number
  v: number
  /** Feet to top of head, in image pixels. */
  heightPx: number
}

/** Until the user sizes it, the figure is never taller than this share of the photo. */
export const MAX_START_SHARE = 0.45
const MIN_SHARE = 0.05
/** More than the whole photo, for a close-up that shows less wall than the climber is tall. */
const MAX_SHARE = 1.5
/** To the left, so the figure covers less of the route. */
const START_U = 0.25
/** Near the bottom of the photo, when there is no floor line. */
const START_V = 0.96
const MIN_BOX_WIDTH_PX = 44

export const metersPerPixelFromFigure = (heightM: number, heightPx: number): number => heightM / heightPx
export const figureHeightPx = (heightM: number, metersPerPixel: number): number => heightM / metersPerPixel

/**
 * The figure for a climber of this height on the route's photo. With a known
 * wall scale its size follows from that, so a changed climber height redraws
 * the figure and leaves the wall alone.
 */
export function figureOf({ image, wall, studio }: Pick<Route, 'image' | 'wall' | 'studio'>, heightM: number): Figure {
  const full = figureHeightPx(heightM, wall.metersPerPixel)
  const heightPx = wall.scaleSource === 'default' ? Math.min(full, MAX_START_SHARE * image.height) : full
  if (studio?.figure) return { ...studio.figure, heightPx }
  // Low enough that the head is on the photo too.
  const v = clamp(wall.floorV ?? START_V, Math.min(1, heightPx / image.height), 1)
  return { u: START_U, v, heightPx }
}

/** Move the feet by a distance in image pixels, staying on the photo. */
export function moveFigure(figure: Figure, image: Size, by: Point): Figure {
  const feet = normalizedToImage(image, figure)
  return { ...figure, ...imageToNormalized(image, { x: feet.x + by.x, y: feet.y + by.y }) }
}

/** Make the figure this tall, in image pixels. The feet stay where they are. */
export function resizeFigure(figure: Figure, image: Size, heightPx: number): Figure {
  return { ...figure, heightPx: clamp(heightPx, MIN_SHARE * image.height, MAX_SHARE * image.height) }
}

/** The area on screen that belongs to the figure, at least one touch target wide. */
export function figureBox(figure: Figure, image: Size, t: ViewTransform): { left: number; top: number; width: number; height: number } {
  const feet = normalizedToScreen(t, image, figure)
  const height = figure.heightPx * t.scale
  const width = Math.max(MIN_BOX_WIDTH_PX, height * 0.36)
  return { left: feet.x - width / 2, top: feet.y - height, width, height }
}

/** Whether a point on screen is on the figure, with a margin for fingers. */
export function isOnFigure(figure: Figure, image: Size, t: ViewTransform, p: Point, margin = 0): boolean {
  const box = figureBox(figure, image, t)
  return (
    p.x >= box.left - margin && p.x <= box.left + box.width + margin && p.y >= box.top - margin && p.y <= box.top + box.height + margin
  )
}

/** Sizing the climber is studio work, so it also makes an older climb a draft. */
const NEW_STUDIO: Studio = { step: 'size', sizeSet: false, figure: null, postId: null }
const withStudio = (route: Route, patch: Partial<Studio>): Route => ({ ...route, studio: { ...(route.studio ?? NEW_STUDIO), ...patch } })

/** Stand the figure somewhere else. The scale stays, so a beta stays current. */
export const placeFigure = (route: Route, { u, v }: Figure): Route => withStudio(route, { figure: { u, v } })

/** Set the wall scale from the figure's size. `wallFrame`, and so the planner, uses it from then on. */
export function applyFigureScale(route: Route, figure: Figure, heightM: number): Route {
  const scaled = setWall(route, { metersPerPixel: metersPerPixelFromFigure(heightM, figure.heightPx), scaleSource: 'climber' })
  return withStudio(scaled, { sizeSet: true, figure: { u: figure.u, v: figure.v } })
}

/** The size on screen looks right. A scale that is already set, for example from an exact wall width, is kept as it is. */
export function acceptScale(route: Route, heightM: number): Route {
  const figure = figureOf(route, heightM)
  if (route.wall.scaleSource === 'default') return applyFigureScale(route, figure, heightM)
  return route.studio?.sizeSet ? route : withStudio(route, { sizeSet: true, figure: { u: figure.u, v: figure.v } })
}
