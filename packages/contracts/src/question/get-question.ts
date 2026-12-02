import {
  allowsNoQuestionText,
  listeningAudioRefSchema,
  questionOptionCount
} from './listening.js'
import { z } from 'zod'
import {
  jlptLevelSchema,
  questionDifficultySchema,
  questionSubjectSchema,
  questionTypeSchema
} from '../common/enum.js'
import { opaqueIdSchema } from '../common/id.js'
import { passageAudioRefSchema } from './passage-audio.js'

const nonBlankTextSchema = z.string().trim().min(1)
const INTERNAL_WHITESPACE_PATTERN = /\s+/gu

export const normalizeQuestionTagText = (value: string): string =>
  value
    .normalize('NFKC')
    .trim()
    .replace(INTERNAL_WHITESPACE_PATTERN, ' ')
    .toLowerCase()

const compareUnicodeScalarValues = (left: string, right: string): number => {
  const leftCharacters = [...left]
  const rightCharacters = [...right]
  const sharedLength = Math.min(leftCharacters.length, rightCharacters.length)
  for (let index = 0; index < sharedLength; index += 1) {
    const leftCodePoint = leftCharacters[index]?.codePointAt(0) ?? 0
    const rightCodePoint = rightCharacters[index]?.codePointAt(0) ?? 0
    if (leftCodePoint !== rightCodePoint) {
      return leftCodePoint < rightCodePoint ? -1 : 1
    }
  }
  return leftCharacters.length - rightCharacters.length
}

export const comparePublicQuestionTags = (
  left: { readonly id: string; readonly label: string },
  right: { readonly id: string; readonly label: string }
): number => {
  if (left.label !== right.label) {
    return compareUnicodeScalarValues(left.label, right.label)
  }

  if (left.id === right.id) {
    return 0
  }

  return compareUnicodeScalarValues(left.id, right.id)
}

// #1413: the result extends it with the option's readings.
export const publicQuestionOptionSchema = z
  .object({
    id: opaqueIdSchema,
    label: z.enum(['1', '2', '3', '4']),
    text: nonBlankTextSchema
  })
  .strict()

export const publicQuestionTagSchema = z
  .object({
    id: opaqueIdSchema,
    label: nonBlankTextSchema,
    // #976: the Japanese name; null or absent means show `label`.
    labelJa: nonBlankTextSchema.nullable().optional()
  })
  .strict()

/**
 * #1182: one ruby group over the passage. start and length count code points
 * (Array.from) of the passage exactly as sent, line breaks included. The API
 * sends groups in order, inside the passage and without a space or line
 * break (apps/api passageFurigana.ts); the web bundle skips that check.
 */
export const furiganaSegmentSchema = z
  .object({
    start: z.number().int().min(0),
    length: z.number().int().min(1),
    reading: z.string().regex(/^[ぁ-ゖー]+$/u)
  })
  .strict()

export type FuriganaSegment = z.infer<typeof furiganaSegmentSchema>

export const publicPracticeQuestionSchema = z
  .object({
    id: opaqueIdSchema,
    questionVersionId: opaqueIdSchema,
    level: jlptLevelSchema,
    subject: questionSubjectSchema,
    questionType: questionTypeSchema,
    passage: nonBlankTextSchema.nullable(),
    // #986: questions on the same passage carry the same id.
    passageId: opaqueIdSchema.nullable().optional(),
    // #1182: reviewed passage furigana only; null when there is none.
    passageFurigana: z.array(furiganaSegmentSchema).nullable().optional(),
    // #1183: read-aloud audio made for this passage and these readings; null
    // when there is none, so the listen button stays hidden.
    passageAudio: passageAudioRefSchema.nullable().optional(),
    // #1368: a listening question's dialogue audio, served to members at
    // LISTENING_AUDIO_PATH_PREFIX + key + '.mp3'; null when not made yet.
    // The script itself comes only with the result, after the answer.
    listeningAudio: listeningAudioRefSchema.nullable().optional(),
    // #1368: a quick response question has no question text ('').
    questionText: z.string().trim(),
    // #1368: three options for a quick response question, four otherwise.
    // In a study session, an option the audio reads aloud (quick response,
    // summary) has its label as text until the result.
    options: z.array(publicQuestionOptionSchema).min(3).max(4),
    difficulty: questionDifficultySchema,
    tags: z.array(publicQuestionTagSchema).min(1)
  })
  .strict()
  .superRefine((question, context) => {
    if (
      question.questionText.length === 0 &&
      !allowsNoQuestionText(question.questionType)
    ) {
      context.addIssue({
        code: 'custom',
        path: ['questionText'],
        message: 'questionText가 필요합니다.'
      })
    }
    if (
      question.options.length !== questionOptionCount(question.questionType)
    ) {
      context.addIssue({
        code: 'custom',
        path: ['options'],
        message: '보기 수는 즉시응답 3개, 그 밖 4개여야 합니다.'
      })
    }
    if (
      question.subject === 'READING' &&
      (question.passage === null || question.passage.trim().length === 0)
    ) {
      context.addIssue({
        code: 'custom',
        path: ['passage'],
        message: '독해 문제에는 지문이 필요합니다.'
      })
    }

    const optionIds = new Set<string>()

    question.options.forEach((option, index) => {
      if (option.label !== String(index + 1)) {
        context.addIssue({
          code: 'custom',
          path: ['options', index, 'label'],
          message: '보기 label은 1부터 4까지 순서대로 제공해야 합니다.'
        })
      }

      if (optionIds.has(option.id)) {
        context.addIssue({
          code: 'custom',
          path: ['options', index, 'id'],
          message: '보기 ID는 서로 달라야 합니다.'
        })
      }

      optionIds.add(option.id)
    })

    const tagIds = new Set<string>()
    const normalizedTagLabels = new Set<string>()

    question.tags.forEach((tag, index) => {
      const normalizedLabel = normalizeQuestionTagText(tag.label)
      const previousTag = question.tags[index - 1]

      if (previousTag && comparePublicQuestionTags(previousTag, tag) > 0) {
        context.addIssue({
          code: 'custom',
          path: ['tags', index],
          message: '태그는 label과 ID 순서로 정렬되어야 합니다.'
        })
      }

      if (tagIds.has(tag.id) || normalizedTagLabels.has(normalizedLabel)) {
        context.addIssue({
          code: 'custom',
          path: ['tags', index],
          message: '태그 ID와 label은 문제 안에서 서로 달라야 합니다.'
        })
      }

      tagIds.add(tag.id)
      normalizedTagLabels.add(normalizedLabel)
    })
  })

export type PublicPracticeQuestion = z.output<
  typeof publicPracticeQuestionSchema
>
