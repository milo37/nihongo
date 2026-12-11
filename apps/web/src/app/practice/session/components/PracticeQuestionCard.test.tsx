import { createRef } from 'react'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { StudyQuestionView } from '@app/practice/adapters/studySessionView'
import { PracticeQuestionCard } from '@app/practice/session/components/PracticeQuestionCard'
import { resetFuriganaForTest } from '@app/practice/session/useFurigana'
import { I18nProvider } from '@nihongo/browser/provider/I18nProvider'
import { ToastProvider } from '@nihongo/browser/common/components/Toast'
import { writeUiLocalePreference } from '@nihongo/browser/libs/localeStorage'
import { clearStorageCache } from '@nihongo/browser/libs/storage'

const question = (
  passageFurigana: StudyQuestionView['passageFurigana']
): StudyQuestionView => ({
  id: 'q1',
  sessionQuestionId: null,
  questionVersionId: null,
  ordinal: 1,
  level: 'N5',
  subject: 'READING',
  questionType: 'SHORT_READING',
  passage: '今日は雨です。',
  passageFurigana,
  questionText: '天気は何ですか。',
  options: ['a', 'b', 'c', 'd'].map((id, index) => ({
    id,
    label: (['1', '2', '3', '4'] as const)[index]!,
    text: id
  })),
  difficulty: 'EASY',
  tags: []
})

const card = (furigana: StudyQuestionView['passageFurigana']) => (
  <I18nProvider>
    <ToastProvider>
      <PracticeQuestionCard
        actions={null}
        headingRef={createRef()}
        isOptionsDisabled={false}
        onSelectOption={() => undefined}
        question={question(furigana)}
        questionNumber={1}
        saveStatus={null}
        selectedOptionId={undefined}
      />
    </ToastProvider>
  </I18nProvider>
)

const READINGS = [
  { start: 0, length: 2, reading: 'きょう' },
  { start: 3, length: 1, reading: 'あめ' }
]

describe('passage furigana switch (#1182)', () => {
  beforeEach(() => {
    writeUiLocalePreference('ko')
    localStorage.removeItem('harumaru:furigana:v1')
    clearStorageCache()
    resetFuriganaForTest()
  })

  it('is off at first and turns the readings on and off', async () => {
    const { container } = render(card(READINGS))
    const toggle = await screen.findByRole('button', { name: 'ふりがな 보기' })
    expect(toggle).toHaveAttribute('aria-pressed', 'false')
    expect(container.querySelector('rt')).toBeNull()
    // The name is read in the UI language; only the word is Japanese.
    expect(toggle).not.toHaveAttribute('lang')
    expect(screen.getByText('ふりがな')).toHaveAttribute('lang', 'ja')

    await userEvent.click(toggle)
    expect(toggle).toHaveAttribute('aria-pressed', 'true')
    expect(
      [...container.querySelectorAll('rt')].map((rt) => rt.textContent)
    ).toEqual(['きょう', 'あめ'])
    expect(localStorage.getItem('harumaru:furigana:v1')).toBe('1')

    await userEvent.click(toggle)
    expect(container.querySelector('rt')).toBeNull()
    expect(localStorage.getItem('harumaru:furigana:v1')).toBe('0')
  })

  it('remembers the choice for the next passage', async () => {
    localStorage.setItem('harumaru:furigana:v1', '1')
    const { container } = render(card(READINGS))
    expect(
      await screen.findByRole('button', { name: 'ふりがな 보기' })
    ).toHaveAttribute('aria-pressed', 'true')
    expect(container.querySelectorAll('rt')).toHaveLength(2)
  })

  it.each([[null], [[]], [undefined]])(
    'has no switch with no readings (%j), quiet while off (#1413)',
    async (furigana) => {
      render(card(furigana))
      // The passage head row stays; only the switch is gone.
      expect(await screen.findByText('지문')).toBeInTheDocument()
      expect(
        screen.queryByRole('button', { name: 'ふりがな 보기' })
      ).not.toBeInTheDocument()
      expect(
        screen.queryByText('이 지문은 아직 후리가나가 없어요.')
      ).not.toBeInTheDocument()
    }
  )

  it('tells someone who turned it on that this passage has none', async () => {
    localStorage.setItem('harumaru:furigana:v1', '1')
    render(card(null))
    expect(
      await screen.findByText('이 지문은 아직 후리가나가 없어요.')
    ).toBeInTheDocument()
  })
})

describe('listening question (#1368)', () => {
  const listening = (
    questionType: StudyQuestionView['questionType'],
    questionText: string
  ): StudyQuestionView => ({
    ...question(null),
    subject: 'LISTENING',
    questionType,
    passage: null,
    questionText,
    listeningAudio: { key: 'a'.repeat(64), durationMs: 9000 },
    options: ['a', 'b', 'c'].map((id, index) => ({
      id,
      label: (['1', '2', '3'] as const)[index]!,
      text: (['1', '2', '3'] as const)[index]!
    }))
  })
  const renderListening = (view: StudyQuestionView) =>
    render(
      <I18nProvider>
        <ToastProvider>
          <PracticeQuestionCard
            actions={null}
            headingRef={createRef()}
            isOptionsDisabled={false}
            onSelectOption={() => undefined}
            question={view}
            questionNumber={1}
            saveStatus={null}
            selectedOptionId={undefined}
          />
        </ToastProvider>
      </I18nProvider>
    )

  beforeEach(() => writeUiLocalePreference('ko'))

  it('shows the large player at once, with no [듣기] or furigana switch (#1492)', async () => {
    const { container } = renderListening(
      listening('POINT_COMPREHENSION', '何をしますか。')
    )
    expect(
      await screen.findByRole('article', { name: '음성' })
    ).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '듣기' })).toBeNull()
    expect(screen.getByRole('button', { name: '재생' })).toBeInTheDocument()
    expect(screen.getByText('들어 보세요')).toBeInTheDocument()
    const row = container.querySelector('.study-audio-row')
    expect(row).toHaveAttribute('data-size', 'listening')
    expect(row).toHaveAttribute('data-state', 'before')
    // Nothing to go back to yet; no speed choice on listening.
    expect(screen.getByRole('button', { name: '처음부터' })).toHaveAttribute(
      'aria-disabled',
      'true'
    )
    expect(screen.queryByRole('button', { name: /속도/ })).toBeNull()
    expect(screen.queryByText('ふりがな')).toBeNull()
    // Options with their own text need no hint.
    expect(screen.queryByText(/보기는 음성으로 나와요/)).toBeNull()
  })

  it('says what to do when a quick response has no question text, with bare numbers', async () => {
    const { container } = renderListening(listening('QUICK_RESPONSE', ''))
    expect(
      await screen.findByText('잘 듣고 알맞은 대답을 고르세요.')
    ).toBeInTheDocument()
    expect(container.querySelector('.study-answer-numbers')).not.toBeNull()
    expect(container.querySelector('.study-option-text')).toBeNull()
    expect(screen.getAllByRole('radio')).toHaveLength(3)
    expect(
      screen.getByText('보기는 음성으로 나와요. 듣고 번호를 고르세요.')
    ).toBeInTheDocument()
  })
})
