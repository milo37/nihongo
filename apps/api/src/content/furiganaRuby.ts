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
  // の日よう日 stays にち: 日よう日 is 日曜日 written in kana.
  [/の\{日\|にち\}(?!よう\{日)/gu, 'の{日|ひ}'],
  [/(月\|[ぁ-ゖ]+\}[ \u3000]?)\{一\|いち\}\{日\|にち\}/gu, '$1{一日|ついたち}']
]

// 第三日・第3日 stay さんにち: an ordinal, not a count of days.
const NOT_ORDINAL = String.raw`(?<!\{第\|だい\})`
// A number just before: an Arabic digit, or a kanji digit with its reading.
const NUMBER_BEFORE = String.raw`(?<=[0-9０-９]|\{[一二三四五六七八九十百千]\|[ぁ-ゖ]+\})`
// No kanji digit before 十 (二十分 is handled above).
const NO_TENS_BEFORE = String.raw`(?<!\{[一二三四五六七八九]\|[ぁ-ゖ]+\})`
const TIME_AFTER = String.raw`ほど|ぐらい|くらい|ごと|だけ|かか|\{(?:前|後|以内|以上)\||\{[遅早]`
const TEN_MINUTES = String.raw`(?:\{十分\|じゅうぶん\}|\{十\|じゅう\}\{分\|ふん\})`

/**
 * JLP-1006: readings the reviewers of the retired and listening texts
 * corrected again and again (2026-12-04): 一晩 ひとばん, 料理人 にん, 大怪我
 * おおけが, 港町 みなとまち, 三千 さんぜん, 八千 はっせん, 歩いて・バスで十分
 * じゅっぷん, 番号札 ふだ, の間に・いる間・ない間 あいだ, 雨で・雨が・雨の・雨に あめ.
 * 行った・入れる・市場・辛い・原・開いて need the sentence and stay with the reviewer.
 */
