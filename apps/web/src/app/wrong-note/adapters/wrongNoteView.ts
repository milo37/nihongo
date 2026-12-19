import type { FuriganaSegment } from '@nihongo/contracts/question/get-question'
import type { GetWrongNoteResponse } from '@nihongo/contracts/wrong-note/get-wrong-note'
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

export interface WrongNoteDetailView {
  wrongNote: {
    questionId: string
    wrongCount: number
    correctStreak: number
    status: WrongNoteStatus
    lastWrongAt: string
    lastReviewedAt: string | null
    nextReviewAt: string | null
    reviewAvailability: 'ARCHIVED' | 'AVAILABLE'
  }
  question: {
    id: string
    questionVersionId: string | null
    level: JlptLevel
    subject: QuestionSubject
    questionType: QuestionType
    passage: string | null
    /** #1368: a listening question's audio and dialogue. */
    listeningAudio?: ListeningAudioRef | null
    listeningScript?: ListeningScript | null
    /** JLP-1019: the dialogue's readings, one list per line; null if none. */
    listeningScriptFurigana?: readonly (readonly FuriganaSegment[])[] | null
    /** #1389: the reviewed readings, as on the solve screen; null if none. */
    passageFurigana?: readonly FuriganaSegment[] | null
    /** #1413: question, option and explanation readings. */
    furigana?: GradedFurigana
    questionText: string
    options: Array<PracticeQuestionOption & { isCorrect: boolean }>
    explanationKo: string
    explanationJa: string | null
    difficulty: QuestionDifficulty
    tags: string[]
  }
  memo: string | null
  lastWrongQuestionVersionId: string | null
  currentReviewQuestionVersionId: string | null
  canRetry: boolean
  canUpdateMemo: boolean
}

export const toCanonicalWrongNoteDetailView = (
  response: GetWrongNoteResponse
): WrongNoteDetailView => ({
  wrongNote: {
    questionId: response.wrongNote.questionId,
    wrongCount: response.wrongNote.wrongCount,
    correctStreak: response.wrongNote.correctStreak,
    status: response.wrongNote.status,
    lastWrongAt: response.wrongNote.lastWrongAt,
    lastReviewedAt: response.wrongNote.lastReviewedAt,
    nextReviewAt: response.wrongNote.nextReviewAt,
    reviewAvailability: response.wrongNote.reviewAvailability
  },
  question: {
    id: response.question.id,
    questionVersionId: response.question.questionVersionId,
    level: response.question.level,
    subject: response.question.subject,
    questionType: response.question.questionType,
    passage: response.question.passage,
    listeningAudio: response.question.listeningAudio ?? null,
    listeningScript: response.question.listeningScript ?? null,
    listeningScriptFurigana: response.question.listeningScriptFurigana ?? null,
    passageFurigana: response.question.passageFurigana ?? null,
    // #1413: toGradedFurigana (studyResultView) written out. Importing it
    // makes this chunk load the result adapters and splits a new file.
    furigana: {
      question: response.question.questionTextFurigana ?? null,
      options: Object.fromEntries(
        response.question.options.flatMap(({ id, textFurigana }) =>
          textFurigana?.length ? [[id, textFurigana]] : []
        )
      ),
      explanationJa: response.question.explanationJaFurigana ?? null,
      explanationKo: response.question.explanationKoFurigana ?? null
    },
    questionText: response.question.questionText,
    options: response.question.options.map((option) => ({
      ...option,
      isCorrect: option.id === response.question.correctOptionId
    })),
    explanationKo: response.question.explanationKo,
    explanationJa: response.question.explanationJa,
    difficulty: response.question.difficulty,
    tags: response.question.tags.map(({ label }) => label)
  },
  memo: response.memo,
  lastWrongQuestionVersionId: response.lastWrongQuestionVersionId,
  currentReviewQuestionVersionId: response.currentReviewQuestionVersionId,
  canRetry: false,
  canUpdateMemo: false
})
