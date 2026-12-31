import { beforeAll, describe, expect, it } from 'vitest'
import { DEFAULT_CLIMBER } from '../climber/profile'
import { planBeta } from '../planner/search'
import type { PlanResult } from '../planner/types'
import { shortClimb } from '../test/climb'
import { emptySession, playablePlan } from './session'

type Loose = Record<string, unknown>
type LoosePlan = Loose & { stats: Loose; betas: (Loose & { steps: (Loose & { contacts: Loose; pose: Loose; statics: Loose })[] })[] }

let plan: PlanResult
beforeAll(() => {
  plan = planBeta(shortClimb(), DEFAULT_CLIMBER)
  if (!plan.ok) throw new Error(plan.reason)
})

const open = (saved: unknown) => playablePlan({ ...emptySession(DEFAULT_CLIMBER), plan: saved })
const damaged = (change: (p: LoosePlan) => void) => {
  const copy = structuredClone(plan) as unknown as LoosePlan
  change(copy)
  return copy
}

describe('playablePlan', () => {
  it('opens a plan as it was planned, and as JSON brings it back', () => {
    expect(open(plan)).toBe(plan)
    const text = JSON.parse(JSON.stringify(plan)) as unknown
    expect(open(text)).toBe(text)
    if (!plan.ok) return
    const partial = { ok: false, reason: 'No way up', diagnostics: ['Too far'], warnings: [], partial: plan.betas[0], stats: plan.stats }
    expect(open(partial)).toBe(partial)
    expect(open({ ...partial, partial: null })).not.toBeNull()
  })

  it('opens a plan from before the movement model', () => {
    const old = damaged((p) => {
      for (const beta of p.betas) {
        for (const key of ['crux', 'confidence', 'doubts']) delete beta[key]
        for (const step of beta.steps) for (const key of ['prep', 'fatigue', 'effort']) delete step[key]
      }
    })
    expect(open(old)).toBe(old)
  })

  it.each<[string, (p: LoosePlan) => void]>([
    ['steps that are not a list', (p) => Object.assign(p.betas[0], { steps: { length: 2 } })],
    ['no steps', (p) => (p.betas[0].steps = [])],
    ['a step that is null', (p) => p.betas[0].steps.splice(1, 1, null as never)],
    ['a hand on an object', (p) => (p.betas[0].steps[1].contacts.LH = { id: 's' })],
    ['a hand contact missing', (p) => delete p.betas[0].steps[1].contacts.RH],
    ['a foot on a bare ID', (p) => (p.betas[0].steps[1].contacts.LF = 'f1')],
    ['a foothold without an ID', (p) => (p.betas[0].steps[1].contacts.LF = { kind: 'hold' })],
    ['a smear without a place', (p) => (p.betas[0].steps[1].contacts.RF = { kind: 'smear', x: 'left', y: 1 })],
    ['a limb that does not exist', (p) => (p.betas[0].steps[1].limb = 'tail')],
    ['a title that is not text', (p) => (p.betas[0].steps[1].title = { en: 'Reach' })],
    ['a detail that is not text', (p) => (p.betas[0].steps[1].detail = [{}])],
    ['steps out of order', (p) => (p.betas[0].steps[1].index = 7)],
    ['a body without a place', (p) => (p.betas[0].steps[1].pose.x = null)],
    ['an effort that is text', (p) => (p.betas[0].steps[1].statics.uMax = 'high')],
    ['a damaged pose for the release', (p) => (p.betas[0].steps[1].prep = { shiftM: 0.1 })],
    ['a label that is not text', (p) => (p.betas[0].label = {})],
    ['a doubt that is not text', (p) => (p.betas[0].doubts = [{}])],
    ['a caveat that is not text', (p) => (p.betas[0].caveats = [null])],
    ['a warning that is not text', (p) => (p.warnings = [{}])],
    ['search figures that are not numbers', (p) => (p.stats.ms = {})],
  ])('leaves out a plan with %s', (_name, change) => {
    expect(open(damaged(change))).toBeNull()
  })
})