const RETIRED_REVIEW_READINGS: ReadonlyArray<readonly [RegExp, string]> = [
  [
    new RegExp(String.raw`${AFTER_DIGIT}\{一\|いち\}\{晩\|ばん\}`, 'gu'),
    '{一晩|ひとばん}'
  ],
  [/(\{料理\|りょうり\})\{人\|じん\}/gu, '$1{人|にん}'],
  [/\{大\|だい\}\{怪我\|けが\}/gu, '{大|おお}{怪我|けが}'],
  [/\{港町\|みなとちょう\}/gu, '{港町|みなとまち}'],
  [/(\{三\|さん\})\{千\|せん\}/gu, '$1{千|ぜん}'],
  [/\{八\|はち\}(?=\{千\|せん\})/gu, '{八|はっ}'],
  [
    new RegExp(String.raw`(\{歩\|ある\}いて|バスで)${TEN_MINUTES}`, 'gu'),
    '$1{十|じゅっ}{分|ぷん}'
  ],
  [/(\{番号\|ばんごう\})\{札\|さつ\}/gu, '$1{札|ふだ}'],
  // 茶の間 ちゃのま, いつの間にか いつのまにか and 間に合う まにあう stay ま.
  [/(?<!\{茶\|ちゃ\}|いつ)の\{間\|ま\}(?=に(?!か|\{?合))/gu, 'の{間|あいだ}'],
  [/(いる|ない)\{間\|ま\}/gu, '$1{間|あいだ}'],
  [/\{雨\|う\}(?=[でがのに])/gu, '{雨|あめ}']
]

/**
 * JLP-1006: readings the N3-N1 reviewers corrected again and again. 十分
 * じゅっぷん before a time word (ほど・ぐらい・前・後・以内・以上・遅・早・ごと・
 * だけ), じゅうぶん before に・だ・な・楽; 後 あと (後ほど stays のち), and
 * 後で・後に あと unless a kanji word is before it (三年後に・閉店後に・締め切り後に ご); a number before
 * 人・年・歳・名 にん・ねん・さい・めい (1人 ひとり, 2人 ふたり), 10月 がつ; X月1日 ついたち; 二十歳 はたち; 一通り
 * ひととおり; 洗濯物 もの; 午前中・午後中 ちゅう; 〜する方・〜ている方・以上の方・
 * 初めての方 かた (not before へ・に: mostly direction there); 二日〜十日 ふつか〜とおか; 一日中・一年中・今日中 じゅう, 日中 にっちゅう, 二十日 はつか; grammar terms 辞書形・ます形・「て形」 けい. No rule turns 行った into いった: 会が行った stays おこなった.
 */
const REVIEWED_READINGS: ReadonlyArray<readonly [RegExp, string]> = [
  [
    new RegExp(String.raw`\{十分\|じゅうぶん\}(?=${TIME_AFTER})`, 'gu'),
    '{十|じゅっ}{分|ぷん}'
  ],
  [
    new RegExp(
      String.raw`${NO_TENS_BEFORE}\{十\|じゅう\}\{分\|ふん\}(?=\{[遅早])`,
      'gu'
    ),
    '{十|じゅっ}{分|ぷん}'
  ],
  [
    new RegExp(
      String.raw`${NO_TENS_BEFORE}\{十\|じゅう\}\{分\|ふん\}(?=\{楽)`,
      'gu'
    ),
    '{十分|じゅうぶん}'
  ],
  [/\{後\|のち\}(?!ほど)/gu, '{後|あと}'],
  [/(?<!\}り?)\{後\|ご\}(?=[でに])/gu, '{後|あと}'],
  [
    new RegExp(String.raw`${AFTER_DIGIT}\{一\|いち\}\{人\|ひと\}`, 'gu'),
    '{一人|ひとり}'
  ],
  [
    new RegExp(String.raw`${AFTER_DIGIT}\{二\|に\}\{人\|ひと\}`, 'gu'),
    '{二人|ふたり}'
  ],
  [new RegExp(String.raw`${NUMBER_BEFORE}\{人\|ひと\}`, 'gu'), '{人|にん}'],
  [new RegExp(String.raw`${NUMBER_BEFORE}\{年\|とし\}`, 'gu'), '{年|ねん}'],
  [new RegExp(String.raw`${NUMBER_BEFORE}\{歳\|とし\}`, 'gu'), '{歳|さい}'],
  [new RegExp(String.raw`${NUMBER_BEFORE}\{名\|な\}`, 'gu'), '{名|めい}'],
  [/(?<![0-9０-９])1\{人\|にん\}/gu, '{1人|ひとり}'],
  [/(?<![0-9０-９])2\{人\|にん\}/gu, '{2人|ふたり}'],
  [/(?<=[0-9０-９])\{月\|つき\}/gu, '{月|がつ}'],
  [/(月\|[ぁ-ゖ]+\}[ \u3000]?)1\{日\|にち\}/gu, '$1{1日|ついたち}'],
  [
    new RegExp(
      String.raw`${AFTER_DIGIT}${NOT_ORDINAL}\{二\|[ぁ-ゖ]+\}\{日\|にち\}`,
      'gu'
    ),
    '{二日|ふつか}'
  ],
  [
    new RegExp(String.raw`${NOT_ORDINAL}(?<![0-9０-９])2\{日\|にち\}`, 'gu'),
    '{2日|ふつか}'
  ],
  [
    new RegExp(
      String.raw`${AFTER_DIGIT}${NOT_ORDINAL}\{三\|[ぁ-ゖ]+\}\{日\|にち\}`,
      'gu'
    ),
    '{三日|みっか}'
  ],
  [
    new RegExp(String.raw`${NOT_ORDINAL}(?<![0-9０-９])3\{日\|にち\}`, 'gu'),
    '{3日|みっか}'
  ],
  [
    new RegExp(
      String.raw`${AFTER_DIGIT}${NOT_ORDINAL}\{四\|[ぁ-ゖ]+\}\{日\|にち\}`,
      'gu'
    ),
    '{四日|よっか}'
  ],
  [
    new RegExp(String.raw`${NOT_ORDINAL}(?<![0-9０-９])4\{日\|にち\}`, 'gu'),
    '{4日|よっか}'
  ],
  [
    new RegExp(
      String.raw`${AFTER_DIGIT}${NOT_ORDINAL}\{五\|[ぁ-ゖ]+\}\{日\|にち\}`,
      'gu'
    ),
    '{五日|いつか}'
  ],
  [
    new RegExp(String.raw`${NOT_ORDINAL}(?<![0-9０-９])5\{日\|にち\}`, 'gu'),
    '{5日|いつか}'
  ],
  [
    new RegExp(
      String.raw`${AFTER_DIGIT}${NOT_ORDINAL}\{六\|[ぁ-ゖ]+\}\{日\|にち\}`,
      'gu'
    ),
    '{六日|むいか}'
  ],
  [
    new RegExp(String.raw`${NOT_ORDINAL}(?<![0-9０-９])6\{日\|にち\}`, 'gu'),
    '{6日|むいか}'
  ],
  [
    new RegExp(
      String.raw`${AFTER_DIGIT}${NOT_ORDINAL}\{七\|[ぁ-ゖ]+\}\{日\|にち\}`,
      'gu'
    ),
    '{七日|なのか}'
  ],
  [
    new RegExp(String.raw`${NOT_ORDINAL}(?<![0-9０-９])7\{日\|にち\}`, 'gu'),
    '{7日|なのか}'
  ],
  [
    new RegExp(
      String.raw`${AFTER_DIGIT}${NOT_ORDINAL}\{八\|[ぁ-ゖ]+\}\{日\|にち\}`,
      'gu'
    ),
    '{八日|ようか}'
  ],
  [
    new RegExp(String.raw`${NOT_ORDINAL}(?<![0-9０-９])8\{日\|にち\}`, 'gu'),
    '{8日|ようか}'
  ],
  [
    new RegExp(
      String.raw`${AFTER_DIGIT}${NOT_ORDINAL}\{九\|[ぁ-ゖ]+\}\{日\|にち\}`,
      'gu'
    ),
    '{九日|ここのか}'
  ],
  [
    new RegExp(String.raw`${NOT_ORDINAL}(?<![0-9０-９])9\{日\|にち\}`, 'gu'),
    '{9日|ここのか}'
  ],
  [
    new RegExp(
      String.raw`${AFTER_DIGIT}${NOT_ORDINAL}\{十\|[ぁ-ゖ]+\}\{日\|にち\}`,
      'gu'
    ),
    '{十日|とおか}'
  ],
  [
    new RegExp(String.raw`${NOT_ORDINAL}(?<![0-9０-９])10\{日\|にち\}`, 'gu'),
    '{10日|とおか}'
  ],
  [/\{二\|に\}\{十\|じゅう\}\{歳\|さい\}/gu, '{二十歳|はたち}'],
  [/\{一\|いち\}\{通\|とお\}り/gu, '{一|ひと}{通|とお}り'],
  [/(\{洗濯\|せんたく\})\{物\|ぶつ\}/gu, '$1{物|もの}'],
  [/(\{午[前後]\|[ぁ-ゖ]+\})\{中\|なか\}/gu, '$1{中|ちゅう}'],
  // 十一年中・二十一年中 stay ちゅう: a year number, not "all year".
  [
    new RegExp(
      String.raw`((?:${AFTER_DIGIT}\{一\|いち\}\{[日年]\|(?:にち|ねん)\}|\{一[日年]\|いち(?:にち|ねん)\}|\{今日\|きょう\}))\{中\|(?:ちゅう|なか)\}`,
      'gu'
    ),
    '$1{中|じゅう}'
  ],
  [/(?<!\})\{日\|にち\}\{中\|ちゅう\}/gu, '{日中|にっちゅう}'],
  // 百二十日・第二十日 stay にじゅうにち: part of a larger number or an ordinal.
  [
    new RegExp(
      String.raw`${AFTER_DIGIT}${NOT_ORDINAL}\{二\|に\}\{十\|じゅう\}\{日\|にち\}`,
      'gu'
    ),
    '{二十日|はつか}'
  ],
  [
    /(\{(?:辞書|普通|意向|可能|命令|受身|使役|丁寧|基本|連用|終止|否定|過去)\|[ぁ-ゖ]+\}|ます)\{形\|(?:がた|かたち)\}/gu,
    '$1{形|けい}'
  ],
  [
    /((?:^|[「『（(、。・\s])(?:て|た|ない))\{形\|(?:がた|かたち)\}/gu,
    '$1{形|けい}'
  ],
  [
    /(する|される|した|いる|てる|ない|\{以上\|いじょう\}の|ての)\{方\|ほう\}(?=[はものでと、。])/gu,
    '$1{方|かた}'
  ],
  ...RETIRED_REVIEW_READINGS
]

