import { act, render, screen } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import { ToastProvider } from '@nihongo/browser/common/components/Toast'
import {
  resetFuriganaForTest,
  setFurigana
} from '@app/practice/session/useFurigana'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router'
import type { StudyResultItemView } from '@app/practice/adapters/studyResultView'
import { ResultQuestionDetail } from '@app/practice/result/ResultQuestionDetail'
import { appI18n } from '@nihongo/browser/i18n/config'

beforeEach(() => {
  localStorage.clear()
  resetFuriganaForTest()
})

const option = (id: string, label: number) => ({
  id,
  label,
  text: `選択肢${id}`
})
const item = {
  isCorrect: true,
  selectedOptionId: 'a',
  correctOptionId: 'a',
  explanationKo: '해설',
  explanationJa: null,
  tags: ['조사', '경어'],
  question: {
    id: 'question-1',
    questionVersionId: 'version-1',
    passage: null,
    questionText: '本は つくえの 上（ ）あります。',
    options: [option('a', 1), option('b', 2)],
    // #976: one tag has a Japanese name, one does not.
    tagSummaries: [
      { label: '조사', labelJa: '助詞' },
      { label: '경어', labelJa: null }
    ]
  }
} as unknown as StudyResultItemView

const legacyItem = {
  ...item,
  question: { ...item.question, questionVersionId: null, tagSummaries: null }
} as unknown as StudyResultItemView

const renderDetail = (
  detailItem: StudyResultItemView = item,
  samePassageOrdinal: number | null = null
) =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ToastProvider>
        <MemoryRouter>
          <ResultQuestionDetail
            item={detailItem}
            ordinal={1}
            samePassageOrdinal={samePassageOrdinal}
            canReport={false}
            isBookmarked={false}
            bookmarkDisabled={false}
            isResultSourceUnavailable={false}
            onToggleBookmark={() => undefined}
          />
        </MemoryRouter>
      </ToastProvider>
    </QueryClientProvider>
  )

afterEach(async () => {
  await act(() => appI18n.changeLanguage('ko'))
})

it('shows only Japanese tag names on a Japanese screen (#976)', async () => {
  await appI18n.changeLanguage('ja')
  renderDetail()
  expect(screen.getByText('助詞')).toBeVisible()
  expect(screen.queryByText(/경어/)).toBeNull()
})

it('shows no Korean-only legacy tags on a Japanese screen', async () => {
  await appI18n.changeLanguage('ja')
  renderDetail(legacyItem)
  expect(screen.queryByText(/조사|경어/)).toBeNull()
})

it('keeps the legacy Korean tags on a Korean screen', async () => {
  await appI18n.changeLanguage('ko')
  renderDetail(legacyItem)
  expect(screen.getByText('조사 · 경어')).toBeVisible()
})

it('keeps the Korean tag names on a Korean screen (#976)', async () => {
  await appI18n.changeLanguage('ko')
  renderDetail()
  expect(screen.getByText('조사 · 경어')).toBeVisible()
})

const passageItem = {
  ...item,
  question: { ...item.question, passage: '今日は雨です。' }
} as unknown as StudyResultItemView

it('names the first question on the same passage (#986)', async () => {
  await appI18n.changeLanguage('ko')
  renderDetail(passageItem, 1)
  expect(screen.getByText('1번 문제와 같은 지문')).toHaveAttribute(
    'data-tone',
    'result'
  )
})

it('names it in Japanese on a Japanese screen (#986)', async () => {
  await appI18n.changeLanguage('ja')
  renderDetail(passageItem, 3)
  expect(screen.getByText('3番と同じ文章')).toBeVisible()
})

it('has no same-passage line on the first question of a passage', () => {
  renderDetail(passageItem, null)
  expect(screen.queryByText(/같은 지문/)).toBeNull()
})

it('shows the passage readings at first and turns them off (#1389, #1413)', async () => {
  const user = userEvent.setup()
  renderDetail({
    ...passageItem,
    question: {
      ...passageItem.question,
      passageFurigana: [{ start: 0, length: 2, reading: 'きょう' }]
    }
  })
  const toggle = (await screen.findByText('ふりがな')).closest('button')
  if (!toggle) throw new Error('no ふりがな switch')
  // #1413: after grading the readings start on.
  expect(toggle).toHaveAttribute('aria-pressed', 'true')
  expect(document.querySelector('rt')).toHaveTextContent('きょう')
  await user.click(toggle)
  expect(toggle).toHaveAttribute('aria-pressed', 'false')
  expect(document.querySelector('rt')).toBeNull()
  // The graded value is its own; the solve screen's value is untouched.
  expect(localStorage.getItem('harumaru:furigana-graded:v1')).toBe('0')
  expect(localStorage.getItem('harumaru:furigana:v1')).toBeNull()
})

it('keeps the graded readings on when the solve screen turned them off (#1413)', async () => {
  act(() => setFurigana(false))
  renderDetail({
    ...passageItem,
    question: {
      ...passageItem.question,
      passageFurigana: [{ start: 0, length: 2, reading: 'きょう' }]
    }
  })
  const toggle = (await screen.findByText('ふりがな')).closest('button')
  expect(toggle).toHaveAttribute('aria-pressed', 'true')
  expect(document.querySelector('rt')).toHaveTextContent('きょう')
})

