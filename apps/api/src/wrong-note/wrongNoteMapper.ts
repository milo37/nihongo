import type { GetWrongNoteResponse } from '@nihongo/contracts/wrong-note/get-wrong-note'
import {
  compareWrongNoteTagLabels,
  trimWrongNoteTagLabel,
  type WrongNoteSummary
} from '@nihongo/contracts/wrong-note/list-wrong-notes'
import { listeningScriptSchema } from '@nihongo/contracts/question/listening'
import { toPublicPracticeQuestion } from '../question/questionMapper.js'
import {
  clipPreviewFurigana,
  withReviewedReadings,
  type ReviewedReadings
} from '../question/reviewedFurigana.js'
import type {
  HistoricalQuestionSummaryRecord,
  HistoricalReviewedQuestionRecord,
  WrongNoteDetailRecord,
  WrongNoteReadRecord
} from './wrongNoteRepository.js'

const QUESTION_PREVIEW_MAX_LENGTH = 160

export class WrongNoteMapperIntegrityError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'WrongNoteMapperIntegrityError'
  }
}

/**
 * The list line of a wrong note. #1368: a quick response question has no
 * question text, so its line is the first line of its dialogue.
 */
export const createWrongNoteQuestionPreview = (
  questionText: string,
  listeningScript?: unknown
): string => {
  const script =
    questionText.trim().length === 0
      ? listeningScriptSchema.safeParse(listeningScript)
      : undefined
  const text = script?.success ? script.data[0]!.text : questionText
  const characters = [...text]

  if (characters.length <= QUESTION_PREVIEW_MAX_LENGTH) {
    return text
  }

  return `${characters.slice(0, QUESTION_PREVIEW_MAX_LENGTH - 3).join('')}...`
}

const toDistinctSortedTagLabels = (
  tags: readonly { readonly label: string }[]
): string[] => {
  const exactLabels = new Set<string>()
  const labels: string[] = []

  for (const { label } of tags.toSorted((left, right) =>
    compareWrongNoteTagLabels(left.label, right.label)
  )) {
    const trimmed = trimWrongNoteTagLabel(label)
    if (!exactLabels.has(trimmed)) {
      exactLabels.add(trimmed)
      labels.push(trimmed)
    }
  }

  return labels
}

const assertReadableRecord = (record: WrongNoteReadRecord): void => {
  if (record.nextReviewAt === null) {
    throw new WrongNoteMapperIntegrityError(
      'WrongNote is missing its required ReviewSchedule.'
    )
  }
  if (
    record.question.id !== record.questionId ||
    record.question.questionVersionId.length === 0
  ) {
    throw new WrongNoteMapperIntegrityError(
      'WrongNote historical question identity is inconsistent.'
    )
  }
}

const toAvailability = (
  record: WrongNoteReadRecord
): WrongNoteSummary['reviewAvailability'] =>
  record.questionLifecycleStatus === 'ACTIVE' &&
  record.currentPublishedVersionStatus === 'PUBLISHED'
    ? 'AVAILABLE'
    : 'ARCHIVED'

const toWrongNoteSummaryFromQuestion = (
  record: WrongNoteReadRecord,
  question: HistoricalQuestionSummaryRecord & {
    readonly readings?: ReviewedReadings
  }
): WrongNoteSummary => {
  assertReadableRecord(record)
  if (question.id !== record.questionId) {
    throw new WrongNoteMapperIntegrityError(
      'WrongNote summary does not use the last-wrong question identity.'
    )
  }

  const questionPreview = createWrongNoteQuestionPreview(
    question.questionText,
    question.listeningScript
  )
  return {
    questionId: record.questionId,
    level: question.level,
    subject: question.subject,
    questionType: question.questionType,
    questionPreview,
    questionPreviewFurigana: clipPreviewFurigana(
      question.questionText,
      questionPreview,
      question.readings?.questionTextFurigana
    ),
    wrongCount: record.wrongCount,
    correctStreak: record.correctStreak,
    status: record.status,
    lastWrongAt: record.lastWrongAt.toISOString(),
    lastReviewedAt: record.lastReviewedAt?.toISOString() ?? null,
    nextReviewAt: record.nextReviewAt!.toISOString(),
    tags: toDistinctSortedTagLabels(question.tags),
    hasMemo: false,
    reviewAvailability: toAvailability(record)
  }
}

const toReviewedQuestion = (question: HistoricalReviewedQuestionRecord) => {
  if (question.correctOptionId === null) {
    throw new WrongNoteMapperIntegrityError(
      'Historical last-wrong version has no correct option.'
    )
  }

  return withReviewedReadings(
    {
      ...toPublicPracticeQuestion({
        id: question.id,
        questionVersionId: question.questionVersionId,
        level: question.level,
        subject: question.subject,
        questionType: question.questionType,
        passage: question.passage,
        passageFurigana: question.passageFurigana,
        questionText: question.questionText,
        difficulty: question.difficulty,
        ...(question.listeningAudio === undefined
          ? {}
          : { listeningAudio: question.listeningAudio }),
        options: question.options,
        tags: question.tags
      }),
      correctOptionId: question.correctOptionId,
      explanationKo: question.explanationKo,
      explanationJa: question.explanationJa,
      // #1368: a listening question's dialogue, as on the result.
      ...(question.listeningScript === undefined
        ? {}
        : {
            listeningScript: question.listeningScript.map((line) => ({
              ...line
            }))
          })
    },
    question.readings
  )
}

export const toWrongNoteDetail = (
  record: WrongNoteDetailRecord
): GetWrongNoteResponse => {
  const wrongNote = toWrongNoteSummaryFromQuestion(record, record.question)
  const question = toReviewedQuestion(record.question)

  return {
    wrongNote,
    question,
    memo: null,
    lastWrongQuestionVersionId: record.question.questionVersionId,
    currentReviewQuestionVersionId: record.currentReviewQuestionVersionId
  }
}
