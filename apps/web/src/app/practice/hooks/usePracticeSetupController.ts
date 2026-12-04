import { useEffect, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import type { RefObject } from 'react'
import { isShownSubject } from '@nihongo/browser/common/types/domain'
import type { QuestionSubject } from '@nihongo/browser/common/types/domain'
import { useLocation, useNavigate, useSearchParams } from 'react-router'
import { useCreateStudySession } from '@app/practice/hooks/useCreateStudySession'
import { useCancelStudySession } from '@app/practice/hooks/useCancelStudySession'
import { useListResumableStudySessions } from '@app/practice/hooks/useListResumableStudySessions'
import { getStudyDraftPrincipalScope } from '@app/practice/draft/studyDraftPrincipalScope'
import {
  FALLBACK_LEVEL,
  FALLBACK_SUBJECT,
  getDefaultMemberCount,
  getInitialLevel,
  getInitialSubject,
  getRequestedMode,
  isListeningReleased,
  levels
} from '@app/practice/practiceSetupOptions'
import {
  readLastPracticeChoice,
  rememberPracticeChoice,
  saveLastPracticeChoice
} from '@app/practice/lastPracticeChoice'
import {
  asGuestAllowance,
  guestAllowanceQueries
} from '@app/practice/queries/guestAllowanceQueries'
import { questionSubjectsQueries } from '@app/practice/queries/questionSubjectsQueries'
import { GUEST_SESSION_QUESTION_LIMIT } from '@nihongo/contracts/study/guest-limits'
import { assertCurrentCreateStudySessionAction } from '@app/practice/queries/studySessionQueries'
import { useAuth } from '@nihongo/browser/provider/ProtectedRouteProvider'
import { isAuthTransitionSupersededError } from '@nihongo/browser/libs/authTransitionFence'
import { useAppStore } from '@nihongo/browser/store/index'
import {
  getGuestLimitResetsAt,
  getSessionCap,
  isAccountRestrictedApiError,
  isGuestLimitReachedApiError,
  isNoEligibleQuestionsApiError
} from '@libs/apiError'

type SetupSearchKey = 'level' | 'mode' | 'subject'

// Only the most recent saved session is offered (subtract table 6).
const RESUMABLE_PAGE_SIZE = 1
// setTimeout's limit; a reset is at most a day away.
const MAX_TIMER_MS = 2 ** 31 - 1

export const usePracticeSetupController = (
  resumableHeadingRef: RefObject<HTMLHeadingElement | null>
) => {
  const location = useLocation()
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()
  const { isReady, role, user } = useAuth()
  const beginPractice = useAppStore((state) => state.beginPractice)
  const [cancelSessionId, setCancelSessionId] = useState<string | null>(null)
  // Read once: starting a practice saves the next default for later visits.
  const [lastChoice] = useState(readLastPracticeChoice)
  // A member picks the set size each visit; not remembered (B4 §9). The pick
  // belongs to its subject: switching subject shows that subject's default
  // (#1244: reading 5, the others 10).
  const [memberCountPick, setMemberCountPick] = useState<{
    subject: QuestionSubject
    count: number
  } | null>(null)
  // The target level wins, then the last level on this device (table 2).
  const defaultLevel = user?.targetLevel ?? lastChoice?.level ?? FALLBACK_LEVEL
  const defaultSubject = lastChoice?.subject ?? FALLBACK_SUBJECT
  const urlLevel = searchParams.get('level')
  // Without a URL level the default waits for the signed-in user, so it is
  // set once (no N5 first, then the target level).
  const level =
    isReady || levels.some((value) => value === urlLevel)
      ? getInitialLevel(urlLevel, defaultLevel)
      : null
  const isGuest = isReady && role === 'GUEST'
  // JLP-1001: listening opens only once the server says it has questions
  // (and audio); until then its cell says 「공개 예정」. Loading or failed
  // counts as not yet, so a tap never starts a set that cannot run. Before the
  // launch it stays upcoming whatever the server says.
  const questionSubjects = useQuery(questionSubjectsQueries.list())
  const isListeningUpcoming =
    !isListeningReleased ||
    !questionSubjects.data?.subjects.includes('LISTENING')
  // #1368 v7: listening is for members; a guest's link to it opens the default.
  // So does anyone's while listening is upcoming.
  const urlSubject = getInitialSubject(
    searchParams.get('subject'),
    defaultSubject
  )
  const subject =
    (isGuest || isListeningUpcoming) && urlSubject === 'LISTENING'
      ? defaultSubject
      : urlSubject
  const requestedMode = getRequestedMode(searchParams.get('mode'))
  // Guests only try short random sessions; a shared link asking for review
  // keeps its level and subject and says why the mode changed (L12).
  // A pick only counts for its own subject; another subject shows its default.
  const memberCount =
    memberCountPick?.subject === subject
      ? memberCountPick.count
      : getDefaultMemberCount(subject)
  const count = isGuest ? GUEST_SESSION_QUESTION_LIMIT : memberCount
  const mode = isGuest ? 'RANDOM' : requestedMode
  const isUrlLockedForGuest = isGuest && requestedMode !== 'RANDOM'
  const queryClient = useQueryClient()
  const guestAllowance = useQuery({
    ...guestAllowanceQueries.get(),
    enabled: isGuest
  })
  const updateSearchParam = (
    key: SetupSearchKey,
    value: number | string,
    defaultValue: number | string
  ): void => {
    const next = new URLSearchParams(searchParams)
    if (value === defaultValue) next.delete(key)
    else next.set(key, String(value))
    setSearchParams(next)
  }
  const createSession = useCreateStudySession()
  const principalScope = getStudyDraftPrincipalScope(user)
  // Guests have no saved work to resume (G1).
  const canLoadResumableSessions = isReady && user !== null
  const resumableSessions = useListResumableStudySessions(
    1,
    RESUMABLE_PAGE_SIZE,
    canLoadResumableSessions
  )
  const cancelSession = useCancelStudySession(principalScope)
  const isCreatingSession = createSession.isPending || createSession.isPaused
  const noEligibleQuestions =
    createSession.isError && isNoEligibleQuestionsApiError(createSession.error)
  const accountRestricted =
    createSession.isError && isAccountRestrictedApiError(createSession.error)
  const guestAllowanceData = asGuestAllowance(guestAllowance.data)
  const guestLimitRejected =
    createSession.isError && isGuestLimitReachedApiError(createSession.error)
  const isGuestDailyLimitReached =
    isGuest && (guestLimitRejected || guestAllowanceData?.remaining === 0)
  // The refusal carries the reset time, so the card clears at midnight even
  // when the allowance could not be read.
  const guestResetsAt = guestLimitRejected
    ? getGuestLimitResetsAt(createSession.error)
    : guestAllowanceData?.resetsAt
  const sessionCap = createSession.isError
    ? getSessionCap(createSession.error)
    : null
  const resetCreateSession = createSession.reset
  // #1001: a refusal with its own notice (no questions, restricted account)
  // is not a connection problem, so no "check your internet" toast.
  const hasCreateError =
    createSession.isError &&
    !noEligibleQuestions &&
    !accountRestricted &&
    !guestLimitRejected &&
    !sessionCap &&
    !isAuthTransitionSupersededError(createSession.error)
  const isResumableSourceUnavailable =
    resumableSessions.isError || resumableSessions.fetchStatus === 'paused'
  const isResumableInteractionLocked =
    isResumableSourceUnavailable || resumableSessions.isFetching

  useEffect(() => {
    if (!isGuestDailyLimitReached || !guestResetsAt) return
    const waitMs = Date.parse(guestResetsAt) - Date.now()
    if (!(waitMs > 0) || waitMs > MAX_TIMER_MS) return
    const timerId = window.setTimeout(() => {
      resetCreateSession()
      void queryClient.invalidateQueries({
        queryKey: guestAllowanceQueries.get().queryKey
      })
    }, waitMs)
    return () => window.clearTimeout(timerId)
  }, [guestResetsAt, isGuestDailyLimitReached, queryClient, resetCreateSession])

  useEffect(() => {
    if (resumableSessions.isError && !resumableSessions.data) {
      resumableHeadingRef.current?.focus()
    }
  }, [resumableHeadingRef, resumableSessions.data, resumableSessions.isError])

  const loginHref = `/login?redirect=${encodeURIComponent(`${location.pathname}${location.search}`)}`

  const handleStart = (): void => {
    if (!isReady || !level || isCreatingSession || isGuestDailyLimitReached) {
      return
    }

    createSession.mutate(
      { level, subject, count, mode },
      {
        onSuccess: ({ session }, input) => {
          assertCurrentCreateStudySessionAction(input)
          if (isShownSubject(input.subject)) {
            saveLastPracticeChoice({
              level: input.level,
              subject: input.subject
            })
          }
          beginPractice(session.id, session.startedAt)
          void navigate(`/practice/session/${session.id}`)
        }
      }
    )
  }

  // Changing any setup choice clears the previous start error before the URL updates.
  const changeSetting = (
    key: SetupSearchKey,
    value: number | string,
    defaultValue: number | string
  ): void => {
    createSession.reset()
    // Switching subject drops the count pick, so coming back shows the
    // default again (#1244).
    if (key === 'subject') setMemberCountPick(null)
    updateSearchParam(key, value, defaultValue)
    // #1075: the next visit opens on this pick, even before a start.
    if (key === 'level' || key === 'subject') {
      rememberPracticeChoice({
        level: level ?? defaultLevel,
        subject,
        [key]: String(value)
      })
    }
  }

  const confirmCancel = (): void => {
    if (!cancelSessionId) {
      return
    }
    cancelSession.mutate(
      { sessionId: cancelSessionId },
      { onSuccess: () => setCancelSessionId(null) }
    )
  }

  return {
    accountRestricted,
    cancelSessionId,
    canLoadResumableSessions,
    changeSetting,
    defaultLevel,
    defaultSubject,
    confirmCancel,
    count,
    changeCount: (value: number) =>
      setMemberCountPick({ subject, count: value }),
    handleStart,
    hasCancelError:
      cancelSession.isError &&
      !isAuthTransitionSupersededError(cancelSession.error),
    hasCreateError,
    isCancelling: cancelSession.isPending,
    isCreatingSession,
    guestAllowance: guestAllowanceData,
    isGuest,
    isGuestDailyLimitReached,
    isUrlLockedForGuest,
    isReady,
    isResumableInteractionLocked,
    isResumableSourceUnavailable,
    level,
    loginHref,
    mode,
    noEligibleQuestions,
    resumableSessions,
    sessionCap,
    setCancelSessionId,
    subject,
    isListeningUpcoming
  }
}
