import { queryOptions } from '@tanstack/react-query'
import { getQuestionSubjects } from '@api/question/getQuestionSubjects'
import { serverStateQueryKeys } from '@nihongo/browser/libs/serverStateQueryKeys'

export const questionSubjectsQueries = {
  // The same for everyone and cached by the server for 5 minutes.
  list: () =>
    queryOptions({
      queryKey: serverStateQueryKeys.questionSubjects(),
      queryFn: ({ signal }) => getQuestionSubjects(signal),
      staleTime: 300_000
    })
} as const
