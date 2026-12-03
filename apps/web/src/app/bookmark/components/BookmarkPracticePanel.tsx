import { useTranslation } from 'react-i18next'
import type { ReactElement } from 'react'
import { Icon } from '@nihongo/browser/common/components/Icon'
import {
  Button,
  getButtonClassName
} from '@nihongo/browser/common/components/Button'
import {
  useErrorToast,
  useInfoToast
} from '@nihongo/browser/common/components/Toast'
import { useAccountRestrictedToast } from '@common/components/AccountRestrictedNotice'
import type { BookmarkPracticeGroup } from '@app/bookmark/hooks/useBookmarkPageController'
import { BOOKMARK_PRACTICE_COUNT } from '@app/bookmark/hooks/useBookmarkPageController'

type BookmarkPracticePanelProps = {
  accountRestricted: boolean
  formatCount: (value: number) => string
  groups: BookmarkPracticeGroup[]
  hasStartError: boolean
  isStarting: boolean
  noEligibleQuestions: boolean
  onRefresh: () => void
  onStart: (group: BookmarkPracticeGroup) => void
  pendingGroup: Partial<BookmarkPracticeGroup> | undefined
}

export const BookmarkPracticePanel = ({
  accountRestricted,
  formatCount,
  groups,
  hasStartError,
  isStarting,
  noEligibleQuestions,
  onRefresh,
  onStart,
  pendingGroup
}: BookmarkPracticePanelProps): ReactElement => {
  const { t } = useTranslation('bookmark')
  const { t: commonT } = useTranslation('common')
  useErrorToast(hasStartError ? t('practice.startError') : null, 'set-create')
  // JLP-1001: toasts, not lines; offline is the shared connection toast.
  useAccountRestrictedToast(accountRestricted)
  useInfoToast(
    noEligibleQuestions ? t('practice.noneAvailable') : null,
    'set-create',
    { action: { label: t('practice.refresh'), onClick: onRefresh } }
  )
  return (
    <details className="bookmark-practice">
      <summary
        className={getButtonClassName({
          size: 'lg',
          className: 'bookmark-practice-start'
        })}
      >
        <Icon name="rotate-ccw" />
        {t('practice.title')}
      </summary>
      <div className="bookmark-practice-options">
        <p className="bookmark-practice-text">{t('practice.description')}</p>
        <div className="bookmark-practice-groups">
          {groups.map((group) => (
            <Button
              key={`${group.level}:${group.subject}`}
              variant="outline"
              disabled={isStarting}
              isLoading={
                pendingGroup?.level === group.level &&
                pendingGroup.subject === group.subject
              }
              onClick={() => onStart(group)}
            >
              {t('practice.groupAction', {
                level: group.level,
                subject: commonT(`taxonomy.subjects.${group.subject}`),
                formattedCount: formatCount(BOOKMARK_PRACTICE_COUNT)
              })}
            </Button>
          ))}
        </div>
      </div>
    </details>
  )
}
