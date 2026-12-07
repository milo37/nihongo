// #1268: what the build writes into the HTML of each public page (8 pages:
// /, /subjects, /legal, /support and the same four under /ja). Build only:
// the app never imports this file, so it adds nothing to the bundle.
import { jaCoreResources } from '../i18n/resources/ja.ts'
import { koCoreResources } from '../i18n/resources/ko.ts'
import type { LocaleCatalog } from '../i18n/resources/ja.ts'
import type { UiLocale } from '../i18n/types.ts'
import { PUBLIC_PAGE_PATHS, toJapanesePath } from './publicPages.ts'
import type { PublicPagePath } from './publicPages.ts'
import { SITE_ORIGIN } from './publicPageHtml.ts'
import type { PublicPageHtml } from './publicPageHtml.ts'

type Resources = LocaleCatalog<typeof koCoreResources>
const resources: Record<UiLocale, Resources> = {
  ko: koCoreResources,
  ja: jaCoreResources
}

const subjectKeys = ['vocabulary', 'grammar', 'reading', 'listening'] as const

// #1268 step 2 (search plan, final): the home and subjects pages have their
// own title; the information pages use the app's own title and description,
// so the first view and a later visit read the same.
const seoFor = (
  locale: UiLocale,
  path: PublicPagePath
): { title: string; description: string } => {
  const { navigation, home } = resources[locale]
  const documentTitle = (route: string): string =>
    navigation.documentTitle.replace('{{route}}', route)
  switch (path) {
    case '/':
      return {
        title: documentTitle(
          locale === 'ja'
            ? 'JLPTの問題練習と間違いノート'
            : 'JLPT 문제 풀이와 오답노트'
        ),
        description: navigation.metaDescription
      }
    case '/subjects':
      return {
        title: documentTitle(home.subjectsPage.title),
        description: navigation.metaDescriptions.subjects
      }
    case '/legal':
      return {
        title: documentTitle(navigation.routes.legal),
        description: navigation.metaDescriptions.legal
      }
    case '/support':
      return {
        title: documentTitle(navigation.routes.support),
        description: navigation.metaDescriptions.support
      }
  }
}

const escapeText = (value: string): string =>
  value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')

const pagePath = (locale: UiLocale, path: PublicPagePath): string =>
  locale === 'ja' ? toJapanesePath(path) : path

const pageBody = (locale: UiLocale, path: PublicPagePath): string => {
  const text = resources[locale]
  const { title, description } = seoFor(locale, path)
  const parts = [
    `<h1>${escapeText(title)}</h1>`,
    `<p>${escapeText(description)}</p>`
  ]
  if (path === '/') {
    parts.push(
      `<p><a href="/practice">${escapeText(text.navigation.practice)}</a></p>`
    )
  }
  if (path === '/subjects') {
    const { subjects } = text.home
    parts.push(
      ...subjectKeys.map(
        (key) =>
          `<h2>${escapeText(subjects[key].label)}</h2><p>${escapeText(subjects[key].description)}</p>`
      ),
      `<p><a href="/practice">${escapeText(text.navigation.practice)}</a></p>`
    )
  }
  if (path === '/legal') {
    const { terms, privacy, copyright } = text.operations.sections
    parts.push(
      `<h2>${escapeText(terms.title)}</h2><p>${escapeText(terms.summary)}</p>`,
      `<h2>${escapeText(privacy.title)}</h2><p>${escapeText(privacy.summary)}</p>`,
      `<h2>${escapeText(copyright.title)}</h2><p>${escapeText(copyright.summary)}</p>`
    )
  }
  if (path === '/support') {
    const { questionReport, contact } = text.operations.sections
    parts.push(
      `<h2>${escapeText(questionReport.title)}</h2><p>${escapeText(questionReport.summary)}</p><p>${escapeText(questionReport.details)}</p>`,
      `<h2>${escapeText(contact.title)}</h2><p>${escapeText(contact.details)}</p>`
    )
  }
  // Links to the other public pages and to the other language.
  const other: UiLocale = locale === 'ko' ? 'ja' : 'ko'
  const links = PUBLIC_PAGE_PATHS.filter((target) => target !== path).map(
    (target) =>
      `<li><a href="${pagePath(locale, target)}">${escapeText(seoFor(locale, target).title)}</a></li>`
  )
  links.push(
    `<li><a href="${pagePath(other, path)}" hreflang="${other}" lang="${other}">${escapeText(text.common.locale[other])}</a></li>`
  )
  parts.push(`<nav><ul>${links.join('')}</ul></nav>`)
  return parts.join('')
}

// #982 #1268: the home page of each language carries WebSite only: the
// service name in the page language, its address and language.
const structuredData = (locale: UiLocale): Record<string, unknown> => ({
  '@context': 'https://schema.org',
  '@type': 'WebSite',
  name: resources[locale].common.appName,
  url: `${SITE_ORIGIN}${pagePath(locale, '/')}`,
  inLanguage: locale
})

/** All 8 public pages, ready for renderPublicPageHtml. */
export const publicPageHtmlList = (): PublicPageHtml[] =>
  (['ko', 'ja'] as const).flatMap((locale) =>
    PUBLIC_PAGE_PATHS.map((path) => ({
      path: pagePath(locale, path),
      locale,
      ...seoFor(locale, path),
      bodyHtml: pageBody(locale, path),
      // The home page of each language only (#1268 plan section 4).
      ...(path === '/' ? { jsonLd: structuredData(locale) } : {}),
      alternates: [
        { hreflang: 'ko', href: `${SITE_ORIGIN}${path}` },
        { hreflang: 'ja', href: `${SITE_ORIGIN}${toJapanesePath(path)}` },
        { hreflang: 'x-default', href: `${SITE_ORIGIN}${path}` }
      ]
    }))
  )
