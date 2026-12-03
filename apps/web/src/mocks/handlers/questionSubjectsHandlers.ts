import { http, HttpResponse } from 'msw'
import { questionSubjectsResponseSchema } from '@nihongo/contracts/question/question-subjects'
import { questionSubjectSchema } from '@nihongo/contracts/common/enum'
import { mockDatabase } from '@mocks/repository/mockDatabase'

// JLP-1001: like the server, the subjects with a published question at any
// level. The mock always has listening audio, so listening only needs one.
export const questionSubjectsHandlers = [
  http.get('*/api/v1/question-subjects', () =>
    HttpResponse.json(
      questionSubjectsResponseSchema.parse({
        subjects: questionSubjectSchema.options.filter(
          (subject) =>
            mockDatabase.listQuestions({ subject, pageSize: 1 }).total > 0
        )
      })
    )
  )
]
