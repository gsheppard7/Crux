/**
 * jsdom has no `matchMedia`. Queries containing any of `matching` match.
 * Pass null to remove the stub. No layout is computed either way.
 */
export function stubMediaQueries(matching: string[] | null) {
  if (!matching) {
    Reflect.deleteProperty(window, 'matchMedia')
    return
  }
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    value: (query: string) => ({
      matches: matching.some((part) => query.includes(part)),
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    }),
  })
}
