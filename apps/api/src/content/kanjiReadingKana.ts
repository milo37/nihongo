/**
 * Okurigana fix: every option of a kanji reading question keeps the kana the
 * question word shows, so no option can be ruled out without reading the
 * kanji. The word is the first 「…」 (or <u>…</u>) in the question text; each
 * kanji run must read as at least one character, so 起きて refuses きて.
 */
const KANJI_RUN = /[㐀-鿿々〆ヵヶ]+/u

const escape = (text: string): string =>
  text.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')

const questionWord = (questionText: string): string | undefined =>
  (/「([^」]+)」/u.exec(questionText) ??
    /<u>([^<]+)<\/u>/u.exec(questionText))?.[1]

/** The options that change or drop a kana the question word shows. */
export const kanjiReadingOptionsLosingKana = (content: {
  readonly questionType: string
  readonly questionText: string
  readonly options: ReadonlyArray<{ readonly text: string }>
}): string[] => {
  if (content.questionType !== 'KANJI_READING') return []
  const word = questionWord(content.questionText)
  if (word === undefined || !KANJI_RUN.test(word)) return []
  const parts = word.split(new RegExp(`(${KANJI_RUN.source})`, 'u'))
  if (!parts.some((part) => part !== '' && !KANJI_RUN.test(part))) return []
  const pattern = new RegExp(
    `^${parts
      .filter((part) => part !== '')
      .map((part) => (KANJI_RUN.test(part) ? '.+' : escape(part)))
      .join('')}$`,
    'u'
  )
  return content.options
    .map(({ text }) => text)
    .filter((text) => !pattern.test(text))
}
