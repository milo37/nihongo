import { useTranslation } from 'react-i18next'
import type { ReactElement } from 'react'
import { OperationsNavigation } from '@app/operations/components/OperationsNavigation'
import { OperationsTableOfContents } from '@app/operations/components/OperationsTableOfContents'
import { operationsPages } from '@app/operations/operationsContent'
import type { OperationsInformationPageKind } from '@app/operations/operationsContent'
import { useGetLegalSettings } from '@app/operations/hooks/useGetLegalSettings'
import { legalEffectiveDate } from '@app/operations/legalSettings'
import type { LegalSettings } from '@app/operations/legalSettings'
// #1268: the subjects page shares this file (and its loading) with the
// information pages it looks like.
export { SubjectsPage } from '@app/operations/SubjectsPage'

type OperationsInformationPageProps = {
  page: OperationsInformationPageKind
  /** Overrides the deploy values; for tests. */
  settings?: LegalSettings
}

// Circled numbers start the clauses of one article; each gets its own line.
// A number followed by a particle ('제3조 ⑦과 같음', '⑤と同様に') points
// at another clause mid-sentence, so it stays in its paragraph.
const splitClauses = (body: string): string[] =>
  body
    .split(/(?=[①-⑳](?![과와의에을를とのにを]))/u)
    .map((clause) => clause.trim())

export const OperationsInformationPage = ({
  page,
  settings: settingsOverride
}: OperationsInformationPageProps): ReactElement => {
  const { t } = useTranslation('operations')
  const { data: runtimeSettings } = useGetLegalSettings(!settingsOverride)
  const settings: LegalSettings = settingsOverride ?? {
    effectiveDate: legalEffectiveDate,
    contactEmail: runtimeSettings?.contactEmail ?? '',
    privacyOfficer: runtimeSettings?.privacyOfficer ?? ''
  }
  const { sections } = operationsPages[page]
  const contactUnset = t('sections.contact.contactUnset')
  const values = {
    effectiveDate: settings.effectiveDate || t('settingFallback.effectiveDate'),
    privacyOfficer:
      settings.privacyOfficer || t('settingFallback.privacyOfficer'),
    contactEmail: settings.contactEmail || contactUnset
  }

  return (
    <div className="operations-information">
      <OperationsNavigation page={page} translate={t} />
      <header className="operations-heading">
        <h1>{t(`pages.${page}.title`)}</h1>
        <p>{t(`pages.${page}.description`)}</p>
        {page === 'legal' && t('pages.legal.nameNote') ? (
          <p>{t('pages.legal.nameNote')}</p>
        ) : null}
      </header>
      {page === 'legal' ? (
        <p className="operations-effective-date">
          {t('effectiveDate', values)}
        </p>
      ) : null}
      <OperationsTableOfContents sections={sections} translate={t} />
      {sections.map((section) => {
        const { id, key } = section
        return (
          <section
            className="operations-section"
            id={id}
            key={id}
            tabIndex={-1}
            aria-labelledby={`${id}-title`}
          >
            <h2 id={`${id}-title`}>{t(`sections.${key}.title`)}</h2>
            {key === 'contact' && !settings.contactEmail ? (
              <p>{contactUnset}</p>
            ) : (
              <p>{t(`sections.${key}.summary`, values)}</p>
            )}
            {'articleCount' in section ? (
              <ol className="operations-articles">
                {Array.from({ length: section.articleCount }, (_, index) => {
                  const number = String(index + 1)
                  return (
                    <li key={number}>
                      <h3>
                        {t('articleTitle', {
                          number,
                          title: t(`sections.${key}.articles.${number}.title`)
                        })}
                      </h3>
                      {splitClauses(
                        t(`sections.${key}.articles.${number}.body`, values)
                      ).map((clause) => (
                        <p key={clause}>{clause}</p>
                      ))}
                    </li>
                  )
                })}
              </ol>
            ) : (
              <p className="operations-details">
                {t(`sections.${key}.details`)}
              </p>
            )}
            {key === 'questionReport' ? (
              <p className="operations-details">
                {t('sections.questionReport.response')}
              </p>
            ) : null}
          </section>
        )
      })}
    </div>
  )
}
