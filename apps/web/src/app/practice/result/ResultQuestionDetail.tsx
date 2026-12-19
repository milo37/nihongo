import { useRef } from 'react'
import { useTranslation } from 'react-i18next'
import type { ReactElement } from 'react'
import type { StudyResultItemView } from '@app/practice/adapters/studyResultView'
import { Explanation } from '@common/components/Explanation'
import {
  getResultStatus,
  ResultStatusIcon
} from '@app/practice/result/ResultStatusIcon'
import { formatNumber } from '@nihongo/browser/libs/localeFormatters'
import { getTagLabelInLocale } from '@common/libs/tagLabel'
import { resolveUiLocale } from '@nihongo/browser/i18n/types'
import { JaText } from '@common/components/JaText'
import { jaTextProps } from '@common/libs/jaSpacing'
import { SamePassageNote } from '@app/practice/components/SamePassageNote'
import {
  QuestionListening,
  QuestionPassage
} from '@app/practice/session/components/QuestionPassage'
import { readsOptionsAloud } from '@nihongo/contracts/question/listening'
import { useGradedFurigana } from '@app/practice/session/useFurigana'
import { PassageHead } from '@app/practice/session/components/QuestionPassageSections'
import {
  ResultAnswerComparison,
  ResultOptionBoxes,
  ResultManageButtons
} from '@app/practice/result/ResultQuestionSections'

export type ResultQuestionDetailProps = {
  readonly item: StudyResultItemView
  readonly ordinal: number
  /** #986: the number of the first question on this passage, if earlier. */
  readonly samePassageOrdinal?: number | null
  /** Guests see the bookmark (it explains sign-in) but not the report. */
  readonly canReport: boolean
  readonly isBookmarked: boolean
  readonly bookmarkDisabled: boolean
  readonly isResultSourceUnavailable: boolean
  readonly onToggleBookmark: () => void
}

export const ResultQuestionDetail = ({
  item,
  ordinal,
  samePassageOrdinal = null,
  canReport,
  isBookmarked,
  bookmarkDisabled,
  isResultSourceUnavailable,
  onToggleBookmark
}: ResultQuestionDetailProps): ReactElement => {
  const { i18n, t } = useTranslation('result')
  const { t: practiceT } = useTranslation('practice')
  const locale = resolveUiLocale(i18n.resolvedLanguage)
  const formattedOrdinal = formatNumber(ordinal, locale)
  const status = getResultStatus(item)
  const passageRef = useRef<HTMLElement>(null)
  const furigana = useGradedFurigana(
    item.question.furigana,
    readsOptionsAloud(item.question.questionType)
      ? []
      : [item.selectedOptionId, item.correctOptionId],
    item.explanationJa
  )
  const readings = item.question.furigana
  // One language per screen: a Japanese screen shows only tags with a
  // Japanese name, and none from the Korean-only legacy result (no summaries).
  const tagLabels = item.question.tagSummaries
    ? item.question.tagSummaries.flatMap((tag) => {
        const label = getTagLabelInLocale(tag, locale)
        return label ? [label] : []
      })
    : locale === 'ja'
      ? []
      : item.tags

  return (
    <article
      id="selected-result-question"
      className="study-result-detail"
      aria-labelledby="selected-result-question-title"
    >
      <div className="study-result-detail-heading">
        <p
          className={
            item.isCorrect ? 'result-mark-correct' : 'result-mark-wrong'
          }
        >
          <ResultStatusIcon status={status} />
          {t(`items.${status}`)} ·{' '}
          {t('navigation.question', { formattedOrdinal })}
        </p>
        {
          <ResultManageButtons
            item={item}
            ordinal={ordinal}
            canReport={canReport}
            isBookmarked={isBookmarked}
            bookmarkDisabled={bookmarkDisabled}
            isResultSourceUnavailable={isResultSourceUnavailable}
            onToggleBookmark={onToggleBookmark}
          />
        }
      </div>
      {tagLabels.length > 0 ? (
        <p className="study-result-tags">{tagLabels.join(' · ')}</p>
      ) : null}
      {item.question.passage && samePassageOrdinal !== null ? (
        <SamePassageNote
          text={t('items.samePassage', {
            formattedOrdinal: formatNumber(samePassageOrdinal, locale)
          })}
          tone="result"
        />
      ) : null}
      {item.question.passage ? (
        // #1389: the solve screen's passage, ふりがな switch included.
        <QuestionPassage
          key={item.question.id}
          className="study-result-passage"
          furigana={item.question.passageFurigana}
          furiganaScope="graded"
          hasOtherFurigana={furigana.hasOther}
          isDecorative={false}
          isSamePassage={false}
          passage={item.question.passage}
          passageAudio={null}
          passageRef={passageRef}
          push={undefined}
        />
      ) : furigana.hasOther && !item.question.listeningAudio ? (
        // furi3: no passage, so the same head row named 「문제」 holds the
        // switch for the question, options and explanation. JLP-1019: a
        // listening question's 「음성」 head holds it instead.
        <div className="study-passage study-result-passage">
          <PassageHead
            hasAudio={false}
            hasFurigana
            isFuriganaOn={furigana.isFuriganaOn}
            label="question"
            scope="graded"
          />
        </div>
      ) : null}
      {item.question.listeningAudio ? (
        // #1368: the solve screen's audio head and play row.
        <QuestionListening
          key={item.question.id}
          isDecorative={false}
          listeningAudio={item.question.listeningAudio}
          push={undefined}
          script={item.question.listeningScript ?? null}
          scriptFurigana={item.question.listeningScriptFurigana ?? null}
          hasOtherFurigana={furigana.hasOther}
        />
      ) : null}
      <h2
        id="selected-result-question-title"
        className="study-result-question-copy"
        data-furigana={furigana.isOn || undefined}
        {...jaTextProps(item.question.questionText)}
      >
        {item.question.questionText ? (
          <JaText
            ruby={furigana.ruby(item.question.questionText, readings?.question)}
            text={item.question.questionText}
          />
        ) : (
          // #1368: a quick response question has no text of its own.
          practiceT('session.question.listeningPrompt')
        )}
      </h2>
      {readsOptionsAloud(item.question.questionType) ? (
        <ResultOptionBoxes item={item} />
      ) : (
        <ResultAnswerComparison item={item} />
      )}
      <section
        className="study-result-explanation"
        aria-labelledby="selected-result-explanation-title"
      >
        <h3 id="selected-result-explanation-title">{t('items.explanation')}</h3>
        <Explanation
          explanationJa={item.explanationJa}
          explanationKo={item.explanationKo}
          rubyJa={furigana.ruby(
            item.explanationJa ?? '',
            readings?.explanationJa
          )}
          rubyKo={furigana.ruby(item.explanationKo, readings?.explanationKo)}
        />
      </section>
    </article>
  )
}
