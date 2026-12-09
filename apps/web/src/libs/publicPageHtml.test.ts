import { describe, expect, it } from 'vitest'
import { renderPublicPageHtml } from '@nihongo/browser/libs/publicPageHtml'
import { publicPageHtmlList } from '@nihongo/browser/libs/publicPageSeo'

// The head of apps/web/index.html; the build stops if the real one drifts.
const indexHtml = `<!doctype html>
<html lang="ko">
  <head>
    <meta
      name="description"
      content="JLPT N5부터 N1까지 문제를 풀고 오답을 반복 학습하는 하루마루"
    />
    <meta property="og:site_name" content="하루마루" />
    <meta property="og:title" content="하루마루" />
    <meta
      property="og:description"
      content="JLPT N5부터 N1까지 문제를 풀고 오답을 반복 학습하는 하루마루"
    />
    <meta property="og:url" content="https://harumaru.app/" />
    <meta property="og:locale" content="ko_KR" />
    <meta property="og:image" content="https://harumaru.app/share-card.png" />
    <meta
      property="og:image:alt"
      content="JLPT, 하루 한 세트. 가볍게 풀고 가요"
    />
    <meta name="twitter:image" content="https://harumaru.app/share-card.png" />
    <title>하루마루</title>
  </head>
  <body>
    <div id="root"></div>
    <script type="module" src="/assets/index.js"></script>
  </body>
</html>
`

const alternates = [
  { hreflang: 'ko', href: 'https://harumaru.app/practice' },
  { hreflang: 'ja', href: 'https://harumaru.app/ja/practice' },
  { hreflang: 'x-default', href: 'https://harumaru.app/practice' }
]

describe('renderPublicPageHtml (#981, #1268)', () => {
  const html = renderPublicPageHtml(indexHtml, {
    path: '/ja/practice',
    locale: 'ja',
    title: '練習 | ハルまる',
    description: 'レベルと"科目" & セット',
    bodyHtml: '<h1>練習</h1>',
    alternates
  })

  it('writes the page title, description, share text and canonical', () => {
    expect(html).toContain('<title>練習 | ハルまる</title>')
    expect(html).toContain(
      '<link rel="canonical" href="https://harumaru.app/ja/practice" />'
    )
    expect(html).toContain(
      '<meta property="og:title" content="練習 | ハルまる" />'
    )
    expect(html).toContain(
      '<meta property="og:url" content="https://harumaru.app/ja/practice" />'
    )
    expect(html).toContain('<meta property="og:locale" content="ja_JP" />')
    expect(html.match(/レベルと&quot;科目&quot; &amp; セット/gu)).toHaveLength(
      2
    )
  })

  it('names the page language and its language alternates', () => {
    expect(html).toContain('<html lang="ja">')
    expect(html).toContain(
      '<link rel="alternate" data-prerender hreflang="ko" href="https://harumaru.app/practice" />'
    )
    expect(html).toContain(
      '<link rel="alternate" data-prerender hreflang="ja" href="https://harumaru.app/ja/practice" />'
    )
    expect(html).toContain(
      '<link rel="alternate" data-prerender hreflang="x-default" href="https://harumaru.app/practice" />'
    )
    expect(html).toContain(
      '<meta data-prerender name="nihongo-prerender" content="ja:/ja/practice" />'
    )
  })

  it("gives the /ja pages the Japanese card and site name, the Korean ones index.html's (#1281)", () => {
    expect(html).toContain(
      '<meta property="og:site_name" content="ハルまる" />'
    )
    expect(html).toContain(
      '<meta property="og:image" content="https://harumaru.app/share-card-ja.png" />'
    )
    expect(html).toContain(
      'property="og:image:alt"\n      content="JLPT、1日1セット。気軽に解いていこう"'
    )
    expect(html).not.toContain('share-card.png')
    const ko = renderPublicPageHtml(indexHtml, {
      path: '/practice',
      locale: 'ko',
      title: 't',
      description: 'd',
      bodyHtml: '',
      alternates: []
    })
    expect(ko).toContain('<meta property="og:site_name" content="하루마루" />')
    expect(ko).toContain('content="JLPT, 하루 한 세트. 가볍게 풀고 가요"')
    expect(ko.match(/https:\/\/harumaru\.app\/share-card\.png/gu)).toHaveLength(
      2
    )
    expect(ko).not.toContain('share-card-ja')
  })

  it('puts the page text in <noscript> and keeps scripts and the root', () => {
    expect(html).toContain(
      '<noscript><h1>練習</h1></noscript>\n    <div id="root"></div>'
    )
    expect(html).toContain('<script type="module" src="/assets/index.js">')
    expect(html).toContain(
      '<meta name="twitter:image" content="https://harumaru.app/share-card-ja.png" />'
    )
    const marker = '<meta name="nihongo-release-id" content="release-fixture">'
    expect(
      renderPublicPageHtml(indexHtml.replace('</head>', `${marker}</head>`), {
        path: '/support',
        locale: 'ko',
        title: 't',
        description: 'd',
        bodyHtml: '',
        alternates: []
      })
    ).toContain(marker)
  })

  it('stops the build when index.html loses a tag it rewrites', () => {
    expect(() =>
      renderPublicPageHtml(indexHtml.replace(/<title>[^<]*<\/title>/u, ''), {
        path: '/legal',
        locale: 'ko',
        title: 't',
        description: 'd',
        bodyHtml: '',
        alternates: []
      })
    ).toThrow(/expected one/u)
  })
})

