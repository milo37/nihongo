import { useTranslation } from 'react-i18next'
import type { ReactElement } from 'react'
import { setFurigana } from '@app/practice/session/useFurigana'
import type { FuriganaScope } from '@app/practice/session/useFurigana'

/**
 * The ふりがな check (#1413). The solve and graded screens and, from
 * JLP-1006, the wrong-note and bookmark lists share it; the lists use the
 * graded setting, so a change on any of them shows on all.
 */
export const FuriganaSwitch = ({
  isOn,
  scope
}: {
  isOn: boolean
  scope: FuriganaScope
}): ReactElement => {
  const { t } = useTranslation('practice')
  return (
    <button
      aria-label={t('session.question.furiganaLabel')}
      aria-pressed={isOn}
      className="study-furigana-toggle"
      type="button"
      onClick={() => setFurigana(!isOn, scope)}
    >
      <span aria-hidden="true" className="study-furigana-box" />
      {/* Only the word is Japanese; the name is read in the UI language. */}
      <span lang="ja">ふりがな</span>
    </button>
  )
}
