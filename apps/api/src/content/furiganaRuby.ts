/**
 * #1182: furigana as one ruby string per text, e.g. `{駅|えき}の{前|まえ}に`,
 * so a reviewer corrects readings in place. The table keeps the same readings
 * as segments: `start` and `length` count characters (code points) of the
 * plain text.
 */
export type FuriganaSegment = {
  start: number
  length: number
  reading: string
}

export type FuriganaToken = {
  surface: string
  reading?: string | undefined
}

const KANJI = /[㐀-䶿一-鿿豈-﫿々〆ヶ]/u
const KANJI_RUN = /[㐀-䶿一-鿿豈-﫿々〆ヶ]+/gu
const HIRAGANA_READING = /^[ぁ-ゖー]+$/u
const RUBY_MARK = /[{}|]/u

export const hasKanji = (value: string): boolean => KANJI.test(value)

export const toHiragana = (value: string): string =>
  value.replace(/[ァ-ヶ]/gu, (char) =>
    String.fromCodePoint((char.codePointAt(0) ?? 0) - 0x60)
  )

const escapeRegExp = (value: string): string =>
  value.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')

/**
 * Splits one word's reading over its kanji runs, leaving its kana plain:
 * 取り扱い + とりあつかい → {取|と}り{扱|あつか}い. Null when the kana do not
 * line up with the reading.
 */
const rubyWord = (surface: string, reading: string): string | null => {
  const parts = surface.split(/([㐀-䶿一-鿿豈-﫿々〆ヶ]+)/u)
  const pattern = parts
    .map((part) =>
      part === ''
        ? ''
        : hasKanji(part)
          ? '(.+?)'
          : escapeRegExp(toHiragana(part))
    )
    .join('')
  const match = new RegExp(`^${pattern}$`, 'u').exec(reading)
  if (!match) return null
  let group = 1
  return parts
    .map((part) => (hasKanji(part) ? `{${part}|${match[group++]}}` : part))
    .join('')
}

// A digit with its reading just before, e.g. {十|じゅう}: 十一人 stays いちにん.
const AFTER_DIGIT = String.raw`(?<!\{[一二三四五六七八九十百千]\|[ぁ-ゖ]+\})`

/**
 * Counter readings the analyzer reads digit by digit, as reviewers corrected
 * them (#1405): 四時 よじ, 九時 くじ, 七時 しちじ, 四人 よにん, 一人 ひとり,
 * 二人 ふたり, X十分 じゅっぷん, 一しゅうかん・一か月・一こ いっ, 十こ じゅっ,
 * 六こ ろっ, 四年 よねん, 何曜日 なんようび, 十七日 じゅうしちにち, 〜の日 ひ and
 * X月 一日・毎月 一日 ついたち.
 */
const COUNTER_READINGS: ReadonlyArray<readonly [RegExp, string]> = [
  [/\{四\|よん\}(?=\{(?:時|人\|にん|年))/gu, '{四|よ}'],
  [/\{九\|きゅう\}(?=\{時)/gu, '{九|く}'],
  [/\{七\|なな\}(?=\{時)/gu, '{七|しち}'],
  [
    new RegExp(`${AFTER_DIGIT}\\{一\\|いち\\}\\{人\\|にん\\}`, 'gu'),
    '{一人|ひとり}'
  ],
  [
    new RegExp(`${AFTER_DIGIT}\\{二\\|に\\}\\{人\\|にん\\}`, 'gu'),
    '{二人|ふたり}'
  ],
  [
    /(\{[二三四五六七八九]\|[ぁ-ゖ]+\})\{十\|じゅう\}\{分\|ふん\}/gu,
    '$1{十|じゅっ}{分|ぷん}'
  ],
  [/\{一\|いち\}(?=しゅうかん|\{週|か\{?月|こ)/gu, '{一|いっ}'],
  [/\{十\|じゅう\}(?=こ)/gu, '{十|じゅっ}'],
  [/\{六\|ろく\}(?=こ)/gu, '{六|ろっ}'],
  [/\{何\|なに\}(?=\{曜)/gu, '{何|なん}'],
  [/(\{十\|じゅう\})\{七\|なな\}(?=\{日\|にち\})/gu, '$1{七|しち}'],
  [/の\{日\|にち\}/gu, 'の{日|ひ}'],
  [/(月\|[ぁ-ゖ]+\}[ \u3000]?)\{一\|いち\}\{日\|にち\}/gu, '$1{一日|ついたち}']
]

/** Applies the counter readings to a draft ruby string. */
export const fixCounterReadings = (ruby: string): string =>
  COUNTER_READINGS.reduce(
    (current, [pattern, replacement]) => current.replace(pattern, replacement),
    ruby
  )

/**
 * Builds the reviewable ruby string from analyzer tokens. Tokens must cover
 * the text in order; text the analyzer skipped (spaces) is kept as is. Kanji
 * the analyzer gave no hiragana reading for stay plain for the reviewer.
 */
export const draftRuby = (
  text: string,
  tokens: readonly FuriganaToken[]
): string => {
  if (RUBY_MARK.test(text)) {
    throw new Error('Passage text contains a ruby mark ({, } or |).')
  }
  let cursor = 0
  let ruby = ''
  for (const token of tokens) {
    const at = text.indexOf(token.surface, cursor)
    if (token.surface === '' || at < 0) {
      throw new Error(`Token ${JSON.stringify(token.surface)} is not in order.`)
    }
    ruby += text.slice(cursor, at)
    cursor = at + token.surface.length
    if (!hasKanji(token.surface)) {
      ruby += token.surface
      continue
    }
    const reading = toHiragana(token.reading ?? '')
    const word = HIRAGANA_READING.test(reading)
      ? rubyWord(token.surface, reading)
      : null
    if (word !== null) {
      ruby += word
      continue
    }
    // A reading that does not split cleanly covers the whole word.
    ruby += HIRAGANA_READING.test(reading)
      ? `{${token.surface}|${reading}}`
      : token.surface
  }
  return fixCounterReadings(ruby + text.slice(cursor))
}

/**
 * Reads a ruby string back into its plain text and segments. Positions count
 * code points of the exact text, line breaks included. Rejects a reading that
 * is not hiragana, a base without kanji or with a space or line break, and
 * stray marks.
 */
export const parseRuby = (
  ruby: string
): { text: string; segments: FuriganaSegment[] } => {
  const segments: FuriganaSegment[] = []
  let text = ''
  let length = 0
  const pattern = /\{([^{}|]+)\|([^{}|]+)\}/gu
  let last = 0
  for (const match of ruby.matchAll(pattern)) {
    const plain = ruby.slice(last, match.index)
    if (RUBY_MARK.test(plain)) throw new Error('Stray ruby mark.')
    const base = match[1] ?? ''
    const reading = match[2] ?? ''
    if (
      !hasKanji(base) ||
      /\s/u.test(base) ||
      !HIRAGANA_READING.test(reading)
    ) {
      throw new Error(`Bad ruby ${match[0]}.`)
    }
    text += plain
    length += [...plain].length
    const baseLength = [...base].length
    segments.push({ start: length, length: baseLength, reading })
    text += base
    length += baseLength
    last = match.index + match[0].length
  }
  const tail = ruby.slice(last)
  if (RUBY_MARK.test(tail)) throw new Error('Stray ruby mark.')
  text += tail
  return { text, segments }
}

/** Kanji left without a reading, in text order, for the review counts. */
export const kanjiWithoutReading = (ruby: string): string[] =>
  [...ruby.replace(/\{[^{}|]+\|[^{}|]+\}/gu, '').matchAll(KANJI_RUN)].map(
    (match) => match[0]
  )
