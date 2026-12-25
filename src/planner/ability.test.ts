import { describe, expect, it } from 'vitest'
import { DEFAULT_CLIMBER as D, type ClimberProfile } from '../climber/profile'
import { sampleRoutes } from '../samples/sampleRoutes'
import { planBeta } from './search'

/** Being better at something must never cost a climber a route they could already climb. */
const plan = (sample: number, change: Partial<ClimberProfile>) => planBeta(sampleRoutes[sample].load(), { ...D, ...change }, { maxBetas: 1 })
const wider = (cm: number) => D.wingspanM + cm / 100

const [warmUp, crimps] = [0, 1]

describe('more ability never loses a route', () => {
  it.each<Partial<ClimberProfile>>([{ wingspanM: wider(25) }, { flexibility: 1 }, { fingerStrength: 1 }, { core: 1 }, { power: 1 }])(
    'V1 with %o',
    (change) => expect(plan(warmUp, change).ok).toBe(true),
  )

  it.each<[string, Partial<ClimberProfile>[]]>([
    ['wingspan', [{ wingspanM: wider(8) }, { wingspanM: wider(15) }, { wingspanM: wider(25) }]],
    ['flexibility', [{ flexibility: 0 }, { flexibility: 0.8 }, { flexibility: 1 }]],
  ])('V4 at every %s', (_, levels) => {
    for (const change of levels) expect({ ...change, ok: plan(crimps, change).ok }).toEqual({ ...change, ok: true })
  })

  // The V4 may be too hard at the bottom of these, but once it goes it must keep going.
  it.each<[string, Partial<ClimberProfile>[]]>([
    ['finger strength', [{ fingerStrength: 0.3 }, { fingerStrength: 0.5 }, { fingerStrength: 1 }]],
    ['core', [{ core: 0 }, { core: 0.3 }, { core: 1 }]],
    ['power', [{ power: 0.3 }, { power: 0.55 }, { power: 1 }]],
  ])('V4 as %s rises', (_, levels) => {
    const solved = levels.map((change) => plan(crimps, change).ok)
    expect(solved).toEqual([...solved].sort((a, b) => Number(a) - Number(b)))
    expect(solved.at(-1)).toBe(true)
  })
})

describe('why there is no beta', () => {
  it('blames holding on, not reach, when core strength is the limit', () => {
    const res = plan(crimps, { core: 0 })
    if (res.ok) throw new Error('expected the V4 to need some core')
    expect(res.diagnostics[0]).toMatch(/too hard to hold|can't let go|too hard to catch/)
  })
})
