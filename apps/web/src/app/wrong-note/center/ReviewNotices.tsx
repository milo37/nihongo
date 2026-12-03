import { useTranslation } from 'react-i18next'
import {
  useErrorToast,
  useInfoToast
} from '@nihongo/browser/common/components/Toast'
import { useAccountRestrictedToast } from '@common/components/AccountRestrictedNotice'
import type { StartReviewNotice } from '@app/wrong-note/hooks/useStartReview'

type ReviewNoticesProps = {
  notice: StartReviewNotice | null
}

/**
 * Why [복습 시작] did not start, as a toast (JLP-1001: no lines on the
 * screen; offline is the shared connection toast).
 */
export const ReviewNotices = ({ notice }: ReviewNoticesProps): null => {
  // Left uncompiled: the compiled parent already caches this section, and
  // compiling it too adds about 200 bytes gzip (#1124 bundle).
  'use no memo'
  const { t } = useTranslation('wrongNote')
  useErrorToast(notice === 'error' ? t('startError') : null, 'set-create')
  useAccountRestrictedToast(notice === 'accountRestricted')
  useInfoToast(notice === 'empty' ? t('startEmpty') : null, 'set-create')
  return null
}
