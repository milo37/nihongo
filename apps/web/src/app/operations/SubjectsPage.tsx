import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import type { ReactElement } from 'react'
import { getButtonClassName } from '@nihongo/browser/common/components/Button'

// #1268: what each subject asks and where to start, with the words the app
// already uses (subject names and their one-line descriptions). The page
// reuses the information page layout (이용 안내·신고·문의).
const subjects = ['vocabulary', 'grammar', 'reading', 'listening'] as const

export const SubjectsPage = (): ReactElement => {
  const { t } = useTranslation('home')
  const { t: navigationT } = useTranslation('navigation')
  return (
    <div className="operations-information">
      <header className="operations-heading">
        <h1>{t('subjectsPage.title')}</h1>
        <p>{navigationT('metaDescriptions.subjects')}</p>
      </header>
      {/* Design review: one section, a bold name over each one-line
          description; the information page spacing is for long terms. */}
      <section className="operations-section" aria-labelledby="subjects-title">
        <h2 id="subjects-title" className="sr-only">
          {navigationT('routes.subjects')}
        </h2>
        {subjects.map((key) => (
          <p key={key}>
            <strong>{t(`subjects.${key}.label`)}</strong>
            <br />
            {t(`subjects.${key}.description`)}
          </p>
        ))}
      </section>
      <p>
        <Link className={getButtonClassName({ size: 'lg' })} to="/practice">
          {navigationT('practice')}
        </Link>
      </p>
    </div>
  )
}
