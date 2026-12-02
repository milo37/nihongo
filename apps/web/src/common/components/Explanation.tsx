import { useTranslation } from 'react-i18next'
import type { ReactElement } from 'react'
import { JaText } from '@common/components/JaText'
import type { JaRuby } from '@common/components/JaText'

type ExplanationProps = {
  readonly explanationJa: string | null
  readonly explanationKo: string
  /** furi3: readings over the shown text, when the switch is on. */
  readonly rubyJa?: readonly JaRuby[] | undefined
  readonly rubyKo?: readonly JaRuby[] | undefined
}

/** Whether a screen in this language shows the Japanese explanation. */
export const showsJapaneseExplanation = (
  language: string | undefined,
  explanationJa: string | null | undefined
): explanationJa is string =>
  language === 'ja' && Boolean(explanationJa?.trim())

// Operator, 2026-11-22: one explanation in the screen's language, no tabs.
// A Japanese screen without a Japanese explanation shows the Korean one and
// says why. The text keeps its line breaks.
export const Explanation = ({
  explanationJa,
  explanationKo,
  rubyJa,
  rubyKo
}: ExplanationProps): ReactElement => {
  const { t, i18n } = useTranslation('common')
  const isJapaneseScreen = i18n.resolvedLanguage === 'ja'
  const showJa = showsJapaneseExplanation(i18n.resolvedLanguage, explanationJa)
  const text = (showJa ? explanationJa : null) ?? explanationKo
  const ruby = showJa ? rubyJa : rubyKo
  return (
    <div className="explanation">
      <p className="explanation-text" lang={showJa ? 'ja' : 'ko'}>
        {ruby ? <JaText ruby={ruby} text={text} /> : text}
      </p>
      {isJapaneseScreen && !showJa ? (
        <p className="explanation-note">
          {t('explanation.japaneseUnavailable')}
        </p>
      ) : null}
    </div>
  )
}
