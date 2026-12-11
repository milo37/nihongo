import { useEffect, useRef, useState } from 'react'
import type {
  PassageAudioMark,
  PassageAudioMarks,
  PassageAudioRef
} from '@nihongo/contracts/question/passage-audio'
import {
  fetchPassageAudioMarks,
  listeningAudioUrl,
  passageAudioUrl
} from '@app/practice/session/passageAudio/passageAudioSource'
import {
  nextAudioRate,
  wordAt,
  type AudioRate
} from '@app/practice/session/passageAudio/passageAudioTime'

// The shown time moves in these steps; the reading word follows the same
// clock, so a 0.2s word is still caught.
const TICK_MS = 50

// #1246: after a failure [듣기] waits before it can try again, longer each
// time on the same passage (design: 10s, 30s, then 60s).
const RETRY_WAIT_MS = [10_000, 30_000, 60_000] as const
const retryWaitMs = (failures: number): number =>
  RETRY_WAIT_MS[Math.min(failures, RETRY_WAIT_MS.length) - 1]

export type PassageAudio = {
  readonly isOpen: boolean
  readonly isPlaying: boolean
  /** The audio failed a moment ago; [듣기] waits before it tries again. */
  readonly isWaiting: boolean
  /** #1492: a play was asked for and the sound has not started yet. */
  readonly isLoading: boolean
  /** #1492: it played to the end and has not moved since. */
  readonly isEnded: boolean
  /** #1492: it failed and has not played since (the wait may be over). */
  readonly hasFailed: boolean
  readonly isDragging: boolean
  /** The position shown: the dragged spot while dragging. */
  readonly timeMs: number
  readonly durationMs: number
  readonly rate: AudioRate
  /** The word being read, while the bar is open. */
  readonly word: PassageAudioMark | null
  readonly open: () => void
  readonly close: () => void
  readonly togglePlay: () => void
  readonly restart: () => void
  readonly cycleRate: () => void
  readonly seek: (ms: number) => void
  /** Show a spot while dragging (null ends the drag without moving). */
  readonly preview: (ms: number | null) => void
}

/**
 * #1183: one passage's read-aloud. The audio element is made on the first
 * [듣기] press (inside the tap, so phones let it play) and dropped when the
 * passage changes. Closing pauses and clears the reading word; opening again
 * goes on from the same spot.
 *
 * #1246: a file that will not load or play closes the bar, calls `onFailure`
 * once and makes [듣기] wait; the next press after the wait loads it afresh.
 * #1492: a listening player has no [듣기]; it stays open and its play button
 * waits instead.
 */
