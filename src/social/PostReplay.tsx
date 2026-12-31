import type { KeyboardEvent } from 'react'
import { AvatarFigure } from '../components/AvatarFigure'
import type { Limb } from '../planner/types'
import type { usePlayback } from '../state/usePlayback'
import { Icon } from './Icon'
import type { Replay, ReplayMoment } from './replay'

/** About the width of a post on a phone, in CSS pixels, so lines are as thick as in the studio. The figure then scales with the photo. */
const VIEW_WIDTH = 360

/** The climber on the photo. It fills the photo's own box, as the hold markers do, so the two stay aligned at any size. */
export function ReplayFigure({ replay, moment }: { replay: Replay; moment: ReplayMoment }) {
  const height = (VIEW_WIDTH * replay.image.height) / replay.image.width
  return (
    <svg className="replay-figure" viewBox={`0 0 ${VIEW_WIDTH} ${height}`} preserveAspectRatio="none" aria-hidden="true">
      <AvatarFigure
        joints={moment.joints}
        limbs={{ LH: moment.step.limbs.LH.state, RH: moment.step.limbs.RH.state, LF: moment.step.limbs.LF.state, RF: moment.step.limbs.RF.state }}
        overstretched={moment.overstretched}
        project={({ u, v }) => ({ x: u * VIEW_WIDTH, y: v * height })}
        avatarColor={replay.avatarColor}
      />
    </svg>
  )
}

const LIMB_LABELS: Record<Limb, string> = { LH: 'Left hand', RH: 'Right hand', LF: 'Left foot', RF: 'Right foot' }

/** Steps, plays and scrubs a replay. Stepping shows the climber settled at the end of the step. */
export function ReplayPlayer({
  replay,
  moment,
  time,
  playback,
  wholeSteps,
  onUse,
}: {
  replay: Replay
  moment: ReplayMoment
  time: number
  playback: ReturnType<typeof usePlayback>
  /** Reduced motion: the slider moves by whole steps too. */
  wholeSteps: boolean
  /** Called when the user steps, scrubs or plays, so the photo can be brought back into view. */
  onUse: () => void
}) {
  const count = replay.steps.length
  const { index, step } = moment
  const atEnd = time >= count || count === 1

  function goTo(i: number) {
    onUse()
    playback.setStep(i + 1)
  }
  function togglePlay() {
    if (!playback.playing) onUse()
    playback.toggle()
  }
  function onKeyDown(e: KeyboardEvent) {
    if (e.altKey || e.ctrlKey || e.metaKey) return
    const onSlider = e.target instanceof HTMLInputElement
    const by = e.key === 'ArrowRight' || (onSlider && e.key === 'ArrowUp') ? 1 : e.key === 'ArrowLeft' || (onSlider && e.key === 'ArrowDown') ? -1 : 0
    if (by !== 0) goTo(Math.min(count - 1, Math.max(0, index + by)))
    else if (onSlider && e.key === ' ') togglePlay()
    else return
    e.preventDefault()
    e.stopPropagation()
  }

  return (
    <div className="replay" role="group" aria-label="Climber replay" onKeyDown={onKeyDown}>
      <div className="line stepper">
        <button type="button" aria-label="Previous step" disabled={index === 0} onClick={() => goTo(index - 1)}>
          <Icon name="back" />
        </button>
        <b>
          Step {index + 1} of {count}
        </b>
        <button type="button" aria-label={playback.playing ? 'Pause replay' : 'Play replay'} onClick={togglePlay}>
          <Icon name={playback.playing ? 'pause' : 'play'} filled={!playback.playing} />
        </button>
        <button type="button" aria-label="Next step" disabled={atEnd} onClick={() => goTo(index + 1)}>
          <Icon name="next" />
        </button>
      </div>
      <input
        type="range"
        aria-label="Replay position"
        aria-valuetext={`Step ${index + 1} of ${count}: ${step.note}`}
        min={0}
        max={count}
        step={wholeSteps ? 1 : 0.01}
        value={time}
        onChange={(e) => {
          onUse()
          playback.pause()
          playback.setTime(Number(e.target.value))
        }}
      />
      <p aria-live={playback.playing ? 'off' : 'polite'}>
        {step.limb && <span className="limb">{LIMB_LABELS[step.limb]}</span>} <span data-testid="replay-note">{step.note}</span>
      </p>
    </div>
  )
}
