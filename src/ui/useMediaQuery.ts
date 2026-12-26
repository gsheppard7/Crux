import { useCallback, useSyncExternalStore } from 'react'

/** Narrow windows, plus phones held sideways. The width matches Tailwind's `md`. */
export const PHONE_QUERY = '(max-width: 47.99rem), (pointer: coarse) and (max-height: 31rem)'
/** The main pointer is a finger. */
export const TOUCH_QUERY = '(pointer: coarse)'

/** False where media queries are unavailable (tests), which gives the desktop layout. */
export function useMediaQuery(query: string): boolean {
  const subscribe = useCallback(
    (onChange: () => void) => {
      const list = window.matchMedia?.(query)
      list?.addEventListener('change', onChange)
      return () => list?.removeEventListener('change', onChange)
    },
    [query],
  )
  return useSyncExternalStore(subscribe, () => window.matchMedia?.(query)?.matches ?? false)
}
