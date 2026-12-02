import { useTranslation } from 'react-i18next'
import type { ReactElement } from 'react'
import type { StudyResultItemView } from '@app/practice/adapters/studyResultView'
import { QuestionReportDialog } from '@app/question-report/components/QuestionReportDialog'
import { Button } from '@nihongo/browser/common/components/Button'
import { Icon } from '@nihongo/browser/common/components/Icon'
import { formatNumber } from '@nihongo/browser/libs/localeFormatters'
import { resolveUiLocale } from '@nihongo/browser/i18n/types'
import { JaText } from '@common/components/JaText'
import { useGradedFurigana } from '@app/practice/session/useFurigana'
import { jaTextProps } from '@common/libs/jaSpacing'
import type { ResultQuestionDetailProps } from '@app/practice/result/ResultQuestionDetail'

/** Bookmark toggle and, when the version is known, the report dialog. */
export const ResultManageButtons = ({
  item,
  ordinal,
  canReport,
  isBookmarked,
  bookmarkDisabled,
  isResultSourceUnavailable,
  onToggleBookmark
}: Pick<
  ResultQuestionDetailProps,
  | 'item'
  | 'ordinal'
  | 'canReport'
  | 'isBookmarked'
  | 'bookmarkDisabled'
  | 'isResultSourceUnavailable'
  | 'onToggleBookmark'
>): ReactElement => {
  const { i18n, t } = useTranslation('result')
  const formattedOrdinal = formatNumber(
    ordinal,
    resolveUiLocale(i18n.resolvedLanguage)
  )
  return (
    <div className="study-result-tools">
      <Button
        // JLP-878: the words stay '책갈피'; the ribbon fills in brand red
        // when it is in, and the button draws no pressed box.
        className="ui-button-toggle-icon study-result-bookmark"
        variant="ghost"
        disabled={!item.question.questionVersionId}
        // Focus stays here while busy (a toast closed with Esc returns to it).
        aria-disabled={bookmarkDisabled || undefined}
        // The name is the visible word with the question number before it
        // (WCAG 2.5.3 label in name); aria-pressed says whether it is in.
        aria-pressed={isBookmarked}
        data-selected={isBookmarked}
        onClick={() => {
          if (!bookmarkDisabled) onToggleBookmark()
        }}
      >
        <Icon name="bookmark" />
        <span className="sr-only">
          {t('bookmark.namePrefix', { formattedOrdinal })}
        </span>
        {t('bookmark.add')}
      </Button>
      {canReport &&
      item.question.questionVersionId &&
      !isResultSourceUnavailable ? (
        <QuestionReportDialog
          questionId={item.question.id}
          questionVersionId={item.question.questionVersionId}
          ordinal={ordinal}
        />
      ) : null}
    </div>
  )
}

/** The learner's answer next to the correct answer. */
export const ResultAnswerComparison = ({
  item
}: {
  item: StudyResultItemView
}): ReactElement => {
  const { t } = useTranslation('result')
  const selectedOption = item.question.options.find(
    (option) => option.id === item.selectedOptionId
  )
  const correctOption = item.question.options.find(
    (option) => option.id === item.correctOptionId
  )
  const furigana = useGradedFurigana(
    item.question.furigana,
    [item.selectedOptionId, item.correctOptionId],
    item.explanationJa
  )
  return (
    <dl
      className="study-result-answer-comparison"
      data-furigana={furigana.isOn || undefined}
    >
      <div>
        <dt
          className={
            item.isCorrect ? 'result-mark-correct' : 'result-mark-wrong'
          }
        >
          {t('items.selectedAnswer')}
        </dt>
        <dd {...(selectedOption ? jaTextProps(selectedOption.text) : {})}>
          {selectedOption ? (
            <>
              {selectedOption.label}.{' '}
              <JaText
                ruby={furigana.ruby(
                  selectedOption.text,
                  item.question.furigana?.options?.[selectedOption.id]
                )}
                text={selectedOption.text}
              />
            </>
          ) : (
            t('items.unanswered')
          )}
        </dd>
      </div>
      <div>
        <dt className="result-mark-correct">{t('items.correctAnswer')}</dt>
        <dd {...(correctOption ? jaTextProps(correctOption.text) : {})}>
          {correctOption ? (
            <>
              {correctOption.label}.{' '}
              <JaText
                ruby={furigana.ruby(
                  correctOption.text,
                  item.question.furigana?.options?.[correctOption.id]
                )}
                text={correctOption.text}
              />
            </>
          ) : (
            t('items.correctAnswerUnavailable')
          )}
        </dd>
      </div>
    </dl>
  )
}

/**
 * #1368: a listening question whose options were only numbers shows them all
 * after grading, in the wrong-note option boxes (mine, correct, the rest).
 */
export const ResultOptionBoxes = ({
  item
}: {
  item: StudyResultItemView
}): ReactElement => {
  const { t } = useTranslation('result')
  return (
    <ol className="review-options">
      {item.question.options.map((option) => {
        const isCorrect = option.id === item.correctOptionId
        const isMine = !isCorrect && option.id === item.selectedOptionId
        return (
          <li
            key={option.id}
            className={isCorrect ? 'is-correct' : isMine ? 'is-mine' : ''}
          >
            <span {...jaTextProps(option.text)}>
              {option.label}. <JaText text={option.text} />
            </span>
            {isMine || isCorrect ? (
              <strong className={isCorrect ? 'wrong-note-correct' : undefined}>
                <span className="review-answer-mark" aria-hidden="true">
                  {isCorrect ? '○ ' : '✕ '}
                </span>
                <span>
                  {t(
                    isCorrect ? 'items.correctAnswer' : 'items.selectedAnswer'
                  )}
                </span>
              </strong>
            ) : null}
          </li>
        )
      })}
    </ol>
  )
}
