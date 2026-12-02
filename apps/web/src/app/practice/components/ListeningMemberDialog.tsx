import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import type { ReactElement, RefObject } from 'react'
import {
  Button,
  getButtonClassName
} from '@nihongo/browser/common/components/Button'
import { Dialog } from '@nihongo/browser/common/components/Dialog'

/**
 * #1368 v7: a guest who taps the locked listening cell. Listening is for
 * members; the other subjects stay open without signing in.
 */
export const ListeningMemberDialog = ({
  open,
  loginHref,
  returnFocusRef,
  onClose,
  onSelectReading
}: {
  open: boolean
  loginHref: string
  returnFocusRef: RefObject<HTMLElement | null>
  onClose: () => void
  onSelectReading: () => void
}): ReactElement => {
  const { t } = useTranslation('practice')
  return (
    <Dialog
      open={open}
      size="sm"
      returnFocusRef={returnFocusRef}
      title={t('setup.listeningGate.title')}
      description={t('setup.listeningGate.description')}
      // The footer stacks bottom up on phones: sign up ends on top.
      footer={
        <>
          <Button variant="ghost" fullWidth onClick={onSelectReading}>
            {t('setup.listeningGate.toReading')}
          </Button>
          <Link
            className={getButtonClassName({
              variant: 'outline',
              fullWidth: true
            })}
            to={loginHref}
          >
            {t('setup.listeningGate.login')}
          </Link>
          <Link
            className={getButtonClassName({ fullWidth: true })}
            to={loginHref}
          >
            {t('setup.listeningGate.signUp')}
          </Link>
        </>
      }
      onOpenChange={(nextOpen) => {
        if (!nextOpen) onClose()
      }}
    />
  )
}
