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
