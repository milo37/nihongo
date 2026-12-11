import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QuestionListening } from '@app/practice/session/components/QuestionPassage'
import { I18nProvider } from '@nihongo/browser/provider/I18nProvider'
import { ToastProvider } from '@nihongo/browser/common/components/Toast'
import { writeUiLocalePreference } from '@nihongo/browser/libs/localeStorage'
import { clearStorageCache } from '@nihongo/browser/libs/storage'

// jsdom has no media playback: play and pause flip `paused` and fire events.
const paused = new WeakMap<HTMLMediaElement, boolean>()
beforeAll(() => {
  Object.defineProperty(HTMLMediaElement.prototype, 'paused', {
    configurable: true,
    get(this: HTMLMediaElement) {
      return paused.get(this) ?? true
    }
  })
  HTMLMediaElement.prototype.play = function play(this: HTMLMediaElement) {
    paused.set(this, false)
    this.dispatchEvent(new Event('play'))
    // #1492: the sound starts at once here (no loading step).
    this.dispatchEvent(new Event('playing'))
    return Promise.resolve()
  }
  HTMLMediaElement.prototype.pause = function pause(this: HTMLMediaElement) {
    paused.set(this, true)
    this.dispatchEvent(new Event('pause'))
  }
  HTMLMediaElement.prototype.load = () => undefined
})

describe('listening player states (#1492)', () => {
  beforeEach(() => {
    writeUiLocalePreference('ko')
    clearStorageCache()
    vi.useFakeTimers({ shouldAdvanceTime: true })
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  const setup = () =>
    userEvent.setup({ advanceTimers: (ms) => vi.advanceTimersByTime(ms) })
  const player = () =>
    render(
      <I18nProvider>
        <ToastProvider>
          <QuestionListening
            isDecorative={false}
            listeningAudio={{ key: 'b'.repeat(64), durationMs: 62_000 }}
            push={undefined}
          />
        </ToastProvider>
      </I18nProvider>
    ).container.querySelector('.study-listen-row')!

  it('loads, plays, and ends with a way to hear it again', async () => {
    const user = setup()
    // The sound has not started yet: no `playing` until the test says so.
    const play = vi
      .spyOn(HTMLMediaElement.prototype, 'play')
      .mockImplementation(function play(this: HTMLMediaElement) {
        this.dispatchEvent(new Event('play'))
        return Promise.resolve()
      })
    const row = player()
    expect(row).toHaveAttribute('data-state', 'before')
    // No state line (v7 A): the button and the bar say it.
    expect(screen.queryByText('들어 보세요')).toBeNull()

    await user.click(screen.getByRole('button', { name: '재생' }))
    const loading = screen.getByRole('button', { name: '불러오는 중' })
    expect(loading).toHaveAttribute('aria-busy', 'true')
    expect(loading).toHaveAttribute('aria-disabled', 'true')
    expect(screen.getByRole('slider')).toHaveAttribute('tabindex', '-1')
    expect(
      screen.getByRole('slider').closest('.study-listen-row')
    ).toHaveAttribute('data-state', 'loading')

    const audio = play.mock.contexts[0] as HTMLMediaElement
    act(() => {
      audio.dispatchEvent(new Event('playing'))
    })
    expect(screen.getByRole('button', { name: '멈춤' })).toBeInTheDocument()
    expect(row).toHaveAttribute('data-state', 'playing')

    act(() => {
      audio.dispatchEvent(new Event('ended'))
    })
    expect(
      screen.getByRole('button', { name: '다시 듣기' })
    ).toBeInTheDocument()
    expect(row).toHaveAttribute('data-state', 'ended')
    expect(screen.getByRole('slider')).toHaveAttribute(
      'aria-valuetext',
      '1:02 / 1:02'
    )
  })

  it('a failure keeps the player, warns once, and the button waits', async () => {
    const user = setup()
    const play = vi.spyOn(HTMLMediaElement.prototype, 'play')
    const row = player()
    await user.click(screen.getByRole('button', { name: '재생' }))
    const audio = play.mock.contexts[0] as HTMLMediaElement
    act(() => {
      audio.dispatchEvent(new Event('error'))
    })
    expect(row).toHaveAttribute('data-state', 'error')
    const button = screen.getByRole('button', { name: '재생' })
    expect(button).toHaveAttribute('aria-disabled', 'true')
    // Looks like before: the small restart stays, dimmed.
    expect(screen.getByRole('button', { name: '처음부터' })).toHaveAttribute(
      'aria-disabled',
      'true'
    )
    expect(
      within(screen.getByRole('region', { name: '알림' })).getAllByText(
        '음성을 불러오지 못했어요'
      )
    ).toHaveLength(1)
    await user.click(button)
    expect(play).toHaveBeenCalledTimes(1)

    act(() => {
      vi.advanceTimersByTime(10_000)
    })
    expect(row).toHaveAttribute('data-state', 'before')
    await user.click(screen.getByRole('button', { name: '재생' }))
    expect(play).toHaveBeenCalledTimes(2)
  })
})
