import { useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import type { ReactElement } from 'react'
import { Button } from '@nihongo/browser/common/components/Button'
import { useToast } from '@nihongo/browser/common/components/Toast'
import { ErrorState } from '@nihongo/browser/common/components/ErrorState'
import { AppErrorReportButton } from '@app/question-report/components/AppErrorReportDialog'

type BookmarkListNoticesProps = {
  isStaleError: boolean
  onRetry: () => void
}

/** Renders nothing: offline is the shared connection toast (JLP-1001). */
export const BookmarkListNotices = ({
  isStaleError,
  onRetry
}: BookmarkListNoticesProps): null => {
  const { t } = useTranslation('bookmark')
  const { t: commonT } = useTranslation('common')
  // #1262: a list that could not be refreshed is a toast that stays, with
  // the retry in it.
  const { addToast, dismissToast } = useToast()
  const retryRef = useRef(onRetry)
  useEffect(() => {
    retryRef.current = onRetry
  }, [onRetry])
  useEffect(() => {
    if (!isStaleError) return
    const id = addToast({
      key: 'bookmark-stale',
      title: t('error.staleDescription'),
      variant: 'warning',
      persistent: true,
      action: {
        label: commonT('actions.retry'),
        onClick: () => retryRef.current()
      }
    })
    return () => dismissToast(id)
  }, [retryRef, isStaleError, addToast, dismissToast, t, commonT])
  return null
}

/** No list could be read: offline with nothing kept, or a failed read. */
export const BookmarkLoadError = ({
  isOffline,
  onRetry
}: {
  isOffline: boolean
  onRetry: () => void
}): ReactElement => {
  // Left uncompiled: only the compiled page renders it, once (#1124 bundle).
  'use no memo'
  const { t } = useTranslation('bookmark')
  const { t: commonT } = useTranslation('common')
  if (isOffline) {
    return (
      <ErrorState
        autoFocus
        headingLevel={1}
        title={t('error.offlineTitle')}
        description={t('error.offlineDescription')}
      />
    )
  }
  return (
    <ErrorState
      autoFocus
      headingLevel={1}
      title={t('error.title')}
      description={t('error.description')}
      action={
        <div className="bookmark-error-actions">
          <Button onClick={onRetry}>{commonT('actions.retry')}</Button>
          <AppErrorReportButton />
        </div>
      }
    />
  )
}