export const usePassageAudio = (
  passageAudio: Pick<PassageAudioRef, 'key' | 'durationMs'> | null,
  onFailure?: () => void,
  /** #1368: a listening dialogue has its own address and no word timings. */
  kind: 'passage' | 'listening' = 'passage',
  /** #1368 v5: after grading the row shows from the start, paused. */
  isOpenAtStart = false
): PassageAudio => {
  const audioKey = passageAudio?.key ?? null
  const audioRef = useRef<HTMLAudioElement | null>(null)
  const onFailureRef = useRef(onFailure)
  useEffect(() => {
    onFailureRef.current = onFailure
  }, [onFailure])
  const failuresRef = useRef(0)
  const waitTimerRef = useRef<ReturnType<typeof setTimeout>>(undefined)
  const marksAbortRef = useRef<AbortController | null>(null)
  // A play waiting for a jump back to finish; calling it drops the wait.
  const pendingPlayRef = useRef<(() => void) | null>(null)
  const [isOpen, setOpen] = useState(isOpenAtStart)
  const [isPlaying, setPlaying] = useState(false)
  const [isWaiting, setWaiting] = useState(false)
  const [isLoading, setLoading] = useState(false)
  const [isEnded, setEnded] = useState(false)
  const [hasFailed, setFailed] = useState(false)
  const [rate, setRate] = useState<AudioRate>(1)
  const [timeMs, setTimeMs] = useState(0)
  const [dragMs, setDragMs] = useState<number | null>(null)
  const [mediaDurationMs, setMediaDurationMs] = useState(0)
  const [marks, setMarks] = useState<PassageAudioMarks | null>(null)

  // Lets go of the element and its timings; the next [듣기] loads again.
  const drop = (): void => {
    pendingPlayRef.current?.()
    pendingPlayRef.current = null
    marksAbortRef.current?.abort()
    marksAbortRef.current = null
    const audio = audioRef.current
    audioRef.current = null
    if (audio) {
      audio.pause()
      audio.removeAttribute('src')
      audio.load()
    }
  }

  const fail = (audio: HTMLAudioElement): void => {
    if (audioRef.current !== audio) return
    drop()
    if (kind !== 'listening') setOpen(false)
    setPlaying(false)
    setLoading(false)
    setDragMs(null)
    setFailed(true)
    failuresRef.current += 1
    setWaiting(true)
    clearTimeout(waitTimerRef.current)
    waitTimerRef.current = setTimeout(
      () => setWaiting(false),
      retryWaitMs(failuresRef.current)
    )
    onFailureRef.current?.()
  }

  // A new passage starts closed, at the start, with nothing loaded.
  useEffect(
    () => () => {
      drop()
      clearTimeout(waitTimerRef.current)
      failuresRef.current = 0
      setOpen(isOpenAtStart)
      setPlaying(false)
      setWaiting(false)
      setLoading(false)
      setEnded(false)
      setFailed(false)
      setTimeMs(0)
      setDragMs(null)
      setMediaDurationMs(0)
      setMarks(null)
    },
    [audioKey, isOpenAtStart]
  )

  useEffect(() => {
    const audio = audioRef.current
    if (!isPlaying || !audio) return
    let frame = 0
    const tick = (): void => {
      setTimeMs(Math.round((audio.currentTime * 1000) / TICK_MS) * TICK_MS)
      frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [isPlaying])

  // The question already says how long it is, so the total shows before the
  // timings or the file arrive.
  const durationMs =
    marks?.durationMs || mediaDurationMs || passageAudio?.durationMs || 0

  const load = (key: string): HTMLAudioElement => {
    const audio = new Audio(
      kind === 'listening' ? listeningAudioUrl(key) : passageAudioUrl(key)
    )
    audio.preload = 'auto'
    audio.playbackRate = rate
    audio.addEventListener('play', () => {
      setPlaying(true)
      setEnded(false)
    })
    // A file that plays starts the waits over (10s again next time).
    audio.addEventListener('playing', () => {
      failuresRef.current = 0
      setLoading(false)
      setFailed(false)
    })
    audio.addEventListener('pause', () => {
      setPlaying(false)
      setLoading(false)
    })
    audio.addEventListener('ended', () => {
      setPlaying(false)
      setLoading(false)
      setEnded(true)
      setTimeMs(Math.round(audio.currentTime * 1000))
    })
    audio.addEventListener('loadedmetadata', () => {
      if (Number.isFinite(audio.duration))
        setMediaDurationMs(Math.round(audio.duration * 1000))
    })
    // Not found, cut off while loading or while playing: all end here.
    audio.addEventListener('error', () => fail(audio))
    audioRef.current = audio
    if (kind === 'listening') return audio
    const controller = new AbortController()
    marksAbortRef.current = controller
    // Without timings it still plays; only the reading word is missing.
    fetchPassageAudioMarks(key, controller.signal).then(
      (loaded) => {
        if (!controller.signal.aborted) setMarks(loaded)
      },
      () => undefined
    )
    return audio
  }

  const cancelPendingPlay = (): void => {
    pendingPlayRef.current?.()
    pendingPlayRef.current = null
  }

  const start = (audio: HTMLAudioElement): void => {
    // Loading until the sound actually starts (`playing`).
    if (audio.readyState < HTMLMediaElement.HAVE_FUTURE_DATA) setLoading(true)
    // A refused play (autoplay rules) or one cut short by a pause leaves it
    // paused; the button still works. Any other refusal is a failure. (jsdom
    // returns nothing.)
    void (audio.play() as Promise<void> | undefined)?.catch(
      (error: unknown) => {
        const name = error instanceof DOMException ? error.name : ''
        if (name !== 'NotAllowedError' && name !== 'AbortError') fail(audio)
        else setLoading(false)
      }
    )
  }

  // WebKit can play from the old spot when play() follows a currentTime
  // change at once, so a jump back plays only after `seeked`.
  const playFrom = (audio: HTMLAudioElement, seconds: number): void => {
    cancelPendingPlay()
    const onSeeked = (): void => {
      pendingPlayRef.current = null
      start(audio)
    }
    audio.addEventListener('seeked', onSeeked, { once: true })
    pendingPlayRef.current = () => audio.removeEventListener('seeked', onSeeked)
    audio.currentTime = seconds
  }

  const play = (audio: HTMLAudioElement): void => {
    if (audio.ended) playFrom(audio, 0)
    else start(audio)
  }

  const seek = (ms: number): void => {
    const end = durationMs || ms
    const next = Math.min(Math.max(0, ms), end)
    cancelPendingPlay()
    setDragMs(null)
    setTimeMs(next)
    setEnded(false)
    const audio = audioRef.current
    if (audio) audio.currentTime = next / 1000
  }

  const shownMs = dragMs ?? timeMs

  return {
    isOpen,
    isPlaying,
    isWaiting,
    isLoading,
    isEnded,
    hasFailed,
    isDragging: dragMs !== null,
    timeMs: shownMs,
    durationMs,
    rate,
    word: isOpen && marks ? wordAt(marks.words, shownMs) : null,
    open: () => {
      // The [듣기] button ignores presses while isWaiting.
      if (!audioKey) return
      setOpen(true)
      play(audioRef.current ?? load(audioKey))
    },
    close: () => {
      cancelPendingPlay()
      audioRef.current?.pause()
      setDragMs(null)
      setOpen(false)
    },
    togglePlay: () => {
      // #1492: after a failure the button waits like [듣기].
      if (isWaiting) return
      // A row open from the start loads on its first press.
      const audio =
        audioRef.current ?? (audioKey && isOpen ? load(audioKey) : null)
      if (!audio) return
      if (audio.paused) play(audio)
      else {
        cancelPendingPlay()
        audio.pause()
      }
    },
    restart: () => {
      const audio = audioRef.current
      if (!audio?.paused) {
        seek(0)
        return
      }
      setDragMs(null)
      setTimeMs(0)
      setEnded(false)
      playFrom(audio, 0)
    },
    cycleRate: () => {
      const next = nextAudioRate(rate)
      setRate(next)
      if (audioRef.current) audioRef.current.playbackRate = next
    },
    seek,
    preview: setDragMs
  }
}
