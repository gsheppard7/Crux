import { act, renderHook } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { usePlayback } from './usePlayback'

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

  it('stays at zero when there is nothing to play', () => {
    const { result } = renderHook(() => usePlayback(0))
    act(() => result.current.last())
    expect(result.current.time).toBe(0)
    expect(result.current.stepIndex).toBe(0)
  })
})
