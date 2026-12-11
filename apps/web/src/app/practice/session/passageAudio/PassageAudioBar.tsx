import { useTranslation } from 'react-i18next'
import type {
  CSSProperties,
  KeyboardEvent,
  PointerEvent,
  ReactElement
} from 'react'
import {
  LoadingIcon,
  PauseIcon,
  PlayIcon,
  RestartIcon
} from '@app/practice/session/passageAudio/passageAudioIcons'
import type { PassageAudio } from '@app/practice/session/passageAudio/usePassageAudio'
import {
  AUDIO_KEY_STEP_MS,
  formatAudioTime
} from '@app/practice/session/passageAudio/passageAudioFormat'

/** #1492: what the player is doing; the CSS keys on `data-state`. */
export type PassageAudioState =
  'before' | 'loading' | 'playing' | 'paused' | 'ended' | 'error'

export const passageAudioState = (audio: PassageAudio): PassageAudioState => {
  if (audio.isWaiting) return 'error'
  if (audio.isLoading) return 'loading'
  if (audio.isPlaying) return 'playing'
  if (audio.isEnded) return 'ended'
  return audio.timeMs > 0 ? 'paused' : 'before'
}

const BUTTON = {
  before: { icon: PlayIcon, label: 'session.question.audio.play' },
  loading: { icon: LoadingIcon, label: 'session.question.audio.stateLoading' },
  playing: { icon: PauseIcon, label: 'session.question.audio.pause' },
  paused: { icon: PlayIcon, label: 'session.question.audio.resume' },
  ended: { icon: RestartIcon, label: 'session.question.audio.replay' },
  error: { icon: PlayIcon, label: 'session.question.audio.play' }
} as const

const LABEL = {
  before: 'session.question.audio.stateBefore',
  loading: 'session.question.audio.stateLoading',
  playing: 'session.question.audio.statePlaying',
  paused: 'session.question.audio.statePaused',
  ended: 'session.question.audio.stateEnded',
  error: 'session.question.audio.stateBefore'
} as const

/**
 * #1183 #1492: one player in two sizes. Listening is the large one, always
 * open, with a state line above the bar; the reading read-aloud is the small
 * one under [듣기], with the speed chip. Three columns, [button | bar | tools],
 * the bar on the button's centre line and the times at its two ends.
 */
