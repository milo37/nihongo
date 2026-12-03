import { useRef } from 'react'
import { useTranslation } from 'react-i18next'
import type { ReactElement } from 'react'
import { PracticeSetupFeedback } from '@app/practice/components/PracticeSetupFeedback'
import { CancelResumableDialog } from '@app/practice/components/CancelResumableDialog'
import { PracticeSetupForm } from '@app/practice/components/PracticeSetupForm'
import { GuestDailyLimitCard } from '@app/practice/components/GuestDailyLimitCard'
import { GuestUrlLockedNotice } from '@app/practice/components/GuestSetupNotices'
import { ResumablePractice } from '@app/practice/components/ResumablePractice'
import { usePracticeSetupController } from '@app/practice/hooks/usePracticeSetupController'
import { useStartAboveToasts } from '@app/practice/hooks/useStartAboveToasts'
import { levels, modes, subjects } from '@app/practice/practiceSetupOptions'
import { useAuth } from '@nihongo/browser/provider/ProtectedRouteProvider'
import { RushEntry } from '@app/practice/rush/RushEntry'

// #1043: the rush shares this chunk (the bundle has no file to spare).
export { RushPage } from '@app/practice/rush/RushPage'
export { FoxSprite } from '@app/practice/result/maru/FoxSprite'

const subjectLabelKeys = {
  VOCABULARY: 'approved.vocabulary',
  GRAMMAR: 'subjects.grammar.label',
  READING: 'subjects.reading.label',
  LISTENING: 'subjects.listening.label'
} as const

// #1368 v7: a guest who signs in from the listening cell comes back to it.
const listeningLoginHref = `/login?redirect=${encodeURIComponent('/practice?subject=LISTENING')}`

export const PracticePage = (): ReactElement => {
  const { t } = useTranslation('practice')
  const { t: homeT } = useTranslation('home')
  const resumableHeadingRef = useRef<HTMLHeadingElement>(null)
  const setupHeadingRef = useRef<HTMLHeadingElement>(null)
  const pageRef = useRef<HTMLElement>(null)
  const setup = usePracticeSetupController(resumableHeadingRef)
  useStartAboveToasts(
    pageRef,
    setup.accountRestricted ||
      setup.hasCreateError ||
      setup.noEligibleQuestions ||
      Boolean(setup.sessionCap)
  )
  const { role, user } = useAuth()
  const { count, level, mode, resumableSessions, subject } = setup
  const subjectLabel = homeT(subjectLabelKeys[subject])
  const startLabel = level
    ? homeT('quickDrill.start', {
        level,
        subject: subjectLabel,
        formattedCount: count
      })
    : homeT('approved.loading')

  return (
    <section ref={pageRef} className="practice-setup-page">
      <div className="practice-setup-heading">
        <h1
          ref={setupHeadingRef}
          className="practice-title-quiet"
          tabIndex={-1}
        >
          {t('setup.title')}
        </h1>
      </div>
      {setup.isGuestDailyLimitReached ? (
        <GuestDailyLimitCard redirect="/practice" />
      ) : null}
      {setup.isUrlLockedForGuest ? (
        <GuestUrlLockedNotice loginHref={setup.loginHref} />
      ) : null}
      <ResumablePractice
        query={resumableSessions}
        canLoad={setup.canLoadResumableSessions}
        sourceUnavailable={setup.isResumableSourceUnavailable}
        interactionLocked={setup.isResumableInteractionLocked}
        headingRef={resumableHeadingRef}
        onCancel={setup.setCancelSessionId}
      />
      <PracticeSetupForm
        level={level}
        subject={subject}
        count={count}
        mode={mode}
        levels={levels}
        subjects={subjects}
        modes={modes}
        isReady={setup.isReady}
        isGuest={setup.isGuest}
        isListeningUpcoming={setup.isListeningUpcoming}
        listeningLoginHref={listeningLoginHref}
        isCreating={setup.isCreatingSession}
        isGuestDailyLimitReached={setup.isGuestDailyLimitReached}
        guestAllowance={setup.guestAllowance}
        hasResumableSession={Boolean(resumableSessions.data?.items.length)}
        subjectLabel={subjectLabel}
        startLabel={startLabel}
        onSubjectChange={(option) =>
          setup.changeSetting('subject', option, setup.defaultSubject)
        }
        onLevelChange={(option) =>
          setup.changeSetting('level', option, setup.defaultLevel)
        }
        onModeChange={(option) => setup.changeSetting('mode', option, 'RANDOM')}
        onCountChange={setup.changeCount}
        onStart={setup.handleStart}
        feedback={
          <PracticeSetupFeedback
            accountRestricted={setup.accountRestricted}
            hasCreateError={setup.hasCreateError}
            mode={mode}
            noEligibleQuestions={setup.noEligibleQuestions}
            onSelectRandom={() =>
              setup.changeSetting('mode', 'RANDOM', 'RANDOM')
            }
            sessionCap={setup.sessionCap}
          />
        }
      />

      {role !== 'GUEST' && user && level ? (
        <RushEntry level={level} userId={user.id} />
      ) : null}

      <CancelResumableDialog
        open={setup.cancelSessionId !== null}
        fallbackFocusRef={
          resumableSessions.data?.total === 0
            ? setupHeadingRef
            : resumableHeadingRef
        }
        hasError={setup.hasCancelError}
        isCancelling={setup.isCancelling}
        onConfirm={setup.confirmCancel}
        onKeep={() => setup.setCancelSessionId(null)}
      />
    </section>
  )
}
