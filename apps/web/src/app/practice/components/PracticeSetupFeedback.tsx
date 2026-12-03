import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router'
import type { StudyMode } from '@nihongo/browser/common/types/domain'
import {
  useErrorToast,
  useInfoToast
} from '@nihongo/browser/common/components/Toast'
import { useAccountRestrictedToast } from '@common/components/AccountRestrictedNotice'
import { resolveUiLocale } from '@nihongo/browser/i18n/types'
import { formatDateTime } from '@nihongo/browser/libs/localeFormatters'
import type { SessionCap } from '@libs/apiError'

type PracticeSetupFeedbackProps = {
  accountRestricted: boolean
  hasCreateError: boolean
  mode: StudyMode
  noEligibleQuestions: boolean
  onSelectRandom: () => void
  /** A member's new-set cap (#1006): said in the same toast. */
  sessionCap?: SessionCap | null
}

export const PracticeSetupFeedback = ({
  accountRestricted,
  hasCreateError,
  mode,
  noEligibleQuestions,
  onSelectRandom,
  sessionCap = null
}: PracticeSetupFeedbackProps): null => {
  const { t, i18n } = useTranslation('practice')
  const { t: navigationT } = useTranslation('navigation')
  useErrorToast(hasCreateError ? t('setup.createError') : null, 'set-create')
  // JLP-1001: nothing to solve and a refused account are toasts, not boxes.
  useAccountRestrictedToast(accountRestricted && !sessionCap)
  const isEmptyShown = noEligibleQuestions && !sessionCap && !accountRestricted
  const isDailyReview = mode === 'DAILY_REVIEW'
  useInfoToast(
    isEmptyShown
      ? isDailyReview
        ? t('setup.modes.DAILY_REVIEW.empty')
        : t('setup.noEligibleTitle', { mode: t(`setup.modes.${mode}.label`) })
      : null,
    'set-create',
    {
      description: isDailyReview ? undefined : t('setup.noEligibleDescription'),
      action:
        mode === 'RANDOM'
          ? undefined
          : { label: t('setup.selectRandom'), onClick: onSelectRandom }
    }
  )
  const navigate = useNavigate()
  // JLP-1001: the set cap (#1006) is news about the press, so an info toast
  // with [오답노트], like the other start outcomes.
  useInfoToast(
    sessionCap ? t(`setup.sessionCap.${sessionCap.kind}Title`) : null,
    'set-create',
    {
      description: sessionCap
        ? t(`setup.sessionCap.${sessionCap.kind}Body`, {
            time: sessionCap.resetsAt
              ? formatDateTime(
                  sessionCap.resetsAt,
                  resolveUiLocale(i18n.resolvedLanguage),
                  { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }
                )
              : ''
          })
        : undefined,
      action: sessionCap
        ? {
            label: navigationT('wrongNotes'),
            onClick: () => void navigate('/wrong-notes')
          }
        : undefined
    }
  )
  return null
}
