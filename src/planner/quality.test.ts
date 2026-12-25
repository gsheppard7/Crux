import { describe, expect, it } from 'vitest'
import { DEFAULT_CLIMBER } from '../climber/profile'
import { sampleRoutes } from '../samples/sampleRoutes'
import { planBeta } from './search'

/** Checks that results are sensible, not only legal. */
const warmUp = sampleRoutes[0]

function bestBeta(fingerStrength: number) {
  const res = planBeta(warmUp.load(), { ...DEFAULT_CLIMBER, fingerStrength }, { maxBetas: 1 })
  if (!res.ok) throw new Error(res.reason)
  return res.betas[0]
}

describe('beta quality on the V1 warm-up', () => {
  it('is a V1 jug ladder', () => {
    expect(warmUp.grade).toBe('V1')
  })

  it('stays well inside a V5 climber’s limits instead of taking the shortest line', () => {
    const beta = bestBeta(DEFAULT_CLIMBER.fingerStrength)
    expect(beta.maxEffort).toBeLessThan(0.6)
    expect(beta.verdict).toBe('Comfortable for you')
  })

  it('never gets harder or costlier as fingers get stronger', () => {
    const betas = [0.1, 0.5, 1].map(bestBeta)
    for (let i = 1; i < betas.length; i++) {
      expect(betas[i].maxEffort).toBeLessThanOrEqual(betas[i - 1].maxEffort)
      expect(betas[i].cost).toBeLessThanOrEqual(betas[i - 1].cost)
    }
  })
})
