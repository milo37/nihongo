import { useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import type { ReactElement } from 'react'
import type { ResultRetryStatusCode } from '@app/practice/hooks/usePracticeResultController'
import {
  useErrorToast,
  useInfoToast,
  useToast
} from '@nihongo/browser/common/components/Toast'
import { useAccountRestrictedToast } from '@common/components/AccountRestrictedNotice'
import { WarningNotice } from '@app/practice/result/WarningNotice'

type ResultSourceNoticeProps = {
  isError: boolean
  onRetry: () => void
}

// #1262: offline is the one connection toast; results that could not be
// refreshed are a toast that stays, with the retry in it.
export const ResultSourceNotice = ({
  isError,
  onRetry
}: ResultSourceNoticeProps): null => {
  const { t } = useTranslation('result')
  const { t: commonT } = useTranslation('common')
  const { addToast, dismissToast } = useToast()
  const retryRef = useRef(onRetry)
  useEffect(() => {
    retryRef.current = onRetry
  }, [onRetry])
  useEffect(() => {
    if (!isError) return
    const id = addToast({
      key: 'result-stale',
      title: t('error.staleDescription'),
      variant: 'warning',
      persistent: true,
      action: {
        label: commonT('actions.retry'),
        onClick: () => retryRef.current()
      }
    })
    return () => dismissToast(id)
  }, [retryRef, isError, addToast, dismissToast, t, commonT])
  return null
}

type ResultRetryNoticeProps = {
  canRequestCanonicalRetry: boolean
  hasNoEligibleRetry: boolean
  hasRetryRequestError: boolean
  isRetryAccountRestricted: boolean
  incorrectCount: number
  retryMessage: ResultRetryStatusCode | null
}

export const ResultRetryNotice = ({
  canRequestCanonicalRetry,
  hasNoEligibleRetry,
  hasRetryRequestError,
  isRetryAccountRestricted,
  incorrectCount,
  retryMessage
}: ResultRetryNoticeProps): ReactElement | null => {
  const { t } = useTranslation('result')
  useErrorToast(
    hasRetryRequestError ? t('retry.errorTitle') : null,
    'set-create'
  )
  // JLP-1001: what a retry press found is a toast, not a box; offline is
  // the shared connection toast.
  useAccountRestrictedToast(isRetryAccountRestricted)
  useInfoToast(
    hasNoEligibleRetry
      ? t('retry.noEligibleTitle')
      : retryMessage
        ? t(`retry.${retryMessage}`)
        : null,
    'set-create',
    {
      description: hasNoEligibleRetry
        ? t('retry.noEligibleDescription')
        : undefined
    }
  )
  // All correct: no notice; [다음 10문제] alone is the way on (subtract table 10).
  return incorrectCount > 0 && !canRequestCanonicalRetry ? (
    <WarningNotice spaced>{t('retry.unsupported')}</WarningNotice>
  ) : null
}
