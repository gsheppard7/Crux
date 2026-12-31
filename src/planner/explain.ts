import { HOLD_TYPE_LABELS } from '../ui/theme'
import { holdIdOf } from './patches'
import type { BetaStep, Contacts, FootContact, Limb, MoveKind, PlannerContext, PlannerHold, Pose, StanceId, Statics, StepPrep } from './types'

export const LIMB_NAMES: Record<Limb, string> = { LH: 'left hand', RH: 'right hand', LF: 'left foot', RF: 'right foot' }
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)

export function holdName(h: PlannerHold | undefined): string {
  if (!h) return 'hold'
  return `${h.label ? `#${h.label} ` : ''}${HOLD_TYPE_LABELS[h.type].toLowerCase()}`
}

export function effortLabel(u: number): string {
  if (u < 0.45) return 'easy'
  if (u < 0.7) return 'moderate'
  if (u < 0.88) return 'hard'
  if (u <= 1.0) return 'max effort'
  return 'beyond capacity'
}

function footText(f: FootContact, ctx: PlannerContext): string {
  if (!f) return 'free'
  if (f.kind === 'smear') return 'smearing'
  return `on ${holdName(ctx.byId.get(f.id))}`
}

export function feetSummary(c: Contacts, ctx: PlannerContext): string {
  return `Feet: left ${footText(c.LF, ctx)}, right ${footText(c.RF, ctx)}.`
}

/** Body-position hint for a directional hand hold, from its facing. */
function directionHint(h: PlannerHold, limb: Limb): string | null {
  const t = h.type
  if (t === 'undercling' || (h.facingDeg !== null && h.facingDeg >= 135 && h.facingDeg <= 225)) {
    return 'Undercling: keep it low relative to your body, get feet high and stand up into it.'
  }
  if (h.facingDeg !== null && ((h.facingDeg >= 45 && h.facingDeg < 135) || (h.facingDeg > 225 && h.facingDeg <= 315))) {
    const facesRight = h.facingDeg < 180
    const lean = facesRight ? 'left' : 'right'
    const gaston = (limb === 'LH' && !facesRight) || (limb === 'RH' && facesRight)
    return gaston
      ? `Gaston: elbow out, push ${facesRight ? 'right' : 'left'} against it while your body stays ${lean} of the hold.`
      : `Sidepull: lean ${lean} away from it and oppose with your feet.`
  }
  return null
}

const TYPE_HINT: Partial<Record<PlannerHold['type'], string>> = {
  crimp: 'Crimp it (half-crimp is kinder to fingers); hips close to the wall.',
  edge: 'Open-hand or half-crimp the edge.',
  sloper: 'Open hand, arm straight, hips low and under it; friction depends on body position.',
  pinch: 'Squeeze with the thumb; pinches are less direction-sensitive.',
  pocket: 'Choose the strongest fingers that fit.',
  jug: 'Good hold: a place to shake out.',
  volume: 'Use the volume’s edge or friction; it is always in play.',
}

export function stanceLabel(stance: StanceId | undefined): string {
  switch (stance) {
    case 'hip-in-L':
      return 'left hip in'
    case 'hip-in-R':
      return 'right hip in'
    case 'drop-knee-L':
      return 'left drop knee'
    case 'drop-knee-R':
      return 'right drop knee'
    case 'flag-outside-L':
      return 'left outside flag'
    case 'flag-outside-R':
      return 'right outside flag'
    default:
      return 'hips square'
  }
}

function stanceSentence(pose: Pose | undefined, contacts: Contacts, ctx: PlannerContext): string | null {
  if (!pose || !pose.stance || pose.stance === 'square') return null
  const footName = (f: FootContact) => (f?.kind === 'hold' ? holdName(ctx.byId.get(f.id)) : null)
  switch (pose.stance) {
    case 'hip-in-L':
      return `Left hip in${footName(contacts.LF) ? `, outside edge on ${footName(contacts.LF)}` : ''}.`
    case 'hip-in-R':
      return `Right hip in${footName(contacts.RF) ? `, outside edge on ${footName(contacts.RF)}` : ''}.`
    case 'drop-knee-L':
      return `Drop the left knee${footName(contacts.LF) ? ` on ${footName(contacts.LF)}` : ''} and let the right shoulder reach.`
    case 'drop-knee-R':
      return `Drop the right knee${footName(contacts.RF) ? ` on ${footName(contacts.RF)}` : ''} and let the left shoulder reach.`
    case 'flag-outside-L':
      return 'Flag the left leg out to the left so the hips stay over the holds.'
    case 'flag-outside-R':
      return 'Flag the right leg out to the right so the hips stay over the holds.'
    default:
      return null
  }
}

const list = (parts: string[]) => (parts.length < 2 ? parts.join('') : `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`)

/** A hip shift smaller than this is not worth saying. */
const NOTICEABLE_M = 0.04