const WEEKDAY_READINGS: ReadonlyArray<readonly [string, string]> = [
  ['月', 'げつ'],
  ['火', 'か'],
  ['水', 'すい'],
  ['木', 'もく'],
  ['金', 'きん'],
  ['土', 'ど'],
  ['日', 'にち']
]

/**
 * #1521: readings the reading round four reviewers corrected again and again
 * (2026-12-17): 日本 にほん; 〜の 日 ひ with the space of N5/N4 texts; a spaced
 * 行った・行って い (会が行った stays おこなった); a kanji 一 with its counter in
 * one ruby when the sound changes ({一回|いっかい}, 一回り stays); 三百
 * さんびゃく, 六百・八百 ろっぴゃく・はっぴゃく, 三階 さんがい, 三本 さんぼん; a
 * weekday alone in brackets (水) すい; 時 after a digit じ, not とき.
 */
const ROUND_FOUR_READINGS: ReadonlyArray<readonly [RegExp, string]> = [
  [/\{日本\|にっぽん\}/gu, '{日本|にほん}'],
  [/\{日本人\|にっぽんじん\}/gu, '{日本人|にほんじん}'],
  [/の([ \u3000])\{日\|にち\}(?!よう\{日)/gu, 'の$1{日|ひ}'],
  [/(?<=[ \u3000])\{行\|おこな\}(?=っ[たて])/gu, '{行|い}'],
  [/\{一\|いち\}\{([回階])\|かい\}/gu, '{一$1|いっかい}'],
  [/\{一\|いち\}\{冊\|さつ\}/gu, '{一冊|いっさつ}'],
  [/\{一\|いち\}\{件\|けん\}/gu, '{一件|いっけん}'],
  [/\{一\|いち\}\{杯\|はい\}/gu, '{一杯|いっぱい}'],
  [/\{一\|いち\}\{本\|ほん\}/gu, '{一本|いっぽん}'],
  [/\{一\|いち\}\{分\|[ふぶ]ん\}/gu, '{一分|いっぷん}'],
  [/\{一\|いち\}\{泊\|はく\}/gu, '{一泊|いっぱく}'],
  [/\{一\|いち\}\{匹\|ひき\}/gu, '{一匹|いっぴき}'],
  [/\{一\|いち\}(?=ぴき)/gu, '{一|いっ}'],
  [/(\{三\|さん\})\{百\|ひゃく\}/gu, '$1{百|びゃく}'],
  [/\{六\|ろく\}\{百\|ひゃく\}/gu, '{六|ろっ}{百|ぴゃく}'],
  [/\{八\|はち\}\{百\|ひゃく\}/gu, '{八|はっ}{百|ぴゃく}'],
  [/\{三\|さん\}\{階\|かい\}/gu, '{三階|さんがい}'],
  [/\{三\|さん\}\{本\|ほん\}/gu, '{三本|さんぼん}'],
  ...WEEKDAY_READINGS.map(
    ([day, reading]) =>
      [
        new RegExp(String.raw`([（(])\{${day}\|[ぁ-ゖ]+\}(?=[）)])`, 'gu'),
        `$1{${day}|${reading}}`
      ] as const
  ),
  [/(?<=[0-9０-９])\{時\|とき\}/gu, '{時|じ}']
]

const DIGIT_READINGS = [
  '',
  'いち',
  'に',
  'さん',
  'よん',
  'ご',
  'ろく',
  'なな',
  'はち',
  'きゅう'
] as const

const digitReading = (digit: number): string => DIGIT_READINGS[digit] ?? ''

/** The reading of 1-9999 written in Arabic digits, e.g. 300 さんびゃく. */
export const numberReading = (value: number): string | null => {
  if (!Number.isInteger(value) || value < 1 || value > 9999) return null
  const thousands = Math.floor(value / 1000)
  const hundreds = Math.floor(value / 100) % 10
  const tens = Math.floor(value / 10) % 10
  const thousand =
    thousands === 0
      ? ''
      : thousands === 3
        ? 'さんぜん'
        : thousands === 8
          ? 'はっせん'
          : `${thousands === 1 ? '' : digitReading(thousands)}せん`
  const hundred =
    hundreds === 0
      ? ''
      : hundreds === 3
        ? 'さんびゃく'
        : hundreds === 6
          ? 'ろっぴゃく'
          : hundreds === 8
            ? 'はっぴゃく'
            : `${hundreds === 1 ? '' : digitReading(hundreds)}ひゃく`
  const ten = tens === 0 ? '' : `${tens === 1 ? '' : digitReading(tens)}じゅう`
  return thousand + hundred + ten + digitReading(value % 10)
}

type Counter = {
  /** The counter's own reading, e.g. かい. */
  base: string
  /** Readings the analyzer or a reviewer gives the counter alone. */
  readings: readonly string[]
  /** The last digit with the counter when its sound changes, e.g. 1 いっかい. */
  ones?: Readonly<Record<number, string>>
  /** A number ending in ten (10, 20, 110) with the counter, e.g. じゅっかい. */
  tens?: string
  /** After a number ending in hundred (100, 300), e.g. 100回 ひゃっかい. */
  hundreds?: string
  /** Whole numbers with their own reading, e.g. 1人 ひとり. */
  whole?: Readonly<Record<number, string>>
}

const POP = { 1: 'いっ', 6: 'ろっ', 8: 'はっ' } as const
const counterOnes = (
  changed: string,
  extra: Readonly<Record<number, string>> = {}
): Record<number, string> => ({
  ...Object.fromEntries(
    Object.entries(POP).map(([digit, head]) => [digit, `${head}${changed}`])
  ),
  ...extra
})

const COUNTERS: ReadonlyMap<string, Counter> = new Map<string, Counter>([
  [
    '時間',
    {
      base: 'じかん',
      readings: ['じかん'],
      ones: { 4: 'よじかん', 7: 'しちじかん', 9: 'くじかん' }
    }
  ],
  [
    '時',
    {
      base: 'じ',
      readings: ['じ'],
      ones: { 4: 'よじ', 7: 'しちじ', 9: 'くじ' }
    }
  ],
  [
    '分間',
    {
      base: 'ふんかん',
      readings: ['ふんかん', 'ぷんかん'],
      ones: counterOnes('ぷんかん', {
        3: 'さんぷんかん',
        4: 'よんぷんかん'
      }),
      tens: 'じゅっぷんかん',
      hundreds: 'ぷんかん'
    }
  ],
  [
    '分',
    {
      base: 'ふん',
      readings: ['ふん', 'ぶん', 'ぷん'],
      ones: counterOnes('ぷん', { 3: 'さんぷん', 4: 'よんぷん' }),
      tens: 'じゅっぷん',
      hundreds: 'ぷん'
    }
  ],
  [
    '回',
    {
      base: 'かい',
      readings: ['かい'],
      ones: counterOnes('かい'),
      tens: 'じゅっかい',
      hundreds: 'かい'
    }
  ],
  [
    '階',
    {
      base: 'かい',
      readings: ['かい', 'がい'],
      ones: counterOnes('かい', { 3: 'さんがい' }),
      tens: 'じゅっかい',
      hundreds: 'かい'
    }
  ],
  [
    '本',
    {
      base: 'ほん',
      readings: ['ほん', 'ぽん', 'ぼん'],
      ones: counterOnes('ぽん', { 3: 'さんぼん' }),
      tens: 'じゅっぽん',
      hundreds: 'ぽん'
    }
  ],
  [
    '杯',
    {
      base: 'はい',
      readings: ['はい', 'ぱい', 'ばい'],
      ones: counterOnes('ぱい', { 3: 'さんばい' }),
      tens: 'じゅっぱい',
      hundreds: 'ぱい'
    }
  ],
  [
    '匹',
    {
      base: 'ひき',
      readings: ['ひき', 'ぴき', 'びき'],
      ones: counterOnes('ぴき', { 3: 'さんびき' }),
      tens: 'じゅっぴき',
      hundreds: 'ぴき'
    }
  ],
  [
    '泊',
    {
      base: 'はく',
      readings: ['はく', 'ぱく'],
      ones: counterOnes('ぱく', { 3: 'さんぱく', 4: 'よんぱく' }),
      tens: 'じゅっぱく',
      hundreds: 'ぱく'
    }
  ],
  [
    '冊',
    {
      base: 'さつ',
      readings: ['さつ'],
      ones: { 1: 'いっさつ', 8: 'はっさつ' },
      tens: 'じゅっさつ'
    }
  ],
  [
    '件',
    {
      base: 'けん',
      readings: ['けん'],
      ones: counterOnes('けん'),
      tens: 'じゅっけん',
      hundreds: 'けん'
    }
  ],
  [
    '個',
    {
      base: 'こ',
      readings: ['こ'],
      ones: counterOnes('こ'),
      tens: 'じゅっこ',
      hundreds: 'こ'
    }
  ],
  [
    '歳',
    {
      base: 'さい',
      readings: ['さい'],
      ones: { 1: 'いっさい', 8: 'はっさい' },
      tens: 'じゅっさい',
      whole: { 20: 'はたち' }
    }
  ],
  [
    '人',
    {
      base: 'にん',
      readings: ['にん'],
      ones: { 4: 'よにん' },
      whole: { 1: 'ひとり', 2: 'ふたり' }
    }
  ],
  [
    '日',
    {
      base: 'にち',
      readings: ['にち'],
      ones: { 4: 'よっか', 7: 'しちにち' },
      whole: {
        2: 'ふつか',
        3: 'みっか',
        4: 'よっか',
        5: 'いつか',
        6: 'むいか',
        7: 'なのか',
        8: 'ようか',
        9: 'ここのか',
        10: 'とおか',
        20: 'はつか'
      }
    }
  ],
  ['年', { base: 'ねん', readings: ['ねん'], ones: { 4: 'よねん' } }],
  [
    '月',
    {
      base: 'がつ',
      readings: ['がつ'],
      ones: { 4: 'しがつ', 7: 'しちがつ', 9: 'くがつ' }
    }
  ],
  ['円', { base: 'えん', readings: ['えん'], ones: { 4: 'よえん' } }],
  [
    '週間',
    {
      base: 'しゅうかん',
      readings: ['しゅうかん'],
      ones: { 1: 'いっしゅうかん', 8: 'はっしゅうかん' },
      tens: 'じゅっしゅうかん'
    }
  ]
])

/** The whole reading of a number with its counter, e.g. 30分 さんじゅっぷん. */
export const counterReading = (
  value: number,
  counter: Counter
): string | null => {
  const whole = counter.whole?.[value]
  if (whole !== undefined) return whole
  const ones = value % 10
  if (ones !== 0) {
    const head = value - ones === 0 ? '' : numberReading(value - ones)
    if (head === null) return null
    return head + (counter.ones?.[ones] ?? digitReading(ones) + counter.base)
  }
  if (value % 100 === 0) {
    const number = numberReading(value)
    if (number === null) return null
    if (!counter.hundreds) return number + counter.base
    // 100本 ひゃっぽん; 1000本 and up are left to the reviewer.
    return value % 1000 === 0
      ? null
      : `${number.slice(0, -1)}っ${counter.hundreds}`
  }
  const tensDigit = Math.floor(value / 10) % 10
  const rest = value - (value % 100)
  const head = rest === 0 ? '' : numberReading(rest)
  if (head === null) return null
  return (
    head +
    (tensDigit === 1 ? '' : digitReading(tensDigit)) +
    (counter.tens ?? `じゅう${counter.base}`)
  )
}

const toAsciiDigits = (digits: string): number =>
  Number(
    digits.replace(/[０-９]/gu, (char) =>
      String.fromCodePoint((char.codePointAt(0) ?? 0) - 0xfee0)
    )
  )

const COUNTER_NAMES = [...COUNTERS.keys()].join('|')
// Not part of a larger number (4,000円, 1.5時間) or an ordinal (第3日).
const NUMBER_START = String.raw`(?<![0-9０-９.,，．]|\{第\|だい\})`

/**
 * #1521 number standard (content, 2026-12-17): an Arabic number stays out of
 * the ruby and the counter's ruby holds the whole reading when the number
 * changes its sound (9{時|くじ}, 30{分|さんじゅっぷん}, 1{人|ひとり},
 * 6{日|むいか}), only the counter's reading when it does not (3{時|じ},
 * 15{分|ふん}, 1{日|にち}). A reading the table does not know stays.
 */
export const fixNumberCounters = (ruby: string): string =>
  ruby
    .replace(
      new RegExp(
        String.raw`${NUMBER_START}\{([0-9０-９]+)(${COUNTER_NAMES})\|([ぁ-ゖ]+)\}`,
        'gu'
      ),
      (match, digits: string, name: string, reading: string) => {
        const counter = COUNTERS.get(name)
        const number = numberReading(toAsciiDigits(digits))
        if (!counter || number === null) return match
        return `${digits}{${name}|${reading === number + counter.base ? counter.base : reading}}`
      }
    )
    .replace(
      new RegExp(
        String.raw`${NUMBER_START}([0-9０-９]+)\{(${COUNTER_NAMES})\|([ぁ-ゖ]+)\}`,
        'gu'
      ),
      (match, digits: string, name: string, reading: string) => {
        const counter = COUNTERS.get(name)
        const value = toAsciiDigits(digits)
        const number = numberReading(value)
        if (!counter || number === null) return match
        const whole = counterReading(value, counter)
        if (
          whole === null ||
          (!counter.readings.includes(reading) && reading !== whole)
        ) {
          return match
        }
        return `${digits}{${name}|${whole === number + counter.base ? counter.base : whole}}`
      }
    )

const KANJI_DIGITS: Readonly<Record<string, number>> = {
  〇: 0,
  一: 1,
  二: 2,
  三: 3,
  四: 4,
  五: 5,
  六: 6,
  七: 7,
  八: 8,
  九: 9
}
const KANJI_UNITS: Readonly<Record<string, number>> = {
  十: 10,
  百: 100,
  千: 1000
}

/** 1-9999 written in kanji (三百二十, 十) as a number; null otherwise. */
export const kanjiNumberValue = (kanji: string): number | null => {
  let total = 0
  let digit: number | null = null
  for (const char of kanji) {
    const unit = KANJI_UNITS[char]
    if (unit !== undefined) {
      total += (digit ?? 1) * unit
      digit = null
      continue
    }
    const value = KANJI_DIGITS[char]
    if (value === undefined || digit !== null) return null
    digit = value
  }
  total += digit ?? 0
  return total >= 1 && total <= 9999 ? total : null
}

const KANJI_NUMBER_RUBY = String.raw`\{[〇一二三四五六七八九十百千]+\|[ぁ-ゖ]+\}`
// Kanji number rubies (not part of a longer one or an ordinal: 第三日 stays
// さんにち) and the counter after them.
const KANJI_COUNTER_RUBY = String.raw`(?<!${KANJI_NUMBER_RUBY}|\{第\|だい\})((?:${KANJI_NUMBER_RUBY})+)\{(${COUNTER_NAMES})\|([ぁ-ゖ]+)\}`

// 二十分の一 (a twentieth) is a fraction, not minutes: it stays as it is. A
// fraction reads ぶん or has a number after の; 二十分の町 is minutes.
const isFraction = (name: string, reading: string, rest: string): boolean =>
  name === '分' &&
  (reading === 'ぶん' ||
    /^の\}?\{?[〇一二三四五六七八九十百千0-9０-９]/u.test(rest))

type KanjiCounter = {
  kanji: string
  name: string
  joined: string
  plain: string
  counter: Counter
  value: number
}

const readKanjiCounter = (
  numberRuby: string,
  name: string,
  reading: string
): KanjiCounter | null => {
  const parts = [...numberRuby.matchAll(/\{([^|]+)\|([^}]+)\}/gu)]
  const kanji = parts.map((part) => part[1]).join('')
  const value = kanjiNumberValue(kanji)
  const counter = COUNTERS.get(name)
  const number = value === null ? null : numberReading(value)
  if (!counter || value === null || number === null) return null
  // 一回り ひとまわり: not the counter.
  if (!counter.readings.includes(reading)) {
    return null
  }
  return {
    kanji,
    name,
    joined: parts.map((part) => part[2]).join('') + reading,
    plain: number + counter.base,
    counter,
    value
  }
}