it('hides the switch and the no-readings line when the screen has no readings (#1413)', async () => {
  renderDetail(passageItem)
  expect(await screen.findByRole('heading', { level: 2 })).toBeInTheDocument()
  expect(screen.queryByText('ふりがな')).toBeNull()
  expect(document.querySelector('.study-furigana-none')).toBeNull()
})

it('puts one 「문제」 switch over the question, answer and explanation readings when there is no passage (furi3)', async () => {
  const user = userEvent.setup()
  renderDetail({
    ...item,
    question: {
      ...item.question,
      furigana: {
        question: [{ start: 0, length: 1, reading: 'ほん' }],
        options: { a: [{ start: 0, length: 2, reading: 'せんたく' }] },
        explanationKo: [{ start: 0, length: 2, reading: 'かい' }]
      }
    }
  })
  expect(await screen.findByText('문제')).toBeInTheDocument()
  const toggle = screen.getByText('ふりがな').closest('button')
  if (!toggle) throw new Error('no ふりがな switch')
  const readings = [...document.querySelectorAll('rt')].map(
    (rt) => rt.textContent
  )
  // On at first: the question, both answers (the same option) and the
  // explanation.
  expect(readings).toEqual(['ほん', 'せんたく', 'せんたく', 'かい'])
  expect(document.querySelector('.study-result-question-copy')).toHaveAttribute(
    'data-furigana'
  )
  await user.click(toggle)
  expect(document.querySelector('rt')).toBeNull()
})

it('shows no 「문제」 switch while the question has no readings (furi3)', async () => {
  renderDetail(item)
  expect(await screen.findByRole('heading', { level: 2 })).toBeInTheDocument()
  expect(screen.queryByText('ふりがな')).toBeNull()
})

// JLP-1019: a listening question has no passage; its 「음성」 head holds the
// one switch, and the dialogue reads like the passage.
const listeningItem = {
  ...item,
  question: {
    ...item.question,
    questionType: 'LISTENING_POINT',
    listeningAudio: { key: 'a'.repeat(64), durationMs: 9000 },
    listeningScript: [
      { speaker: 'N', text: '男の人が話しています。' },
      { speaker: 'F', text: '来月引っ越すの？' }
    ],
    listeningScriptFurigana: [
      [{ start: 0, length: 1, reading: 'おとこ' }],
      [{ start: 0, length: 2, reading: 'らいげつ' }]
    ]
  }
} as unknown as StudyResultItemView

it('puts one switch on the 「음성」 head over the dialogue and the question readings (JLP-1019)', async () => {
  const user = userEvent.setup()
  renderDetail({
    ...listeningItem,
    question: {
      ...listeningItem.question,
      furigana: { question: [{ start: 0, length: 1, reading: 'ほん' }] }
    }
  } as unknown as StudyResultItemView)
  expect(await screen.findByText('음성')).toBeInTheDocument()
  // No empty 「문제」 head row above it.
  expect(screen.queryByText('문제')).toBeNull()
  const toggles = screen.getAllByText('ふりがな')
  expect(toggles).toHaveLength(1)
  const toggle = toggles[0]!.closest('button')
  if (!toggle) throw new Error('no ふりがな switch')
  expect(toggle).toHaveAttribute('aria-pressed', 'true')
  const readings = [...document.querySelectorAll('rt')].map(
    (rt) => rt.textContent
  )
  // The speaker names carry no reading.
  expect(readings).toEqual(['おとこ', 'らいげつ', 'ほん'])
  expect(document.querySelector('.study-listening-script p')).toHaveTextContent(
    /^ナレーション：男/
  )
  await user.click(toggle)
  expect(document.querySelector('rt')).toBeNull()
  expect(localStorage.getItem('harumaru:furigana-graded:v1')).toBe('0')
})

it('shows the switch for dialogue readings alone (JLP-1019)', async () => {
  renderDetail(listeningItem)
  expect(await screen.findByText('ふりがな')).toBeInTheDocument()
  expect(document.querySelector('rt')).toHaveTextContent('おとこ')
})

it('keeps the 「음성」 switch for question readings when the dialogue has none (JLP-1019)', async () => {
  const user = userEvent.setup()
  renderDetail({
    ...listeningItem,
    question: {
      ...listeningItem.question,
      listeningScriptFurigana: null,
      furigana: { question: [{ start: 0, length: 1, reading: 'ほん' }] }
    }
  } as unknown as StudyResultItemView)
  expect(await screen.findByText('음성')).toBeInTheDocument()
  expect(screen.queryByText('문제')).toBeNull()
  const toggles = screen.getAllByText('ふりがな')
  expect(toggles).toHaveLength(1)
  expect(
    [...document.querySelectorAll('rt')].map((rt) => rt.textContent)
  ).toEqual(['ほん'])
  expect(document.querySelector('.study-listening-script rt')).toBeNull()
  await user.click(toggles[0]!.closest('button')!)
  expect(document.querySelector('rt')).toBeNull()
})

it('shows the dialogue as text with no switch when it has no readings (JLP-1019)', async () => {
  renderDetail({
    ...listeningItem,
    question: { ...listeningItem.question, listeningScriptFurigana: null }
  } as unknown as StudyResultItemView)
  expect(await screen.findByText('음성')).toBeInTheDocument()
  expect(screen.queryByText('ふりがな')).toBeNull()
  expect(document.querySelector('rt')).toBeNull()
  expect(document.querySelector('.study-listening-script')).toHaveTextContent(
    '女：来月引っ越すの？'
  )
})
