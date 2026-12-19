import type { FuriganaSegment } from '@nihongo/contracts/question/get-question'

// #1182 mock: reviewed readings for a few passages; every other passage
// has none, which shows the switch disabled. Each pair is found in order.
const READINGS: ReadonlyArray<
  readonly [string, ReadonlyArray<readonly [string, string]>]
> = [
  [
    '田中さんへ。今日は 五時まで 仕事を します。六時に 駅の 前で 会いましょう。山田',
    [
      ['田中', 'たなか'],
      ['今日', 'きょう'],
      ['五時', 'ごじ'],
      ['仕事', 'しごと'],
      ['六時', 'ろくじ'],
      ['駅', 'えき'],
      ['前', 'まえ'],
      ['会', 'あ'],
      ['山田', 'やまだ']
    ]
  ],
  [
    '図書館の お知らせ\n本を 返す 場所\n図書館が 開いている とき：一階の カウンター\n図書館が 閉まっている とき：入り口の 横の 箱\nCDは 箱に 入れないで ください。カウンターで 返して ください。',
    [
      ['図書館', 'としょかん'],
      ['知', 'し'],
      ['本', 'ほん'],
      ['返', 'かえ'],
      ['場所', 'ばしょ'],
      ['図書館', 'としょかん'],
      ['開', 'あ'],
      ['一階', 'いっかい'],
      ['図書館', 'としょかん'],
      ['閉', 'し'],
      ['入', 'い'],
      ['口', 'ぐち'],
      ['横', 'よこ'],
      ['箱', 'はこ'],
      ['箱', 'はこ'],
      ['入', 'い'],
      ['返', 'かえ']
    ]
  ],
  [
    'わたしは 先月から 自転車で 会社へ 通っています。電車より 少し 時間が かかりますが、朝の 運動になるので 気に入っています。雨の 日だけは 電車に 乗ります。',
    [
      ['先月', 'せんげつ'],
      ['自転車', 'じてんしゃ'],
      ['会社', 'かいしゃ'],
      ['通', 'かよ'],
      ['電車', 'でんしゃ'],
      ['少', 'すこ'],
      ['時間', 'じかん'],
      ['朝', 'あさ'],
      ['運動', 'うんどう'],
      ['気', 'き'],
      ['入', 'い'],
      ['雨', 'あめ'],
      ['日', 'ひ'],
      ['電車', 'でんしゃ'],
      ['乗', 'の']
    ]
  ]
]

const toSegments = (
  passage: string,
  pairs: ReadonlyArray<readonly [string, string]>
): FuriganaSegment[] => {
  let at = 0
  return pairs.map(([base, reading]) => {
    const index = passage.indexOf(base, at)
    at = index + base.length
    return {
      start: Array.from(passage.slice(0, index)).length,
      length: Array.from(base).length,
      reading
    }
  })
}

const BY_PASSAGE = new Map(
  READINGS.map(([passage, pairs]) => [passage, toSegments(passage, pairs)])
)

export const mockPassageFurigana = (
  passage: string | null
): FuriganaSegment[] | null => (passage && BY_PASSAGE.get(passage)) || null

/** #1183 mock: the passages with reviewed readings (only these get audio). */
export const mockFuriganaPassages = (): string[] => [...BY_PASSAGE.keys()]

// #1413 mock: readings for any graded text (question, option, explanation),
// found by word. Only whole kanji words, longest first, so a word inside a
// longer one is not read twice; a text with none of them gets null.
const WORDS: ReadonlyArray<readonly [string, string]> = (
  [
    ['自転車', 'じてんしゃ'],
    ['図書館', 'としょかん'],
    ['会社', 'かいしゃ'],
    ['電車', 'でんしゃ'],
    ['時間', 'じかん'],
    ['運動', 'うんどう'],
    ['先月', 'せんげつ'],
    ['仕事', 'しごと'],
    ['場所', 'ばしょ'],
    ['今日', 'きょう'],
    ['毎朝', 'まいあさ'],
    ['学校', 'がっこう'],
    ['先生', 'せんせい'],
    ['友達', 'ともだち'],
    ['日本語', 'にほんご'],
    ['勉強', 'べんきょう'],
    ['理由', 'りゆう'],
    ['質問', 'しつもん'],
    ['意味', 'いみ'],
    ['文章', 'ぶんしょう'],
    ['漢字', 'かんじ'],
    ['母', 'はは'],
    ['出', 'で'],
    ['言', 'い'],
    ['今', 'いま'],
    ['答', 'こた'],
    ['近', 'ちか'],
    ['書', 'か'],
    ['使', 'つか'],
    ['正', 'ただ'],
    ['本', 'ほん'],
    ['上', 'うえ'],
    ['川', 'かわ'],
    ['読', 'よ'],
    ['方', 'かた'],
    ['駅', 'えき'],
    ['朝', 'あさ'],
    ['雨', 'あめ'],
    ['箱', 'はこ']
  ] as const satisfies ReadonlyArray<readonly [string, string]>
).toSorted(([a], [b]) => b.length - a.length)

export const mockTextFurigana = (
  text: string | null | undefined
): FuriganaSegment[] | null => {
  if (!text) return null
  const segments: FuriganaSegment[] = []
  const points = Array.from(text)
  for (let at = 0; at < points.length;) {
    const rest = points.slice(at).join('')
    const word = WORDS.find(([base]) => rest.startsWith(base))
    if (word) {
      const length = Array.from(word[0]).length
      segments.push({ start: at, length, reading: word[1] })
      at += length
    } else at += 1
  }
  return segments.length ? segments : null
}

/**
 * JLP-1019 mock: the dialogue's readings, one list per line (an empty list
 * for a line without readings); null when no line has any.
 */
export const mockScriptFurigana = (
  script: unknown
): FuriganaSegment[][] | null | undefined => {
  if (!Array.isArray(script)) return script === undefined ? undefined : null
  const lines = (script as ReadonlyArray<{ readonly text: string }>).map(
    (line) => mockTextFurigana(line.text) ?? []
  )
  return lines.some((line) => line.length) ? lines : null
}

/**
 * #1413 mock: a graded question with its readings added, keys in the order
 * the reviewed-question schema gives them (readings before the answer). The
 * result write and the result read both use this, so the two copies stay
 * equal when the mock compares them as JSON.
 */
export const withMockGradedFurigana = <
  Q extends {
    readonly questionText: string
    readonly options: ReadonlyArray<{ readonly text: string }>
    readonly correctOptionId: string
    readonly explanationKo: string
    readonly explanationJa: string | null
    readonly listeningScript?: unknown
  }
>({
  correctOptionId,
  explanationKo,
  explanationJa,
  listeningScript,
  ...question
}: Q): Q =>
  ({
    ...question,
    options: question.options.map((option) => ({
      ...option,
      textFurigana: mockTextFurigana(option.text)
    })),
    questionTextFurigana: mockTextFurigana(question.questionText),
    explanationJaFurigana: mockTextFurigana(explanationJa),
    explanationKoFurigana: mockTextFurigana(explanationKo),
    correctOptionId,
    explanationKo,
    explanationJa,
    listeningScript,
    ...(listeningScript === undefined
      ? {}
      : { listeningScriptFurigana: mockScriptFurigana(listeningScript) })
  }) as unknown as Q
