import type { ReactElement } from 'react'

// #1183 play row icons; PlayIcon is also the ▶ in the [듣기] pill.
export const PlayIcon = (): ReactElement => (
  <svg aria-hidden="true" className="study-audio-icon" viewBox="0 0 16 16">
    <path d="M4 2.5v11l9.5-5.5z" fill="currentColor" />
  </svg>
)

export const PauseIcon = (): ReactElement => (
  <svg aria-hidden="true" className="study-audio-icon" viewBox="0 0 16 16">
    <path d="M3.5 2.5h3v11h-3zM9.5 2.5h3v11h-3z" fill="currentColor" />
  </svg>
)

export const RestartIcon = (): ReactElement => (
  <svg aria-hidden="true" className="study-audio-icon" viewBox="0 0 16 16">
    <path
      d="M3.2 8.6A5 5 0 1 0 4.6 4.5M3.5 1.8v3.1h3.1"
      fill="none"
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      strokeWidth="1.6"
    />
  </svg>
)

// #1492: the play button while the sound loads (still under reduced motion).
export const LoadingIcon = (): ReactElement => (
  <svg
    aria-hidden="true"
    className="study-audio-icon study-audio-spin"
    viewBox="0 0 16 16"
  >
    <circle
      cx="8"
      cy="8"
      fill="none"
      r="6"
      stroke="currentColor"
      strokeOpacity="0.25"
      strokeWidth="2"
    />
    <path
      d="M8 2a6 6 0 0 1 6 6"
      fill="none"
      stroke="currentColor"
      strokeLinecap="round"
      strokeWidth="2"
    />
  </svg>
)
