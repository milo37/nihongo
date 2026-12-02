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

/**
 * GET LISTENING_AUDIO_PATH_PREFIX + ':file'. The file is any string here; the
 * route answers 404 unless it is a listed key + '.mp3'. Only one byte range
 * is passed to the store; anything else plays from the start.
 */
export const listeningAudioParamsSchema = z
  .object({ file: z.string() })
  .strict()

export const listeningAudioRequestHeadersSchema = z
  .object({ range: z.string().optional() })
  .strict()

/** A web byte stream; contracts carry no DOM types, so it is structural. */
export type ListeningAudioByteStream = {
  readonly getReader: (...args: never[]) => unknown
}

/** The mp3 bytes (200 or 206), or no body (416). */
export const listeningAudioBodyResponseSchema = z.union([
  z.custom<ListeningAudioByteStream>(
    (value) =>
      typeof value === 'object' &&
      value !== null &&
      typeof (value as { getReader?: unknown }).getReader === 'function',
    { message: 'audio body must be a byte stream' }
  ),
  z.null()
])
