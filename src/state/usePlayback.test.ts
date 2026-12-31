import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { stubMediaQueries } from '../test/media'
import { usePlayback } from './usePlayback'

describe('usePlayback while playing', () => {
  let frame: FrameRequestCallback | null = null
  let now = 0
  /** Run the next animation frame, `ms` after the last one. */
  const nextFrame = (ms: number) =>
    act(() => {
      now += ms
      const run = frame
      frame = null
      run?.(now)
    })

  beforeEach(() => {
    frame = null
    now = 0
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      frame = cb
      return 1
    })
    vi.stubGlobal('cancelAnimationFrame', () => {
      frame = null
    })
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.useRealTimers()
    stubMediaQueries(null)
  })

  it('moves continuously, pauses in place, and resumes', () => {
    const { result } = renderHook(() => usePlayback(3))
    act(() => result.current.play())
    nextFrame(16)
    nextFrame(250)
    expect(result.current.time).toBeCloseTo(0.25, 6)

    act(() => result.current.pause())
    expect(result.current.playing).toBe(false)
    expect(frame).toBeNull()
    act(() => result.current.toggle())
    nextFrame(5000)
    nextFrame(500)
    expect(result.current.time).toBeCloseTo(0.75, 6)
  })

  it('follows the speed, stops at the end, and plays again from the start', () => {
    const { result, rerender } = renderHook(({ speed }) => usePlayback(2, speed), { initialProps: { speed: 1 } })
    act(() => result.current.play())
    nextFrame(16)
    nextFrame(500)
    rerender({ speed: 2 })
    nextFrame(16)
    nextFrame(250)
    expect(result.current.time).toBeCloseTo(1, 6)

    nextFrame(5000)
    expect(result.current.time).toBe(2)
    expect(result.current.playing).toBe(false)
    act(() => result.current.toggle())
    expect(result.current.time).toBe(0)
    expect(result.current.playing).toBe(true)
  })

  it('gives each step its own length, also when the array is new with every render', () => {
    const { result } = renderHook(() => usePlayback(3, 1, [0.5, 2, Number.NaN]))
    act(() => result.current.play())
    nextFrame(16)
    nextFrame(250)
    expect(result.current.time).toBeCloseTo(0.5, 6)
    // Past the end of the first step and into the second.
    nextFrame(1250)
    expect(result.current.time).toBeCloseTo(1.5, 6)
    nextFrame(1000)
    // A length that makes no sense counts as one second.
    nextFrame(500)
    expect(result.current.time).toBeCloseTo(2.5, 6)
    nextFrame(500)
    expect(result.current.time).toBe(3)
    expect(result.current.playing).toBe(false)
  })

  it('waits as long as each step takes when reduced motion is on', () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
    stubMediaQueries(['prefers-reduced-motion'])
    const { result } = renderHook(() => usePlayback(2, 1, [0.5, 2]))
    act(() => result.current.play())
    act(() => void vi.advanceTimersByTime(500))
    expect(result.current.time).toBe(1)
    act(() => void vi.advanceTimersByTime(1999))
    expect(result.current.time).toBe(1)
    act(() => void vi.advanceTimersByTime(1))
    expect(result.current.time).toBe(2)
    expect(result.current.playing).toBe(false)
  })

  it('steps between settled poses when reduced motion is on', () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
    stubMediaQueries(['prefers-reduced-motion'])
    const { result } = renderHook(() => usePlayback(3, 2))
    act(() => result.current.setTime(0.4))
    act(() => result.current.play())
    expect(frame).toBeNull()

    const seen: number[] = []
    for (let i = 0; i < 4; i++) {
      act(() => void vi.advanceTimersByTime(499))
      seen.push(result.current.time)
      act(() => void vi.advanceTimersByTime(1))
      seen.push(result.current.time)
    }
    expect(seen).toEqual([0.4, 1, 1, 2, 2, 3, 3, 3])
    expect(result.current.playing).toBe(false)
  })
})

describe('usePlayback', () => {
  it('reaches the settled end of the last step with Last and with Next', () => {
    const { result } = renderHook(() => usePlayback(3))
    act(() => result.current.last())
    expect(result.current.time).toBe(3)
    expect(result.current.stepIndex).toBe(2)

    act(() => result.current.setStep(2))
    expect(result.current.time).toBe(2)
    act(() => result.current.next())
    expect(result.current.time).toBe(3)
    act(() => result.current.next())
    expect(result.current.time).toBe(3)
  })

  it('steps back from the end to the start of the last step, then to the one before', () => {
    const { result } = renderHook(() => usePlayback(3))
    act(() => result.current.last())
    act(() => result.current.prev())
    expect(result.current.time).toBe(2)
    act(() => result.current.prev())
    expect(result.current.time).toBe(1)
  })

  it('names the step that a settled pose ends, and goes from one settled pose to the next', () => {
    const { result } = renderHook(() => usePlayback(4))
    const at = () => [result.current.time, result.current.stepIndex]
    act(() => result.current.next())
    expect(at()).toEqual([2, 1])
    act(() => result.current.next())
    expect(at()).toEqual([3, 2])
    // From halfway through a move, back to where it began.
    act(() => result.current.setTime(2.5))
    expect(at()).toEqual([2.5, 2])
    act(() => result.current.prev())
    expect(at()).toEqual([2, 1])
    act(() => result.current.prev())
    expect(at()).toEqual([1, 0])
  })

  it('stays at zero when there is nothing to play', () => {
    const { result } = renderHook(() => usePlayback(0))
    act(() => result.current.last())
    expect(result.current.time).toBe(0)
    expect(result.current.stepIndex).toBe(0)
  })
})
