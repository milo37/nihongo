import { render, screen } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import type { ReviewListItem } from '@nihongo/contracts/wrong-note/list-review-list'
import { resetFuriganaForTest } from '@app/practice/session/useFurigana'
import { ReviewList } from '@app/wrong-note/center/ReviewList'

beforeEach(() => {
  localStorage.clear()
  resetFuriganaForTest()
})

const item = (
  questionId: string,
  questionPreviewFurigana: ReviewListItem['questionPreviewFurigana']
): ReviewListItem => ({
  questionId,
  currentQuestionVersionId: `${questionId}-v1`,
  level: 'N5',
  subject: 'VOCABULARY',
  questionType: 'KANJI_READING',
  // 母 and 朝 read, counted in code points.
  questionPreview: '母が「朝ですよ。」',
  questionPreviewFurigana,
  reviewState: 'TO_REVIEW',
  wrongCount: 1,
  lastWrongAt: '2026-12-01T00:00:00.000Z',
  lastReviewedAt: null
})

const renderList = (items: readonly ReviewListItem[]) =>
  render(
    <MemoryRouter>
      <ReviewList
        busy={false}
        formatDate={(value) => value}
        formatShortDate={(value) => value}
        items={items}
        returnTo="/wrong-notes"
        rowLinks={{ current: new Map() }}
        state="TO_REVIEW"
      />
    </MemoryRouter>
  )

describe('list readings (JLP-1006)', () => {
  const readings = [
    { start: 0, length: 1, reading: 'はは' },
    { start: 3, length: 1, reading: 'あさ' }
  ]

  it('reads the words in whole boxes, and the result screen switch turns them off', async () => {
    const { container } = renderList([item('q1', readings)])
    const title = container.querySelector('.wrong-note-item-title')
    expect(title).toHaveAttribute('data-furigana', 'true')
    // Each read word is one box, so the … never cuts it in half.
    expect(
      [...container.querySelectorAll('.ja-ruby-unit')].map(
        (unit) => unit.textContent
      )
    ).toEqual(['母はは', '朝あさ'])
    const toggle = screen.getByRole('button', { name: 'ふりがな 보기' })
    expect(toggle).toHaveAttribute('aria-pressed', 'true')
    await userEvent.setup().click(toggle)
    expect(container.querySelector('ruby')).toBeNull()
    expect(title).not.toHaveAttribute('data-furigana')
    // The same setting as the result screen.
    expect(localStorage.getItem('harumaru:furigana-graded:v1')).toBe('0')
  })

  it('has no switch when no row has readings', () => {
    renderList([item('q1', null), item('q2', undefined)])
    expect(
      screen.queryByRole('button', { name: 'ふりがな 보기' })
    ).not.toBeInTheDocument()
  })
})