export const PassageAudioBar = ({
  audio,
  hasRate = true,
  id,
  onSeekEnd,
  size = 'reading'
}: {
  audio: PassageAudio
  /** #1368: listening has no speed choice (operator). */
  hasRate?: boolean
  id: string
  /** After a drag or key move, so the passage can show the reading word. */
  onSeekEnd: () => void
  size?: 'listening' | 'reading'
}): ReactElement => {
  // It draws again on every clock tick while playing, so the compiler's
  // caches would only add code (#1492 bundle).
  'use no memo'
  const { t } = useTranslation('practice')
  const { durationMs, timeMs } = audio
  const state = passageAudioState(audio)
  const isBusy = state === 'loading' || state === 'error'
  const progress =
    state === 'ended'
      ? 1
      : durationMs > 0 && !isBusy
        ? Math.min(1, timeMs / durationMs)
        : 0
  const button = BUTTON[state]
  const ButtonIcon = button.icon

  const timeAt = (event: PointerEvent<HTMLDivElement>): number => {
    const box = event.currentTarget.getBoundingClientRect()
    const ratio = box.width > 0 ? (event.clientX - box.left) / box.width : 0
    return Math.round(Math.min(1, Math.max(0, ratio)) * durationMs)
  }

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (isBusy) return
    const target = {
      ArrowRight: timeMs + AUDIO_KEY_STEP_MS,
      ArrowUp: timeMs + AUDIO_KEY_STEP_MS,
      ArrowLeft: timeMs - AUDIO_KEY_STEP_MS,
      ArrowDown: timeMs - AUDIO_KEY_STEP_MS,
      Home: 0,
      End: durationMs
    }[event.key]
    if (target === undefined) return
    event.preventDefault()
    audio.seek(target)
    onSeekEnd()
  }

  const shownMs = state === 'ended' ? durationMs : isBusy ? 0 : timeMs
  const totalText = state === 'loading' ? '--:--' : formatAudioTime(durationMs)
  const isRestartOff =
    state === 'before' || state === 'loading' || state === 'error'

  return (
    <div
      className="study-audio-row"
      data-playing={audio.isPlaying || undefined}
      data-size={size}
      data-state={state}
      id={id}
    >
      <button
        aria-busy={state === 'loading' || undefined}
        aria-disabled={isBusy || undefined}
        aria-label={t(button.label)}
        className="study-audio-play"
        type="button"
        onClick={isBusy ? undefined : audio.togglePlay}
      >
        <ButtonIcon />
      </button>
      <div className="study-audio-seek">
        <span className="study-audio-label">
          {size === 'listening' ? (
            <>
              {state === 'playing' ? (
                <span aria-hidden="true" className="study-audio-eq">
                  <span />
                  <span />
                  <span />
                </span>
              ) : null}
              {t(LABEL[state])}
            </>
          ) : null}
        </span>
        <div
          aria-label={t('session.question.audio.position')}
          aria-valuemax={Math.floor(durationMs / 1000)}
          aria-valuemin={0}
          aria-valuenow={Math.floor(shownMs / 1000)}
          aria-valuetext={`${formatAudioTime(shownMs)} / ${totalText}`}
          className="study-audio-track"
          data-dragging={audio.isDragging || undefined}
          role="slider"
          style={{ '--audio-progress': progress } as CSSProperties}
          tabIndex={isBusy ? -1 : 0}
          onKeyDown={onKeyDown}
          onLostPointerCapture={() => audio.preview(null)}
          onPointerDown={(event) => {
            if (event.button !== 0 || durationMs <= 0 || isBusy) return
            event.currentTarget.setPointerCapture(event.pointerId)
            audio.preview(timeAt(event))
          }}
          onPointerMove={(event) => {
            if (event.currentTarget.hasPointerCapture(event.pointerId))
              audio.preview(timeAt(event))
          }}
          onPointerUp={(event) => {
            if (!event.currentTarget.hasPointerCapture(event.pointerId)) return
            audio.seek(timeAt(event))
            onSeekEnd()
          }}
        >
          <span aria-hidden="true" className="study-audio-fill" />
          <span aria-hidden="true" className="study-audio-thumb">
            {audio.isDragging ? (
              <span className="study-audio-tip">{formatAudioTime(timeMs)}</span>
            ) : null}
          </span>
        </div>
        <span aria-hidden="true" className="study-audio-time">
          {size === 'reading' && state === 'loading' ? (
            <span>{t('session.question.audio.stateLoading')}</span>
          ) : (
            <b>{formatAudioTime(shownMs)}</b>
          )}
          <span>{totalText}</span>
        </span>
      </div>
      <div className="study-audio-tools">
        {hasRate ? (
          <button
            aria-disabled={isBusy || undefined}
            aria-label={t('session.question.audio.speed', { rate: audio.rate })}
            className="study-audio-chip"
            type="button"
            onClick={isBusy ? undefined : audio.cycleRate}
          >
            <span>{audio.rate}×</span>
          </button>
        ) : null}
        <button
          aria-disabled={isRestartOff || undefined}
          aria-label={t('session.question.audio.restart')}
          className="study-audio-chip study-audio-restart"
          type="button"
          onClick={isRestartOff ? undefined : audio.restart}
        >
          <span>
            <RestartIcon />
            <span className="study-audio-restart-text">
              {t('session.question.audio.restart')}
            </span>
          </span>
        </button>
      </div>
    </div>
  )
}
