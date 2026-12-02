import { useNavigate } from 'react-router'
import type { StudySessionView } from '@app/practice/adapters/studySessionView'
import { useCreateStudySession } from '@app/practice/hooks/useCreateStudySession'
import {
  fitMemberCount,
  getDefaultMemberCount
} from '@app/practice/practiceSetupOptions'
import { assertCurrentCreateStudySessionAction } from '@app/practice/queries/studySessionQueries'
import { GUEST_SESSION_QUESTION_LIMIT } from '@nihongo/contracts/study/guest-limits'
import { useAppStore } from '@nihongo/browser/store/index'
import { isAuthTransitionSupersededError } from '@nihongo/browser/libs/authTransitionFence'
import {
  getSessionCap,
  isAccountRestrictedApiError,
  isGuestLimitReachedApiError,
  isNoEligibleQuestionsApiError
} from '@libs/apiError'

/**
 * [다음 10문제] (subtract table 10): one press starts a new random set at
 * the same level and subject. If the server refuses, the reason shows
 * right under the button (no questions left, account restricted, failure);
 * a guest's daily limit opens the setup screen, whose card says when the
 * tries come back. A member's set cap (#1006) is said in the same place.
 */
export const useStartNextSet = (
  session: StudySessionView['session'],
  isGuest: boolean,
  /** The set just played: a member gets the same size again when offered. */
  requestedCount?: number
) => {
  const navigate = useNavigate()
  const beginPractice = useAppStore((state) => state.beginPractice)
  const createSession = useCreateStudySession()
  // A retry set (any size) is followed by a normal one of the subject's
  // default size; an old reading set of 20 is followed by 10 (#1244).
  const count = isGuest
    ? GUEST_SESSION_QUESTION_LIMIT
    : fitMemberCount(
        session.subject,
        requestedCount ?? getDefaultMemberCount(session.subject)
      )
  const start = (): void => {
    if (createSession.isPending) return
    createSession.mutate(
      {
        level: session.level,
        subject: session.subject,
        count,
        mode: 'RANDOM'
      },
      {
        onSuccess: ({ session: next }, input) => {
          assertCurrentCreateStudySessionAction(input)
          beginPractice(next.id, next.startedAt)
          void navigate(`/practice/session/${next.id}`)
        },
        onError: (error) => {
          if (isGuestLimitReachedApiError(error)) {
            void navigate(
              `/practice?level=${session.level}&subject=${session.subject}`
            )
          }
        }
      }
    )
  }
  const error = createSession.isError ? createSession.error : null
  const sessionCap = error === null ? null : getSessionCap(error)
  const accountRestricted = error !== null && isAccountRestrictedApiError(error)
  const noEligibleQuestions =
    error !== null && isNoEligibleQuestionsApiError(error)
  return {
    accountRestricted,
    noEligibleQuestions,
    // #1001: refusals with their own notice get no connection toast.
    hasCreateError:
      error !== null &&
      !noEligibleQuestions &&
      !accountRestricted &&
      !isGuestLimitReachedApiError(error) &&
      !sessionCap &&
      !isAuthTransitionSupersededError(error),
    count,
    isStarting: createSession.isPending || createSession.isPaused,
    sessionCap,
    start
  }
}
