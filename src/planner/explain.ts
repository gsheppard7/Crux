import { HOLD_TYPE_LABELS } from '../ui/theme'
import { holdIdOf } from './patches'
import type { Contacts, FootContact, Limb, MoveKind, PlannerContext, PlannerHold, Pose, StanceId, Statics } from './types'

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