/** Where to put the weight before letting go. Null when the body is already there. */
export function describePrep(from: Pose, prep: StepPrep, contacts: Contacts, limb: Limb): string | null {
  const dx = prep.pose.x - from.x
  const dy = prep.pose.y - from.y
  const moves: string[] = []
  if (Math.abs(dx) >= NOTICEABLE_M) moves.push(`move your hips ${dx < 0 ? 'left' : 'right'}`)
  if (Math.abs(dy) >= NOTICEABLE_M) moves.push(dy < 0 ? 'sink down a little' : 'stand up a little')
  const push = prep.support < 0 ? 'The holds you keep may not carry you on their own, so this needs a quick push.' : null
  if (moves.length === 0) return push
  const other = ({ LH: 'RH', RH: 'LH', LF: 'RF', RF: 'LF' } as const)[limb]
  const standing = !!(contacts.LF || contacts.RF)
  const stay = limb === 'LH' || limb === 'RH' ? `your ${LIMB_NAMES[other]}${standing ? ' and feet' : ''}` : contacts[other] ? `your ${LIMB_NAMES[other]}` : 'your hands'
  // A free foot has nothing to let go of.
  const line = `First ${list(moves)}, so your weight is on ${stay}. Then ${contacts[limb] ? 'let go with' : 'place'} the ${LIMB_NAMES[limb]}.`
  return push ? `${line} ${push}` : line
}

/** Why the hardest step is hard, from the same numbers that ranked it. At most two reasons. */
export function explainCrux(steps: BetaStep[], index: number, ctx: PlannerContext): string {
  const step = steps[index]
  const { limb, prep, statics } = step
  if (!limb) return 'Hardest part: the start. Holding the first position takes the most effort.'
  const hand = limb === 'LH' || limb === 'RH' ? limb : null
  const hold = hand ? ctx.byId.get(holdIdOf(step.contacts[hand]) ?? '') : undefined
  const before = steps[index - 1]?.fatigue
  const holding: ('LH' | 'RH')[] = hand ? [hand === 'LH' ? 'RH' : 'LH'] : ['LH', 'RH']
  const tired = holding.filter((h) => (before?.[h] ?? 0) >= 0.3)
  const reasons: string[] = []
  if (step.dynamic) reasons.push('you catch the next hold while still moving')
  if (prep && prep.support < 0.2) reasons.push('the holds you keep can barely carry you when you let go')
  if (tired.length > 0) reasons.push(tired.length === 2 ? 'both hands are already tired' : `your ${LIMB_NAMES[tired[0]]} is already tired`)
  if (hand && (step.stretch[hand] ?? 0) >= 0.95) reasons.push('it is a long reach')
  if (hold && (hold.type === 'crimp' || hold.type === 'pocket')) reasons.push('the next hold is small')
  if (hold?.type === 'sloper') reasons.push('the next hold is rounded and easy to slip off')
  if (statics.feet.every((f) => f.effectiveness < 0.5)) reasons.push('your feet help little here')
  if (reasons.length === 0) {
    reasons.push(hand ? `your ${LIMB_NAMES[holding[0]]} holds on alone while the other one moves` : 'your hands take more weight while the foot moves')
  }
  return `Hardest part: step ${index}. ${cap(list(reasons.slice(0, 2)))}.`
}

/** What a beta relies on that the model judges badly. `low` when any of it could stop the climb. */
export function findDoubts(steps: BetaStep[], ctx: PlannerContext): { doubts: string[]; low: boolean } {
  const at = (test: (s: BetaStep) => boolean) => steps.filter(test).map((s) => String(s.index))
  const named = (indexes: string[]) => (indexes.length === 1 ? `Step ${indexes[0]}` : `Steps ${list(indexes)}`)
  const usedHolds = (s: BetaStep) =>
    (['LH', 'RH', 'LF', 'RF'] as const).flatMap((l) => {
      const c = s.contacts[l]
      const hold = ctx.byId.get((typeof c === 'string' ? holdIdOf(c) : c?.kind === 'hold' ? c.id : null) ?? '')
      return hold ? [hold] : []
    })
  const doubts: string[] = []
  const past = at((s) => (s.effort ?? 0) > 1)
  if (past.length > 0) doubts.push(`${named(past)}: past the estimated limit of your grip for a moment.`)
  const thrown = at((s) => s.dynamic)
  if (thrown.length > 0) doubts.push(`${named(thrown)}: a moving catch, which the model cannot time.`)
  const shaky = at((s) => !s.dynamic && !!s.prep && s.prep.support < 0)
  if (shaky.length > 0) doubts.push(`${named(shaky)}: you may need a quick push to let go.`)
  const holds = steps.flatMap(usedHolds)
  const guessed = holds.some((h) => h.confidence < 0.6 || h.type === 'unknown')
  if (guessed) doubts.push('It uses holds whose type is a guess.')
  const low = doubts.length > 0
  const friction = steps.some((s) =>
    [s.contacts.LH, s.contacts.RH].some((ref) => ['sloper', 'volume'].includes(ctx.byId.get(holdIdOf(ref) ?? '')?.type ?? '')),
  )
  if (friction) doubts.push('It relies on friction, which a photo does not show.')
  return { doubts, low }
}

