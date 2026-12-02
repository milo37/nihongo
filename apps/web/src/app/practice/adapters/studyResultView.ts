import type { FuriganaSegment } from '@nihongo/contracts/question/get-question'
import type { StudyResult } from '@nihongo/contracts/study/study-result'
import { toGradedFurigana } from '@app/practice/session/passageFurigana'
import type { GradedFurigana } from '@app/practice/session/passageFurigana'
import type {
  ListeningAudioRef,
  ListeningScript
} from '@nihongo/contracts/question/listening'
import type {
  JlptLevel,
  PracticeQuestionOption,
  QuestionDifficulty,
  QuestionSubject,
  QuestionType,
  WrongNoteStatus
} from '@nihongo/browser/common/types/domain'

interface StudyResultQuestionView {
  id: string
  questionVersionId: string | null
  level: JlptLevel
  subject: QuestionSubject
  questionType: QuestionType
  passage: string | null
  /** #986: questions on the same passage share it; absent from older APIs. */
  passageId?: string | null
  /** #1368: a listening question's dialogue audio. */
  listeningAudio?: ListeningAudioRef | null
  /** #1368: the dialogue, after grading. */
  listeningScript?: ListeningScript | null
  /** #1389: the reviewed readings, as on the solve screen; null if none. */
  passageFurigana?: readonly FuriganaSegment[] | null
  /** #1413: question, option and explanation readings. */
  furigana?: GradedFurigana
  questionText: string
  options: PracticeQuestionOption[]
  difficulty: QuestionDifficulty
  tags: string[]
  tagSummaries?: Array<{
    id: string
    label: string
    labelJa?: string | null
  }> | null
}

export interface StudyResultItemView {
  sessionQuestionId: string | null
  question: StudyResultQuestionView
  selectedOptionId: string | null
  correctOptionId: string
  isCorrect: boolean
  explanationKo: string
  explanationJa: string | null
  tags: string[]
  wrongNoteStatus: WrongNoteStatus | null
}

export interface StudyResultView {
  sessionId: string
  totalCount: number
  correctCount: number
  incorrectCount: number
  correctRate: number
  durationSec: number
  submittedAt: string | null
  items: StudyResultItemView[]
  /**
   * #1094: only the submission answer that earned today's stamp says true;
   * the result read never does, so reopening shows no stamp.
   */
  stampEarned?: boolean
}

export const toCanonicalStudyResultView = (
  response: StudyResult & { stampEarned?: boolean }
): StudyResultView => ({
  sessionId: response.sessionId,
  stampEarned: response.stampEarned === true,
  totalCount: response.totalCount,
  correctCount: response.correctCount,
  incorrectCount: response.incorrectCount,
  correctRate: response.correctRate,
  durationSec: response.durationSec,
  submittedAt: response.submittedAt,
  items: response.items.map((item) => {
    const tags = item.question.tags.map(({ label }) => label)

    return {
      sessionQuestionId: item.sessionQuestionId,
      question: {
        id: item.question.id,
        questionVersionId: item.question.questionVersionId,
        level: item.question.level,
        subject: item.question.subject,
        questionType: item.question.questionType,
        passage: item.question.passage,
        passageId: item.question.passageId ?? null,
        listeningAudio: item.question.listeningAudio ?? null,
        listeningScript: item.question.listeningScript ?? null,
        passageFurigana: item.question.passageFurigana ?? null,
        furigana: toGradedFurigana(item.question),
        questionText: item.question.questionText,
        options: item.question.options,
        difficulty: item.question.difficulty,
        tags,
        tagSummaries: item.question.tags
      },
      selectedOptionId: item.selectedOptionId,
      correctOptionId: item.question.correctOptionId,
      isCorrect: item.isCorrect,
      explanationKo: item.question.explanationKo,
      explanationJa: item.question.explanationJa,
      tags,
      wrongNoteStatus: item.wrongNoteStatus
    }
  })
})
