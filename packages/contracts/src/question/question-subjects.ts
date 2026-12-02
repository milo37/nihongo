import { z } from 'zod'
import { questionSubjectSchema } from '../common/enum.js'
import { createApiFailureSchema } from '../common/error.js'

/**
 * GET /api/v1/question-subjects (JLP-1001). The subjects a learner can study
 * now: at least one published question at any level. Listening also needs the
 * listening audio of the environment. The same for everyone, no sign-in.
 * Subjects come in the enum order, each at most once.
 */
export const questionSubjectsResponseSchema = z
  .object({
    subjects: z
      .array(questionSubjectSchema)
      .refine(
        (subjects) =>
          subjects.every(
            (subject, index) =>
              index === 0 ||
              questionSubjectSchema.options.indexOf(subjects[index - 1]!) <
                questionSubjectSchema.options.indexOf(subject)
          ),
        { message: '과목은 정해진 순서로 한 번씩만 옵니다.' }
      )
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
