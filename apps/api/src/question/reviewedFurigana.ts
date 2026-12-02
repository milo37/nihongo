import type { FuriganaSegment } from '@nihongo/contracts/question/get-question'
import {
  toPassageFurigana,
  type PassageFuriganaRow
} from './passageFurigana.js'

/**
 * #1413: the readings a learner sees after the answer (result, finished
 * retry, wrong note detail) on the question text, the options and the two
 * explanations. Each one passes the same check as the passage readings:
 * reviewed, made for exactly this text, groups in order without a space or
 * line break. Anything else is null. Never sent while solving.
 */
export type Readings = readonly FuriganaSegment[] | null

export interface ReviewedReadings {
  readonly questionTextFurigana: Readings
  readonly explanationJaFurigana: Readings
  readonly explanationKoFurigana: Readings
  /** By option id. */
  readonly optionFurigana: ReadonlyMap<string, Readings>
}

export interface TextFuriganaRow extends PassageFuriganaRow {
  readonly target: string
  readonly questionVersionId: string | null
  readonly questionOptionId: string | null
}

type FuriganaReader = {
  readonly furigana: {
    findMany: (args: {
      where: {
        OR: [
          { questionVersionId: { in: string[] } },
          { questionOptionId: { in: string[] } }
        ]
      }
      select: {
        target: true
        questionVersionId: true
        questionOptionId: true
        origin: true
        textMd5: true
        segments: true
      }
    }) => Promise<
      Array<{
        target: string
        questionVersionId: string | null
        questionOptionId: string | null
        origin: string
        textMd5: string
        segments: unknown
      }>
    >
  }
}

/**
 * The furigana rows of these versions and options, in one query of its own:
 * a nested relation beside the options would make Prisma send two queries at
 * once on a transaction's single connection.
 */
export const findTextFurigana = async (
  client: FuriganaReader,
  versionIds: readonly string[],
  optionIds: readonly string[]
): Promise<TextFuriganaRow[]> =>
  versionIds.length === 0 && optionIds.length === 0
    ? []
    : client.furigana.findMany({
        where: {
          OR: [
            { questionVersionId: { in: [...versionIds] } },
            { questionOptionId: { in: [...optionIds] } }
          ]
        },
        select: {
          target: true,
          questionVersionId: true,
          questionOptionId: true,
          origin: true,
          textMd5: true,
          segments: true
        }
      })

export const toReviewedReadings = (
  version: {
    readonly id: string
    readonly questionText: string
    readonly explanationJa: string | null
    readonly explanationKo: string
  },
  options: ReadonlyArray<{ readonly id: string; readonly text: string }>,
  rows: readonly TextFuriganaRow[]
): ReviewedReadings => {
  const rowFor = (target: string) =>
    rows.find(
      (row) => row.target === target && row.questionVersionId === version.id
    )
  return {
    questionTextFurigana: toPassageFurigana(
      version.questionText,
      rowFor('QUESTION_TEXT')
    ),
    explanationJaFurigana: toPassageFurigana(
      version.explanationJa,
      rowFor('EXPLANATION_JA')
    ),
    explanationKoFurigana: toPassageFurigana(
      version.explanationKo,
      rowFor('EXPLANATION_KO')
    ),
    optionFurigana: new Map(
      options.map((option) => [
        option.id,
        toPassageFurigana(
          option.text,
          rows.find((row) => row.questionOptionId === option.id)
        )
      ])
    )
  }
}

const copy = (readings: Readings | undefined): FuriganaSegment[] | null =>
  readings ? readings.map((segment) => ({ ...segment })) : null

/** Adds the readings to a mapped reviewed question; unchanged without them. */
export const withReviewedReadings = <
  Question extends {
    readonly options: ReadonlyArray<{ readonly id: string }>
  }
>(
  question: Question,
  readings: ReviewedReadings | undefined
) =>
  readings === undefined
    ? question
    : {
        ...question,
        questionTextFurigana: copy(readings.questionTextFurigana),
        options: question.options.map((option) => ({
          ...option,
          textFurigana: copy(readings.optionFurigana.get(option.id))
        })),
        explanationJaFurigana: copy(readings.explanationJaFurigana),
        explanationKoFurigana: copy(readings.explanationKoFurigana)
      }

/**
 * JLP-1006: the reviewed readings of a list preview. A preview is the text
 * itself or its first characters and "..."; the groups wholly inside the
 * shown characters are kept. A preview of other text (a listening line) or
 * without a group inside is null.
 */
export const toPreviewFurigana = (
  text: string,
  preview: string,
  row: PassageFuriganaRow | null | undefined
): FuriganaSegment[] | null =>
  clipPreviewFurigana(text, preview, toPassageFurigana(text, row))

/** toPreviewFurigana for readings already checked against the text. */
export const clipPreviewFurigana = (
  text: string,
  preview: string,
  readings: Readings | undefined
): FuriganaSegment[] | null => {
  const shown =
    preview === text
      ? [...text].length
      : preview.endsWith('...') && text.startsWith(preview.slice(0, -3))
        ? [...preview].length - 3
        : 0
  if (shown === 0 || !readings) return null
  const segments = readings.filter(
    ({ start, length }) => start + length <= shown
  )
  return segments.length === 0
    ? null
    : segments.map((segment) => ({ ...segment }))
}

type QuestionTextFuriganaReader = {
  readonly furigana: {
    findMany: (args: {
      where: {
        target: 'QUESTION_TEXT'
        questionVersionId: { in: string[] }
      }
      select: {
        questionVersionId: true
        origin: true
        textMd5: true
        segments: true
      }
    }) => Promise<
      Array<{
        questionVersionId: string | null
        origin: string
        textMd5: string
        segments: unknown
      }>
    >
  }
}

/** JLP-1006: the question text rows of a page of versions, by version id. */
export const findQuestionTextFurigana = async (
  client: QuestionTextFuriganaReader,
  versionIds: readonly string[]
): Promise<ReadonlyMap<string, PassageFuriganaRow>> => {
  if (versionIds.length === 0) return new Map()
  const rows = await client.furigana.findMany({
    where: {
      target: 'QUESTION_TEXT',
      questionVersionId: { in: [...new Set(versionIds)] }
    },
    select: {
      questionVersionId: true,
      origin: true,
      textMd5: true,
      segments: true
    }
  })
  return new Map(
    rows.flatMap((row) =>
      row.questionVersionId === null ? [] : [[row.questionVersionId, row]]
    )
  )
}
