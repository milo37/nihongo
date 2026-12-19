import { render, screen } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import { ToastProvider } from '@nihongo/browser/common/components/Toast'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router'
import { resetFuriganaForTest } from '@app/practice/session/useFurigana'
import type { StudyResultItemView } from '@app/practice/adapters/studyResultView'
import type { StudySessionView } from '@app/practice/adapters/studySessionView'
import { ReviewCompletion } from '@app/practice/result/ReviewCompletion'

vi.mock('@nihongo/browser/provider/ProtectedRouteProvider', () => ({
  useAuth: () => ({ user: null })
}))
vi.mock('@app/wrong-note/hooks/useGetWrongNote', () => ({
  useGetWrongNote: () => ({
    data: undefined,
    isFetchedAfterMount: false,
    isFetching: true,
    isError: false,
    fetchStatus: 'fetching',
    refetch: () => undefined
  })
}))

beforeEach(() => {
  localStorage.clear()
  resetFuriganaForTest()
})

// JLP-1019: the review completion reads a listening question like the
// result detail: one switch on the 「음성」 head, no empty 「문제」 head.
const item = {
  isCorrect: false,
  selectedOptionId: 'b',
  correctOptionId: 'a',
  explanationKo: '해설',
  explanationJa: null,
  tags: [],
  question: {
    id: 'question-1',
    questionVersionId: 'version-1',
    questionType: 'LISTENING_POINT',
    passage: null,
    questionText: '本は どこですか。',
    options: [
      { id: 'a', label: 1, text: '選択肢a' },
      { id: 'b', label: 2, text: '選択肢b' }
    ],
    listeningAudio: { key: 'a'.repeat(64), durationMs: 9000 },
    listeningScript: [{ speaker: 'M', text: '来月です。' }],
    listeningScriptFurigana: [[{ start: 0, length: 2, reading: 'らいげつ' }]],
    furigana: { question: [{ start: 0, length: 1, reading: 'ほん' }] }
  }
} as unknown as StudyResultItemView

const session = {
  id: 'session-1',
  level: 'N3',
  subject: 'LISTENING'
} as unknown as StudySessionView['session']

const renderCompletion = (completionItem: StudyResultItemView = item) =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ToastProvider>
        <MemoryRouter>
          <ReviewCompletion item={completionItem} session={session} />
        </MemoryRouter>
      </ToastProvider>
    </QueryClientProvider>
  )

it('puts one switch on the 「음성」 head over the dialogue and the question (JLP-1019)', async () => {
  const user = userEvent.setup()
  renderCompletion()
  expect(await screen.findByText('음성')).toBeInTheDocument()
  expect(screen.queryByText('문제')).toBeNull()
  const toggles = screen.getAllByText('ふりがな')
  expect(toggles).toHaveLength(1)
  expect(
    [...document.querySelectorAll('rt')].map((rt) => rt.textContent)
  ).toEqual(['らいげつ', 'ほん'])
  const toggle = toggles[0]!.closest('button')
  if (!toggle) throw new Error('no ふりがな switch')
  await user.click(toggle)
  expect(document.querySelector('rt')).toBeNull()
})

it('keeps the switch on the 「음성」 head when only the question has readings (JLP-1019)', async () => {
  renderCompletion({
    ...item,
    question: { ...item.question, listeningScriptFurigana: null }
  } as unknown as StudyResultItemView)
  expect(await screen.findByText('음성')).toBeInTheDocument()
  expect(screen.queryByText('문제')).toBeNull()
  expect(screen.getAllByText('ふりがな')).toHaveLength(1)
  expect(
    [...document.querySelectorAll('rt')].map((rt) => rt.textContent)
  ).toEqual(['ほん'])
})
