import { z } from 'zod'
import { createContentTextSchema } from '../common/content-validation.js'
import type { QuestionType } from '../common/enum.js'

/**
 * #1368: a listening question's dialogue, in the order the audio speaks it.
 * M and F are the two speakers, N the narrator. The spoken options of a
 * number-button question are not lines: the audio command reads them from
 * the options, so screen and sound always match.
 */
export const LISTENING_SPEAKERS = ['M', 'F', 'N'] as const

export const listeningScriptLineSchema = z
  .object({
    speaker: z.enum(LISTENING_SPEAKERS),
    text: createContentTextSchema({ maxScalars: 2000 })
  })
  .strict()

export const listeningScriptSchema = z
  .array(listeningScriptLineSchema)
  .min(1)
  .max(80)

export type ListeningScript = z.output<typeof listeningScriptSchema>

/** A quick response question has three options; every other type four. */
export const questionOptionCount = (questionType: QuestionType): 3 | 4 =>
  questionType === 'QUICK_RESPONSE' ? 3 : 4

/** Only a quick response question may come without question text. */
export const allowsNoQuestionText = (questionType: QuestionType): boolean =>
  questionType === 'QUICK_RESPONSE'

/**
 * #1368: the dialogue audio of a listening question. The file is served only
 * to a signed-in member at LISTENING_AUDIO_PATH_PREFIX + key + '.mp3' on this
 * origin; a guest or an ended session gets 401.
 */
export const LISTENING_AUDIO_PATH_PREFIX = '/api/v1/listening-audio/'

export const listeningAudioKeySchema = z.string().regex(/^[0-9a-f]{64}$/u)

export const listeningAudioRefSchema = z
  .object({
    key: listeningAudioKeySchema,
    durationMs: z.number().int().min(1)
  })
  .strict()

export type ListeningAudioRef = z.output<typeof listeningAudioRefSchema>

/** Question types whose options the audio reads aloud (number buttons). */
export const readsOptionsAloud = (questionType: QuestionType): boolean =>
  questionType === 'QUICK_RESPONSE' || questionType === 'SUMMARY_COMPREHENSION'
