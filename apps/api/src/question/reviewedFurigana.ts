import type { FuriganaSegment } from '@nihongo/contracts/question/get-question'
import { listeningScriptSchema } from '@nihongo/contracts/question/listening'
import { listeningScriptText } from '../content/furiganaTextList.js'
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
  /**
   * JLP-1019: a listening dialogue's readings, one list per line with starts
   * inside that line; null without reviewed readings. Absent for a question
   * without a dialogue.
   */
  readonly listeningScriptFurigana?: ReadonlyArray<
    readonly FuriganaSegment[]
  > | null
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

/**
 * JLP-1019: the dialogue's readings split into its lines. The row is made for
 * the lines joined with a line break and no group holds a line break, so each
 * group falls inside one line.
 */
const toScriptReadings = (
  script: ReadonlyArray<{ readonly text: string }>,
  row: TextFuriganaRow | undefined
): FuriganaSegment[][] | null => {
  const readings = toPassageFurigana(listeningScriptText(script), row)
  if (readings === null) return null
  let lineStart = 0
  return script.map(({ text }) => {
    const lineEnd = lineStart + Array.from(text).length
    const line = readings
      .filter(({ start }) => start >= lineStart && start < lineEnd)
      .map((segment) => ({ ...segment, start: segment.start - lineStart }))
    lineStart = lineEnd + 1
    return line
  })
}

export const toReviewedReadings = (
  version: {
    readonly id: string
    readonly questionText: string
    readonly explanationJa: string | null
    readonly explanationKo: string
    readonly listeningScript?: unknown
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
    ),
    ...(version.listeningScript == null
      ? {}
      : {
          listeningScriptFurigana: toScriptReadings(
            listeningScriptSchema.parse(version.listeningScript),
            rowFor('LISTENING_SCRIPT')
          )
        })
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
        explanationKoFurigana: copy(readings.explanationKoFurigana),
        ...(readings.listeningScriptFurigana === undefined
          ? {}
          : {
              listeningScriptFurigana:
                readings.listeningScriptFurigana?.map((line) => copy(line)!) ??
                null
            })
      }
