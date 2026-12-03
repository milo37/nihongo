import { useTranslation } from 'react-i18next'
import { useEffect, useRef } from 'react'
import type { ReactElement } from 'react'
import { useErrorToast } from '@nihongo/browser/common/components/Toast'

type AccountRestrictedNoticeProps = {
  className?: string
  /** Move focus here when the notice replaces a failed action. */
  focusOnMount?: boolean
}

export const AccountRestrictedNotice = ({
  className = '',
  focusOnMount = false
}: AccountRestrictedNoticeProps): ReactElement => {
  const { t } = useTranslation('common')
  const ref = useRef<HTMLParagraphElement>(null)
  useEffect(() => {
    if (focusOnMount) ref.current?.focus()
  }, [focusOnMount])
  return (
    <p
      ref={ref}
      className={`account-restricted-notice ${className}`}
      role="alert"
      tabIndex={focusOnMount ? -1 : undefined}
    >
      {t('state.accountRestricted')}
    </p>
  )
}

/**
 * JLP-1001: a press refused because the account is restricted is said in a
 * warning toast, like any failed press (#1262); the line above stays only
 * inside a dialog, where a toast would sit under it.
 */
export const useAccountRestrictedToast = (restricted: boolean): void => {
  const { t } = useTranslation('common')
  useErrorToast(restricted ? t('state.accountRestricted') : null, 'set-create')
}