/**
 * #1523 number standard for kanji numbers (content, 2026-12-17): a number
 * and its counter whose sound changes share one ruby ({九時|くじ},
 * {十分|じゅっぷん}, {一回|いっかい}); one that does not change stays split
 * ({五|ご}{時|じ}). Only the brackets move: the readings stay as they are.
 */
export const groupKanjiCounters = (ruby: string): string =>
  ruby.replace(
    new RegExp(KANJI_COUNTER_RUBY, 'gu'),
    (
      match,
      numberRuby: string,
      name: string,
      reading: string,
      offset: number,
      whole: string
    ) => {
      if (isFraction(name, reading, whole.slice(offset + match.length)))
        return match
      const found = readKanjiCounter(numberRuby, name, reading)
      return !found || found.joined === found.plain
        ? match
        : `{${found.kanji}${found.name}|${found.joined}}`
    }
  )

/**
 * The generator's side of #1523: a kanji number with its counter read digit
 * by digit (八回 はちかい) takes the whole reading the table gives (はっかい)
 * when the counter's reading is one the table knows.
 */
const fixKanjiCounterReadings = (ruby: string): string =>
  ruby.replace(
    new RegExp(KANJI_COUNTER_RUBY, 'gu'),
    (
      match,
      numberRuby: string,
      name: string,
      reading: string,
      offset: number,
      text: string
    ) => {
      if (isFraction(name, reading, text.slice(offset + match.length)))
        return match
      const found = readKanjiCounter(numberRuby, name, reading)
      // 十分 alone may be じゅうぶん (enough): the reviewer decides.
      if (
        !found ||
        found.joined !== found.plain ||
        !found.counter.readings.includes(reading) ||
        found.kanji + found.name === '十分'
      ) {
        return match
      }
      const whole = counterReading(found.value, found.counter)
      return whole === null || whole === found.plain
        ? match
        : `{${found.kanji}${found.name}|${whole}}`
    }
  )

