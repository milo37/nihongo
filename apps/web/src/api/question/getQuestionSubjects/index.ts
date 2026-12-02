import { safeGet } from '@nihongo/browser/api/http'
import { questionSubjectsResponseSchema } from '@api/question/getQuestionSubjects/schema'
import type { QuestionSubjectsResponse } from '@api/question/getQuestionSubjects/schema'

const requestQuestionSubjects = safeGet(questionSubjectsResponseSchema)

/** JLP-1001: the subjects with questions now, the same for everyone. */
export const getQuestionSubjects = (
  signal?: AbortSignal
): Promise<QuestionSubjectsResponse> =>
  requestQuestionSubjects('/v1/question-subjects', null, { signal })
