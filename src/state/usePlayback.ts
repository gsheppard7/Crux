import { useCallback, useEffect, useState } from 'react'
import { useMediaQuery } from '../ui/useMediaQuery'

export const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)'

/**
 * Continuous playback clock over `stepCount` steps. Step `i` moves during
 * [i, i + 1), so `time === stepCount` is the settled final pose. Remount (via a
 * React key) when the sequence identity changes so the clock resets cleanly.
 *
 * With reduced motion the clock keeps the same pace but jumps from one settled
 * pose to the next, with no frames in between.
 */
export function usePlayback(stepCount: number, speed = 1) {
  const [time, setTime] = useState(0)
  const [playing, setPlaying] = useState(false)
  const reducedMotion = useMediaQuery(REDUCED_MOTION_QUERY)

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
      const timer = window.setInterval(() => {
        if (show(Math.floor(t) + 1)) window.clearInterval(timer)
      }, 1000 / speed)
      return () => window.clearInterval(timer)
    }

    let raf = 0
    let last: number | null = null
    const tick = (now: number) => {
      const dt = last === null ? 0 : ((now - last) / 1000) * speed
      last = now
      if (!show(t + dt)) raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
    // Intentionally omit `time`: we capture the start value when play begins.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing, stepCount, speed, reducedMotion])

  const stepIndex = Math.min(Math.max(0, stepCount - 1), Math.max(0, Math.floor(time)))
  /** Go to the start of step `i`. `stepCount` is the end of the last step. */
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
    next: () => setStep(stepIndex + 1),
    prev: () => setStep(time >= stepCount ? stepCount - 1 : stepIndex - 1),
    first: () => setStep(0),
    last: () => setStep(stepCount),
  }
}
