import { useCallback, useEffect, useRef, useState } from 'react'
import { useMediaQuery } from '../ui/useMediaQuery'

export const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)'

/**
 * The step to name and highlight at a playback time. A whole time shows a
 * settled pose, which belongs to the step that ends there, as in a post.
 */
export const stepAt = (time: number, stepCount: number) => Math.max(0, Math.min(stepCount - 1, Math.ceil(time) - 1))

/** Seconds that step `i` takes at normal speed. */
function secondsOf(durations: readonly number[] | undefined, i: number): number {
  const seconds = durations?.[i] ?? 1
  return seconds > 0 && Number.isFinite(seconds) ? seconds : 1
}

/** The playback time `seconds` after `t`, which can be several steps later. */
function advance(t: number, seconds: number, stepCount: number, durations: readonly number[] | undefined): number {
  if (!durations) return t + seconds
  let left = seconds
  let at = t
  while (at < stepCount) {
    const i = Math.floor(at)
    const length = secondsOf(durations, i)
    const rest = (i + 1 - at) * length
    if (left < rest) return at + left / length
    left -= rest
    at = i + 1
  }
  return at
}

/**
 * Continuous playback clock over `stepCount` steps. Step `i` moves during
 * [i, i + 1), so `time === stepCount` is the settled final pose. Remount (via a
 * React key) when the sequence identity changes so the clock resets cleanly.
 *
 * With reduced motion the clock keeps the same pace but jumps from one settled
 * pose to the next, with no frames in between.
 *
 * `durations` are the seconds each step takes at speed 1. Without them it is one.
 */
export function usePlayback(stepCount: number, speed = 1, durations?: readonly number[]) {
  const [time, setTime] = useState(0)
  const [playing, setPlaying] = useState(false)
  const reducedMotion = useMediaQuery(REDUCED_MOTION_QUERY)
  // In a ref, so a new array with every render does not restart the clock.
  const lengths = useRef(durations)
  useEffect(() => {
    lengths.current = durations
  }, [durations])

  useEffect(() => {
    if (!playing || stepCount <= 0) return
    // Play from the end starts over.
    let t = time >= stepCount ? 0 : time
    /** True when the end is reached. */
    const show = (next: number) => {
      t = Math.min(stepCount, next)
      setTime(t)
      if (t >= stepCount) setPlaying(false)
      return t >= stepCount
    }

    if (reducedMotion) {
      let timer = 0
      // Set again after each step, because the next one can take longer.
      const wait = () => {
        timer = window.setInterval(
          () => {
            window.clearInterval(timer)
            if (!show(Math.floor(t) + 1)) wait()
          },
          (1000 * secondsOf(lengths.current, Math.floor(t))) / speed,
        )
      }
      wait()
      return () => window.clearInterval(timer)
    }

    let raf = 0
    let last: number | null = null
    const tick = (now: number) => {
      const dt = last === null ? 0 : ((now - last) / 1000) * speed
      last = now
      if (!show(advance(t, dt, stepCount, lengths.current))) raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
    // Intentionally omit `time`: we capture the start value when play begins.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing, stepCount, speed, reducedMotion])

  const stepIndex = stepAt(time, stepCount)
  /** Go to the start of step `i`, which is the settled end of the one before. `stepCount` is the end of the last step. */
  const setStep = useCallback(
    (i: number) => {
      setPlaying(false)
      setTime(Math.min(Math.max(0, stepCount), Math.max(0, i)))
    },
    [stepCount],
  )
  const play = () => {
    if (stepCount <= 0) return
    // Show the first pose at once, instead of leaving the last one up until the first tick.
    if (time >= stepCount) setTime(0)
    setPlaying(true)
  }
  const pause = () => setPlaying(false)

  return {
    time,
    stepIndex,
    playing,
    setPlaying,
    setTime,
    setStep,
    play,
    pause,
    toggle: () => (playing ? pause() : play()),
    /** To the settled end of the next step, or of the one before. */
    next: () => setStep(stepIndex + 2),
    prev: () => setStep(stepIndex),
    first: () => setStep(0),
    last: () => setStep(stepCount),
  }
}