describe('publicPageHtmlList (#1268)', () => {
  const pages = publicPageHtmlList()

  it('lists the 8 public pages, Korean then Japanese', () => {
    expect(pages.map(({ path }) => path)).toEqual([
      '/',
      '/practice',
      '/legal',
      '/support',
      '/ja',
      '/ja/practice',
      '/ja/legal',
      '/ja/support'
    ])
  })

  it('gives every page its own title and description in its language', () => {
    expect(new Set(pages.map(({ title }) => title)).size).toBe(8)
    expect(new Set(pages.map(({ description }) => description)).size).toBe(8)
    for (const page of pages) {
      expect(/[぀-ヿ]/u.test(page.title)).toBe(page.locale === 'ja')
      expect(page.title.length).toBeLessThanOrEqual(40)
      expect(page.description.length).toBeLessThanOrEqual(130)
    }
  })

  it('links each pair with ko, ja and x-default, the same on both pages', () => {
    const [ko, ja] = [pages[1], pages[5]]
    expect(ko?.alternates).toEqual(ja?.alternates)
    expect(ko?.alternates).toEqual(alternates)
  })

  it('has real text for the page, and no listening, past-exam or price claims', () => {
    for (const page of pages) {
      expect(page.bodyHtml).toMatch(/^<h1>.+<\/h1><p>.+<\/p>/u)
      // The legal page's own sentence says the questions are not past exams.
      const text = `${page.title}${page.description}`
      expect(text).not.toMatch(/청해|聴解|기출|過去問|무료|無料/u)
    }
    // Home: the plan's title and a way to start.
    expect(pages[0]?.title).toBe('JLPT 문제 풀이와 오답노트 | 하루마루')
    expect(pages[4]?.title).toBe('JLPTの問題練習と間違いノート | ハルまる')
    expect(pages[0]?.bodyHtml).toContain('<a href="/practice">문제 풀기</a>')
    // Practice: the app's own title and description.
    expect(pages[5]?.title).toBe('JLPTレベル別 問題演習（N5〜N1）｜ハルまる')
    expect(pages[1]).toMatchObject({
      title: 'JLPT 급수별 문제 풀기 (N5~N1) | 하루마루',
      description: 'JLPT 급수와 과목만 고르면 문제 한 세트를 바로 풀 수 있어요.'
    })
    // The information pages: the app's own title and description.
    expect(pages[2]).toMatchObject({
      title: '이용 안내 | 하루마루',
      description: '하루마루 이용약관과 개인정보 처리방침을 안내해요.'
    })
    expect(pages[7]).toMatchObject({
      title: '報告・お問い合わせ | ハルまる',
      description: 'ハルまるの問題の誤りの報告とお問い合わせ方法のご案内です。'
    })
  })
  // #982 #1268: WebSite only, on the two home pages.
  it("writes WebSite JSON-LD in each home page's language, and nothing else", () => {
    const expected = {
      ko: { name: '하루마루', home: 'https://harumaru.app/' },
      ja: { name: 'ハルまる', home: 'https://harumaru.app/ja' }
    } as const
    for (const page of pages) {
      const html = renderPublicPageHtml(indexHtml, page)
      if (page.path !== '/' && page.path !== '/ja') {
        expect(html).not.toContain('ld+json')
        continue
      }
      const blocks = [
        ...html.matchAll(
          /<script type="application\/ld\+json" data-prerender>(.*?)<\/script>/gu
        )
      ]
      expect(blocks).toHaveLength(1)
      const { name, home } = expected[page.locale]
      expect(JSON.parse(blocks[0]?.[1] ?? '{}')).toEqual({
        '@context': 'https://schema.org',
        '@type': 'WebSite',
        name,
        url: home,
        inLanguage: page.locale
      })
    }
  })

  it('keeps JSON-LD out of the page without data and escapes "<"', () => {
    const plain = renderPublicPageHtml(indexHtml, {
      ...pages[0]!,
      jsonLd: undefined
    })
    expect(plain).not.toContain('ld+json')
    const tricky = renderPublicPageHtml(indexHtml, {
      ...pages[0]!,
      jsonLd: { name: '</script><b>' }
    })
    expect(tricky.match(/<\/script>/gu)).toHaveLength(2)
  })
})