/**
 * JLP-1006: words the analyzer reads as a person's name. A kanji quoted alone
 * in an explanation takes its on reading; the rest are the words the texts
 * mean (一日中畑で → 一日中 + 畑).
 */
const NAME_READINGS: ReadonlyMap<string, readonly [string, string]> = new Map([
  ['章', ['あきら', '{章|しょう}']],
  ['収', ['おさむ', '{収|しゅう}']],
  ['幸', ['みゆき', '{幸|こう}']],
  ['康', ['やすし', '{康|こう}']],
  ['環', ['たまき', '{環|かん}']],
  ['諭', ['さとし', '{諭|ゆ}']],
  ['一生', ['かずお', '{一生|いっしょう}']],
  ['上下', ['じょうか', '{上下|じょうげ}']],
  ['日前', ['ひくま', '{日|にち}{前|まえ}']],
  ['寛和', ['ひろかず', '{寛和|かんわ}']],
  // Only 一日中畑 in the texts; a real surname 中畑 would be wrong here.
  ['中畑', ['なかはた', '{中|じゅう}{畑|はたけ}']]
])

/** Applies the counter and reviewed readings to a draft ruby string. */
export const fixCounterReadings = (ruby: string): string => {
  const ruled = [
    ...COUNTER_READINGS,
    ...REVIEWED_READINGS,
    ...ROUND_FOUR_READINGS
  ].reduce(
    (current, [pattern, replacement]) => current.replace(pattern, replacement),
    ruby
  )
  return groupKanjiCounters(fixKanjiCounterReadings(fixNumberCounters(ruled)))
}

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
    const named = NAME_READINGS.get(token.surface)
    if (named && toHiragana(token.reading ?? '') === named[0]) {
      ruby += named[1]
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
