import { z } from 'zod'
import { questionSubjectSchema } from '../common/enum.js'
import { createApiFailureSchema } from '../common/error.js'

/**
 * GET /api/v1/question-subjects (JLP-1001). The subjects a learner can study
 * now: at least one published question at any level. Listening also needs the
 * listening audio of the environment. The same for everyone, no sign-in.
 * The server sends them in the enum order, each once (its route test holds
 * that); the schema does not check it, to keep the web bundle small.
 */
export const questionSubjectsResponseSchema = z
  .object({
    subjects: z.array(questionSubjectSchema)
  })
  .strict()

const questionSubjectsErrorCodeSchema = z.enum([
  'INTERNAL_SERVER_ERROR',
  'SERVICE_UNAVAILABLE'
])

export const questionSubjectsErrorSchema = createApiFailureSchema(
  questionSubjectsErrorCodeSchema
)

export type QuestionSubjectsResponse = z.output<
  typeof questionSubjectsResponseSchema
>
export type QuestionSubjectsError = z.output<typeof questionSubjectsErrorSchema>
