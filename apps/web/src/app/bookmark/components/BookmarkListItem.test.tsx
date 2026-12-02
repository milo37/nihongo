import { render, screen } from '@testing-library/react'
import type { ComponentProps } from 'react'
import { BookmarkListItem } from '@app/bookmark/components/BookmarkListItem'
import { appI18n } from '@nihongo/browser/i18n/config'

type Bookmark = ComponentProps<typeof BookmarkListItem>['bookmark']

const bookmark = {
  questionId: 'question-1',
  createdAt: '2026-11-14T00:00:00.000Z',
  question: {
    level: 'N5',
    subject: 'GRAMMAR',
    questionType: 'GRAMMAR_SELECT',
    questionTextPreview: '本は つくえの 上（ ）あります。',
    // #976: the first tag has no Japanese name, the second has one.
    tags: [
      { label: '경어', labelJa: null },
      { label: '조사', labelJa: '助詞' }
    ]
  }
} as unknown as Bookmark

const renderItem = (
  locale: 'ko' | 'ja',
  { item = bookmark, isFuriganaOn = false } = {}
) =>
  render(
    <ul>
      <BookmarkListItem
        bookmark={item}
        isDeleting={false}
        isFuriganaOn={isFuriganaOn}
        isRemoveDisabled={false}
        locale={locale}
        onRemove={() => undefined}
        removeButtonRef={() => undefined}
      />
    </ul>
  )

afterEach(async () => {
  await appI18n.changeLanguage('ko')
})

it('shows only Japanese tag names on a Japanese screen (#976)', async () => {
  await appI18n.changeLanguage('ja')
  renderItem('ja')
  expect(screen.getByText(/助詞/u)).toBeVisible()
  expect(screen.queryByText(/경어|조사/u)).toBeNull()
})

it('shows the Korean tag name on a Korean screen (#976)', () => {
  renderItem('ko')
  expect(screen.getByText(/경어/u)).toBeVisible()
  expect(screen.queryByText(/助詞/u)).toBeNull()
})

describe('list readings (JLP-1006)', () => {
  // 本 and 上 read, counted in code points.
  const withReadings = {
    ...bookmark,
    question: {
      ...bookmark.question,
      questionTextPreviewFurigana: [
        { start: 0, length: 1, reading: 'ほん' },
        { start: 8, length: 1, reading: 'うえ' }
      ]
    }
  } as unknown as Bookmark

  it('puts the readings over the words when ふりがな is on', () => {
    const { container } = renderItem('ko', {
      item: withReadings,
      isFuriganaOn: true
    })
    const text = container.querySelector('.study-list-text')
    expect(text).toHaveAttribute('data-furigana', 'true')
    expect(
      [...container.querySelectorAll('ruby')].map((ruby) => ruby.textContent)
    ).toEqual(['本ほん', '上うえ'])
    // Each read word is one box, so the two-line … takes it whole with
    // its reading (none left over the …).
    expect(
      [...container.querySelectorAll('.ja-ruby-unit')].map(
        (unit) => unit.textContent
      )
    ).toEqual(['本ほん', '上うえ'])
    // The readings are for the eye; the text reads as written.
    expect(text?.querySelector('rt')).toHaveAttribute('aria-hidden', 'true')
  })

  it('shows the plain text when ふりがな is off', () => {
    const { container } = renderItem('ko', { item: withReadings })
    expect(container.querySelector('ruby')).toBeNull()
    expect(container.querySelector('.study-list-text')).not.toHaveAttribute(
      'data-furigana'
    )
  })
})