export interface MoveDescriptionInput {
  kind: MoveKind
  limb: Limb | null
  contacts: Contacts
  statics: Statics
  uMid: number | null
  stretch: Partial<Record<Limb, number>>
  dynamic: boolean
  ctx: PlannerContext
  pose?: Pose
}

export function describeMove(m: MoveDescriptionInput): { title: string; detail: string[]; caveats: string[] } {
  const { kind, limb, contacts, ctx } = m
  const detail: string[] = []
  const caveats: string[] = []

  if (kind === 'start' || !limb) {
    const lh = ctx.byId.get(holdIdOf(contacts.LH) ?? '')
    const rh = ctx.byId.get(holdIdOf(contacts.RH) ?? '')
    const title = lh === rh ? `Start matched on ${holdName(lh)}` : `Start: left hand ${holdName(lh)}, right hand ${holdName(rh)}`
    detail.push(feetSummary(contacts, ctx))
    detail.push(`Hands carry ~${Math.round(m.statics.handShare * 100)}% of your weight; grip effort ${Math.round(m.statics.uMax * 100)}% (${effortLabel(m.statics.uMax)}).`)
    return { title, detail, caveats }
  }

  const target = limb === 'LH' || limb === 'RH' ? holdIdOf(contacts[limb]) : null
  const hold = target ? ctx.byId.get(target) : undefined
  const foot = limb === 'LF' || limb === 'RF' ? contacts[limb] : null
  const footHold = foot && foot.kind === 'hold' ? ctx.byId.get(foot.id) : undefined
  const name = cap(LIMB_NAMES[limb])

  let title: string
  switch (kind) {
    case 'match':
      title = `Match ${holdName(hold)} with your ${LIMB_NAMES[limb]}`
      detail.push('Bring the second hand onto the hold; make room by shifting fingers over.')
      break
    case 'cross':
      title = `Cross ${LIMB_NAMES[limb]} over to ${holdName(hold)}`
      detail.push('Cross-through: turn the hips toward the moving hand to free up reach.')
      break
    case 'dyno':
      title = `Deadpoint ${LIMB_NAMES[limb]} to ${holdName(hold)}`
      detail.push('Sink and turn the hip in, drive with the legs, and catch the hold as the body slows.')
      caveats.push('Dynamic move: no static stance could let go and still catch this hold.')
      break
    case 'mantle':
      title = `Mantle onto ${holdName(hold)}`
      detail.push('Press down on the hold, walk the feet up, and rock the hips over it.')
      break
    case 'reach':
      title = `${name} → ${holdName(hold)}`
      break
    case 'high-step':
      title = `High-step ${LIMB_NAMES[limb]} to ${holdName(footHold)}`
      detail.push('Bring the knee up toward the chest, rock over the foot and stand up on it.')
      break
    case 'smear':
      title = `Smear ${LIMB_NAMES[limb]} on the wall`
      detail.push('Press the rubber flat against the wall; heel low, weight over the toes.')
      break
    case 'flag':
      title = `Flag ${limb === 'LF' ? 'left' : 'right'} leg`
      detail.push('Take the foot off and extend the leg as a counterweight to stop the body swinging (barn-dooring).')
      break
    case 'cut':
      title = `Cut feet (${LIMB_NAMES[limb]} off)`
      detail.push('Both feet come off: hold the swing with straight arms and tight core, then bring feet back on.')
      caveats.push('Feet-off position: hands carry all the weight.')
      break
    default:
      title = `${name} → ${holdName(footHold)}`
  }

  const stanceLine = stanceSentence(m.pose, contacts, ctx)
  if (stanceLine) detail.push(stanceLine)

  if (hold) {
    const hint = directionHint(hold, limb)
    if (hint) detail.push(hint)
    else if (TYPE_HINT[hold.type]) detail.push(TYPE_HINT[hold.type]!)
    const s = m.stretch[limb]
    if (s !== undefined && s > 0.95) {
      detail.push(`Near full extension (${Math.max(0, Math.round((1 - s) * ctx.handReach * 100))} cm to spare): get hips close to the wall and extend through the shoulder.`)
    }
    if (hold.confidence < 0.6 || hold.type === 'unknown') caveats.push(`${holdName(hold)} type/quality is a guess: check it in person.`)
  }

  if (limb === 'LH' || limb === 'RH' || kind === 'flag' || kind === 'cut') detail.push(feetSummary(contacts, ctx))
  if (m.statics.flag && kind !== 'flag') detail.push(`Flag the ${m.statics.flag === 'LF' ? 'left' : 'right'} leg for balance.`)
  if (m.statics.barnDoor > 0.08) caveats.push('Body sits outside the contacts: expect a barn-door swing; keep tension.')

  if (m.uMid !== null) {
    const moving = limb === 'LH' || limb === 'RH' ? 'the other hand' : 'your hands'
    detail.push(
      `While moving, ${moving} work at ~${Math.round(m.uMid * 100)}% of grip capacity (${effortLabel(m.uMid)}); after the move ${Math.round(m.statics.uMax * 100)}%.`,
    )
  }
  return { title, detail, caveats }
}
