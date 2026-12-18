import { useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import type { ReactElement } from 'react'
import type { StudySessionView } from '@app/practice/adapters/studySessionView'
import type { StudyResultItemView } from '@app/practice/adapters/studyResultView'
import { getStudyDraftPrincipalScope } from '@app/practice/draft/studyDraftPrincipalScope'
import { getButtonClassName } from '@nihongo/browser/common/components/Button'
import { Explanation } from '@common/components/Explanation'
import { toWrongNoteReviewState } from '@nihongo/contracts/wrong-note/list-review-list'
import { ReviewStatus } from '@app/wrong-note/components/ReviewStatus'
import { useGetWrongNote } from '@app/wrong-note/hooks/useGetWrongNote'
import { readReviewReturnContext } from '@app/wrong-note/reviewReturnContext'
import { useAuth } from '@nihongo/browser/provider/ProtectedRouteProvider'
import { resolveUiLocale } from '@nihongo/browser/i18n/types'
import { formatNumber } from '@nihongo/browser/libs/localeFormatters'
import { JaText } from '@common/components/JaText'
import { QuestionPassage } from '@app/practice/session/components/QuestionPassage'
import { useGradedFurigana } from '@app/practice/session/useFurigana'
import { PassageHead } from '@app/practice/session/components/QuestionPassageSections'
import { jaTextProps } from '@common/libs/jaSpacing'
import { QuestionListening } from '@app/practice/session/components/QuestionPassage'
import { readsOptionsAloud } from '@nihongo/contracts/question/listening'
import { ResultOptionBoxes } from '@app/practice/result/ResultQuestionSections'
import {
  AnswerComparison,
  OutlineIcon,
  ReviewFeedback
} from '@app/practice/result/ReviewCompletionSections'

export const ReviewCompletion = ({
  item,
  session
}: {
  item: StudyResultItemView
  session: StudySessionView['session']
}): ReactElement => {
  const { i18n, t } = useTranslation('wrongNote')
  const { t: commonT } = useTranslation('common')
  const { t: practiceT } = useTranslation('practice')
  const { user } = useAuth()
  const locale = resolveUiLocale(i18n.resolvedLanguage)
  const current = useGetWrongNote(item.question.id, true)
  const context = readReviewReturnContext(
    getStudyDraftPrincipalScope(user),
    session.id
  )
  const returnTo =
    context?.questionId === item.question.id ? context.returnTo : '/wrong-notes'
  const heading = useRef<HTMLHeadingElement>(null)
  const passageRef = useRef<HTMLElement>(null)
  const furigana = useGradedFurigana(
    item.question.furigana,
    readsOptionsAloud(item.question.questionType)
      ? []
      : [item.selectedOptionId, item.correctOptionId],
    item.explanationJa
  )
  const readings = item.question.furigana
  useEffect(() => {
    heading.current?.focus()
  }, [])
  const fresh =
    current.isFetchedAfterMount &&
    !current.isFetching &&
    !current.isError &&
    current.fetchStatus !== 'paused'
  const status = fresh ? current.data?.wrongNote.status : undefined
  const state = status ? toWrongNoteReviewState(status) : undefined
  return (
    <section className="review-document review-completion">
      <header>
        <h1 className="review-title" tabIndex={-1} ref={heading}>
          {t('integration.complete.title')}
        </h1>
        <p className="review-document-meta">
          {session.level} · {commonT(`taxonomy.subjects.${session.subject}`)} ·{' '}
          {t('integration.count', { formattedCount: formatNumber(1, locale) })}
        </p>
      </header>
      <ReviewFeedback
        item={item}
        state={state}
        fresh={fresh}
        current={current}
      />
      <div className="review-current-status">
        <span>{t('integration.complete.current')}</span>
        {state ? (
          <ReviewStatus state={state} />
        ) : (
          <span>{t('integration.complete.unconfirmed')}</span>
        )}
      </div>
      {item.question.passage ? (
        // #1389: the solve screen's passage, ふりがな switch included.
        <QuestionPassage
          key={item.question.id}
          className="review-passage"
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
        <div className="study-passage review-passage">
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
        // #1368: the same audio head, open play row and script as the result.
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
        className="review-question"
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
        <AnswerComparison item={item} />
      )}
      <section
        className="review-explanation"
        aria-labelledby="review-completion-explanation"
      >
        <h2 id="review-completion-explanation">{t('detail.explanation')}</h2>
        <Explanation
          key={item.question.id}
          explanationJa={item.explanationJa}
          explanationKo={item.explanationKo}
          rubyJa={furigana.ruby(
            item.explanationJa ?? '',
            readings?.explanationJa
          )}
          rubyKo={furigana.ruby(item.explanationKo, readings?.explanationKo)}
        />
      </section>
      <div className="review-document-actions">
        <Link
          className={getButtonClassName()}
          to={returnTo}
          state={{ reviewFocus: item.question.id }}
        >
          <OutlineIcon size={20}>
            <path d="M19 12H5m7 7-7-7 7-7" />
          </OutlineIcon>
          {t('integration.back')}
        </Link>
      </div>
    </section>
  )
}
