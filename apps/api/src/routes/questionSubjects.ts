import { questionSubjectsResponseSchema } from '@nihongo/contracts/question/question-subjects'
import { Hono } from 'hono'
import type { ApiVariables } from '../middleware/requestContext.js'
import {
  QUESTION_SUBJECTS_MAX_AGE_SECONDS,
  type QuestionSubjectsReader
} from '../question/questionSubjects.js'

type QuestionSubjectsRouteEnvironment = { Variables: ApiVariables }

/**
 * GET /api/v1/question-subjects (JLP-1001). No sign-in, no record, the same
 * for everyone; the service keeps one answer per window, so no rate limit.
 */
export const createQuestionSubjectsRoutes = ({
  questionSubjectsReader,
  now = () => new Date()
}: {
  readonly questionSubjectsReader: QuestionSubjectsReader
  readonly now?: () => Date
}): Hono<QuestionSubjectsRouteEnvironment> => {
  const routes = new Hono<QuestionSubjectsRouteEnvironment>()
  routes.get('/', async (context) => {
    const response = await questionSubjectsReader.getQuestionSubjects(now())
    context.header(
      'Cache-Control',
      `public, max-age=${QUESTION_SUBJECTS_MAX_AGE_SECONDS}`
    )
    return context.json(questionSubjectsResponseSchema.parse(response))
  })
  return routes
}
