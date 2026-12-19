import { useRef } from 'react'
import { useTranslation } from 'react-i18next'
import type { ReactElement, ReactNode, RefObject } from 'react'
import { Explanation } from '@common/components/Explanation'
import type { WrongNoteDetailView } from '@app/wrong-note/adapters/wrongNoteView'
import type { WrongNotePreviousAnswer } from '@app/wrong-note/adapters/wrongNotePreviousAnswer'
import { JaText } from '@common/components/JaText'
import {
  QuestionListening,
  QuestionPassage
} from '@app/practice/session/components/QuestionPassage'
import { useGradedFurigana } from '@app/practice/session/useFurigana'
import { PassageHead } from '@app/practice/session/components/QuestionPassageSections'
import type { JaRuby } from '@common/components/JaText'
import { jaTextProps } from '@common/libs/jaSpacing'

type WrongNoteDetailContentProps = {
  action?: ReactNode
  data: WrongNoteDetailView
  previousAnswer: WrongNotePreviousAnswer
  headingRef?: RefObject<HTMLHeadingElement | null>
}

/** The choices: the correct one, and the learner's earlier wrong pick. */
const ReviewOptions = ({
  isFuriganaOn,
  options,
  previousAnswer,
  rubyOf
}: {
  isFuriganaOn: boolean
  options: WrongNoteDetailView['question']['options']
  previousAnswer: WrongNotePreviousAnswer
  rubyOf: (optionId: string, text: string) => readonly JaRuby[] | undefined
}): ReactElement => {
  // Left uncompiled: the compiled parent already caches this section, and
  // compiling it too adds about 200 bytes gzip (#1124 bundle).
  'use no memo'
  const { t } = useTranslation('wrongNote')
  return (
    <ol className="review-options" data-furigana={isFuriganaOn || undefined}>
      {options.map((option) => {
        const isMine =
          previousAnswer.status === 'selected' &&
          previousAnswer.optionId === option.id &&
          !option.isCorrect
        return (
          <li
            key={option.id}
            className={
              option.isCorrect ? 'is-correct' : isMine ? 'is-mine' : ''
            }
          >
            <span {...jaTextProps(option.text)}>
              {option.label}.{' '}
              <JaText
                ruby={rubyOf(option.id, option.text)}
                text={option.text}
              />
            </span>
            {isMine ? (
              <strong>
                <span className="review-answer-mark" aria-hidden="true">
                  ✕{' '}
                </span>
                <span>{t('detail.myAnswer')}</span>
              </strong>
            ) : null}
            {option.isCorrect ? (
              <strong className="wrong-note-correct">
                <span className="review-answer-mark" aria-hidden="true">
                  ○{' '}
                </span>
                <span>{t('detail.correctAnswer')}</span>
                {previousAnswer.status === 'selected' &&
                previousAnswer.optionId === option.id ? (
                  <span> · {t('detail.myAnswer')}</span>
                ) : null}
              </strong>
            ) : null}
          </li>
        )
      })}
    </ol>
  )
}

export const WrongNoteDetailContent = ({
  action,
  data,
  previousAnswer,
  headingRef
}: WrongNoteDetailContentProps): ReactElement => {
  const { t } = useTranslation('wrongNote')
  const { t: commonT } = useTranslation('common')
  const { t: practiceT } = useTranslation('practice')
  const passageRef = useRef<HTMLElement>(null)
  const furigana = useGradedFurigana(
    data.question.furigana,
    data.question.options.map((option) => option.id),
    data.question.explanationJa
  )
  const readings = data.question.furigana
  return (
    <>
      <p className="review-item-meta">
        <span>
          {data.question.level} ·{' '}
          {commonT(`taxonomy.subjects.${data.question.subject}`)} ·{' '}
          <span className="wrong-note-meta-wrong">
            {t('card.wrongCount', { count: data.wrongNote.wrongCount })}
          </span>
        </span>
      </p>
      {data.question.passage ? (
        // #1389: the solve screen's passage, ふりがな switch included.
        <QuestionPassage
          key={data.question.id}
          className="review-passage"
          furigana={data.question.passageFurigana}
          furiganaScope="graded"
          hasOtherFurigana={furigana.hasOther}
          isDecorative={false}
          isSamePassage={false}
          passage={data.question.passage}
          passageAudio={null}
          passageRef={passageRef}
          push={undefined}
        />
      ) : furigana.hasOther && !data.question.listeningAudio ? (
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
      {data.question.listeningAudio ? (
        // #1368: the result's audio row and dialogue.
        <QuestionListening
          key={data.question.id}
          isDecorative={false}
          listeningAudio={data.question.listeningAudio}
          push={undefined}
          script={data.question.listeningScript ?? null}
          scriptFurigana={data.question.listeningScriptFurigana ?? null}
          hasOtherFurigana={furigana.hasOther}
        />
      ) : null}
      <h1
        ref={headingRef}
        className="review-question wrong-note-question"
        data-furigana={furigana.isOn || undefined}
        {...jaTextProps(data.question.questionText)}
        tabIndex={-1}
      >
        {data.question.questionText ? (
          <JaText
            ruby={furigana.ruby(data.question.questionText, readings?.question)}
            text={data.question.questionText}
          />
        ) : (
          // #1368: a quick response question has no text of its own.
          practiceT('session.question.listeningPrompt')
        )}
      </h1>
      {previousAnswer.status === 'unanswered' ? (
        <p className="review-notice" role="status">
          <span aria-hidden="true">– </span>
          <span>{t('detail.noAnswer')}</span>
        </p>
      ) : previousAnswer.status === 'unavailable' ||
        // JLP-1001: a failed read is a retry toast and offline is the shared
        // connection toast, so only these two stay as lines.
        previousAnswer.status === 'loading' ? (
        <p className="review-notice" role="status">
          {t(`detail.previousAnswer.${previousAnswer.status}`)}
        </p>
      ) : null}
      <ReviewOptions
        isFuriganaOn={furigana.isOn}
        options={data.question.options}
        previousAnswer={previousAnswer}
        rubyOf={(optionId, text) =>
          furigana.ruby(text, readings?.options?.[optionId])
        }
      />
      <section
        className="review-explanation"
        aria-labelledby="review-detail-explanation"
      >
        <h2 id="review-detail-explanation">{t('detail.explanation')}</h2>
        <Explanation
          key={data.question.id}
          explanationJa={data.question.explanationJa}
          explanationKo={data.question.explanationKo}
          rubyJa={furigana.ruby(
            data.question.explanationJa ?? '',
            readings?.explanationJa
          )}
          rubyKo={furigana.ruby(
            data.question.explanationKo,
            readings?.explanationKo
          )}
        />
      </section>
      {data.wrongNote.reviewAvailability === 'ARCHIVED' ? (
        <p className="review-notice" role="status">
          {t('detail.review.archived')}
        </p>
      ) : null}
      {/* null means no review version is pinned yet (just answered wrong),
          which is not a change. */}
      {data.currentReviewQuestionVersionId !== null &&
      data.currentReviewQuestionVersionId !== data.question.questionVersionId &&
      data.wrongNote.reviewAvailability !== 'ARCHIVED' ? (
        <p className="review-notice">{t('detail.versionChanged')}</p>
      ) : null}
      {action ? <div className="review-document-actions">{action}</div> : null}
    </>
  )
}
