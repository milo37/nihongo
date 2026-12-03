import { useTranslation } from 'react-i18next'
import { useEffect, useState } from 'react'
import type { MouseEvent, ReactElement } from 'react'
import type { BookmarkSummary } from '@nihongo/contracts/bookmark/bookmark'
import { Icon } from '@nihongo/browser/common/components/Icon'
import { Button } from '@nihongo/browser/common/components/Button'
import type { UiLocale } from '@nihongo/browser/i18n/types'
import { formatDateTime } from '@nihongo/browser/libs/localeFormatters'
import { StudyListRow } from '@common/components/StudyList'
import { getTagLabelInLocale } from '@common/libs/tagLabel'
import { JaText } from '@common/components/JaText'
import { listRuby } from '@app/practice/session/passageFurigana'

type BookmarkListItemProps = {
  bookmark: BookmarkSummary
  isDeleting: boolean
  /** The graded ふりがな setting (JLP-1006). */
  isFuriganaOn: boolean
  isRemoveDisabled: boolean
  locale: UiLocale
  onRemove: (event: MouseEvent<HTMLButtonElement>) => void
  removeButtonRef: (element: HTMLButtonElement | null) => void
}

/** A list row (ux2 §4): not a link, so only the remove button is pressed. */
export const BookmarkListItem = ({
  bookmark,
  isDeleting,
  isFuriganaOn,
  isRemoveDisabled,
  locale,
  onRemove,
  removeButtonRef
}: BookmarkListItemProps): ReactElement => {
  const { t } = useTranslation('bookmark')
  const { t: commonT } = useTranslation('common')
  const { question } = bookmark
  const questionTypeLabel = commonT(
    `taxonomy.questionTypes.${question.questionType}`
  )
  // Two topic labels at most: the question type, then the first tag.
  // A Japanese screen shows a tag only when it has a Japanese name (#976).
  const tagLabels = question.tags.flatMap((tag) => {
    const label = getTagLabelInLocale(tag, locale)
    return label ? [label] : []
  })
  const topics = [
    questionTypeLabel,
    ...tagLabels.filter((label) => label !== questionTypeLabel)
  ].slice(0, 2)
  const ruby = listRuby(
    question.questionTextPreview,
    question.questionTextPreviewFurigana,
    isFuriganaOn,
    question.questionType
  )
  // Shown on hover and keyboard focus; Esc hides it (WCAG 1.4.13).
  const [isTipOpen, setIsTipOpen] = useState(false)
  useEffect(() => {
    if (!isTipOpen) return
    const closeOnEscape = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') setIsTipOpen(false)
    }
    document.addEventListener('keydown', closeOnEscape)
    return () => document.removeEventListener('keydown', closeOnEscape)
  }, [isTipOpen])
  return (
    <StudyListRow
      meta={
        <>
          {question.level} · {commonT(`taxonomy.subjects.${question.subject}`)}
          <span className="bookmark-topics">{topics.join(' · ')}</span>
        </>
      }
      text={
        ruby ? (
          <JaText ruby={ruby} rubyUnit text={question.questionTextPreview} />
        ) : (
          question.questionTextPreview
        )
      }
      hasFurigana={Boolean(ruby)}
      sub={
        <time dateTime={bookmark.createdAt}>
          {t('savedOn', {
            date: formatDateTime(bookmark.createdAt, locale, {
              month: 'long',
              day: 'numeric'
            })
          })}
        </time>
      }
      end={
        <span
          className="bookmark-remove-wrap"
          onMouseEnter={() => setIsTipOpen(true)}
          onMouseLeave={() => setIsTipOpen(false)}
          onFocus={() => setIsTipOpen(true)}
          onBlur={() => setIsTipOpen(false)}
        >
          <Button
            id={`bookmark-remove-${bookmark.questionId}`}
            ref={removeButtonRef}
            className="bookmark-remove"
            size="sm"
            variant="ghost"
            aria-label={t('remove')}
            disabled={isRemoveDisabled}
            aria-busy={isDeleting || undefined}
            onClick={onRemove}
          >
            <Icon name="bookmark" className="bookmark-remove-icon" />
          </Button>
          {/* ux2 §4. The text repeats the button name, so it is hidden from
              screen readers. It touches the button so the pointer can move
              onto it. The 44px target reaches into the page margin so the
              question keeps ≥300px. */}
          {isTipOpen ? (
            <span aria-hidden="true" className="bookmark-remove-tip">
              {t('remove')}
            </span>
          ) : null}
        </span>
      }
    />
  )
}
