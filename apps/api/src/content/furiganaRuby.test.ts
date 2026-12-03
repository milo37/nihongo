import { describe, expect, it } from 'vitest'
import {
  fixCounterReadings,
  draftRuby,
  kanjiWithoutReading,
  parseRuby,
  toHiragana
} from './furiganaRuby.js'

describe('furigana ruby (#1182)', () => {
  it('puts each reading on its word and leaves kana plain', () => {
    const ruby = draftRuby('駅の前に図書館があります。', [
      { surface: '駅', reading: 'エキ' },
      { surface: 'の', reading: 'ノ' },
      { surface: '前', reading: 'マエ' },
      { surface: 'に', reading: 'ニ' },
      { surface: '図書館', reading: 'トショカン' },
      { surface: 'が', reading: 'ガ' },
      { surface: 'あり', reading: 'アリ' },
      { surface: 'ます', reading: 'マス' },
      { surface: '。', reading: '。' }
    ])

    expect(ruby).toBe('{駅|えき}の{前|まえ}に{図書館|としょかん}があります。')
    expect(parseRuby(ruby)).toEqual({
      text: '駅の前に図書館があります。',
      segments: [
        { start: 0, length: 1, reading: 'えき' },
        { start: 2, length: 1, reading: 'まえ' },
        { start: 4, length: 3, reading: 'としょかん' }
      ]
    })
  })

  it('splits a reading over the kanji runs around okurigana', () => {
    expect(
      draftRuby('取り扱い', [{ surface: '取り扱い', reading: 'トリアツカイ' }])
    ).toBe('{取|と}り{扱|あつか}い')
  })

  it('keeps skipped spaces and leaves a kanji without reading plain', () => {
    const ruby = draftRuby('きょうは 雨 㐂', [
      { surface: 'きょう', reading: 'キョウ' },
      { surface: 'は', reading: 'ハ' },
      { surface: '雨', reading: 'アメ' },
      { surface: '㐂' }
    ])

    expect(ruby).toBe('きょうは {雨|あめ} 㐂')
    expect(kanjiWithoutReading(ruby)).toEqual(['㐂'])
  })

  it('rejects tokens out of order and text holding ruby marks', () => {
    expect(() =>
      draftRuby('雨', [{ surface: '雪', reading: 'ユキ' }])
    ).toThrow()
    expect(() => draftRuby('{雨}', [])).toThrow()
  })

  it('rejects a reading that is not hiragana or a base without kanji', () => {
    expect(() => parseRuby('{雨|アメ}')).toThrow()
    expect(() => parseRuby('{あめ|あめ}')).toThrow()
    expect(() => parseRuby('雨|あめ}')).toThrow()
    // A ruby group never spans a line break or a space (#1182 FE).
    expect(() => parseRuby('{雨\n雪|あめゆき}')).toThrow()
    expect(() => parseRuby('{雨 雪|あめゆき}')).toThrow()
  })

  it('converts katakana readings to hiragana', () => {
    expect(toHiragana('トショカン')).toBe('としょかん')
  })

  it('reads counters as reviewers corrected them (#1405)', () => {
    const cases: ReadonlyArray<readonly [string, string]> = [
      ['{四|よん}{時|じ}に', '{四|よ}{時|じ}に'],
      ['{九|きゅう}{時|じ}から', '{九|く}{時|じ}から'],
      ['{七|なな}{時半|じはん}', '{七|しち}{時半|じはん}'],
      ['{四|よん}{人|にん}で', '{四|よ}{人|にん}で'],
      ['{一|いち}{人|にん}で', '{一人|ひとり}で'],
      ['{二|に}{人|にん}は', '{二人|ふたり}は'],
      ['{二|に}{十|じゅう}{分|ふん}', '{二|に}{十|じゅっ}{分|ぷん}'],
      ['{一|いち}しゅうかん', '{一|いっ}しゅうかん'],
      ['{一|いち}か{月|げつ}', '{一|いっ}か{月|げつ}'],
      ['{一|いち}こ', '{一|いっ}こ'],
      ['{十|じゅう}こ', '{十|じゅっ}こ'],
      ['{六|ろく}こ', '{六|ろっ}こ'],
      ['{四|よん}{年生|ねんせい}', '{四|よ}{年生|ねんせい}'],
      ['{何|なに}{曜日|ようび}', '{何|なん}{曜日|ようび}'],
      ['{十|じゅう}{七|なな}{日|にち}', '{十|じゅう}{七|しち}{日|にち}'],
      ['その{日|にち}', 'その{日|ひ}'],
      ['{五月|ごがつ}{一|いち}{日|にち}', '{五月|ごがつ}{一日|ついたち}'],
      ['{毎月|まいつき} {一|いち}{日|にち}', '{毎月|まいつき} {一日|ついたち}']
    ]
    for (const [draft, fixed] of cases) {
      expect(fixCounterReadings(draft), draft).toBe(fixed)
    }
  })

  it('leaves readings the counters do not cover', () => {
    for (const ruby of [
      '{十|じゅう}{一|いち}{人|にん}',
      '{十分|じゅうぶん}です',
      '{日|にち}よう{日|び}',
      '{一|いち}{日|にち}に',
      '{四|よん}{月|がつ}'
    ]) {
      expect(fixCounterReadings(ruby), ruby).toBe(ruby)
    }
    expect(
      draftRuby('四時に', [
        { surface: '四', reading: 'ヨン' },
        { surface: '時', reading: 'ジ' },
        { surface: 'に', reading: 'ニ' }
      ])
    ).toBe('{四|よ}{時|じ}に')
  })
})

describe('JLP-1006 reviewed N3-N1 readings', () => {
  it.each([
    ['{十分|じゅうぶん}ほど{待|ま}つ', '{十|じゅっ}{分|ぷん}ほど{待|ま}つ'],
    ['{十分|じゅうぶん}{前|まえ}に', '{十|じゅっ}{分|ぷん}{前|まえ}に'],
    ['{十|じゅう}{分|ふん}{遅|おく}れる', '{十|じゅっ}{分|ぷん}{遅|おく}れる'],
    ['{十|じゅう}{分|ふん}{楽|たの}しめる', '{十分|じゅうぶん}{楽|たの}しめる'],
    ['{後|のち}で', '{後|あと}で'],
    ['すぐ{後|のち}', 'すぐ{後|あと}'],
    ['{後|ご}に{話|はな}す', '{後|あと}に{話|はな}す'],
    ['67{歳|とし}の{人|ひと}', '67{歳|さい}の{人|ひと}'],
    ['{三|さん}{人|ひと}', '{三|さん}{人|にん}'],
    ['5{年|とし}', '5{年|ねん}'],
    ['{三|さん}{名|な}', '{三|さん}{名|めい}'],
    ['1{人|ひと}500{円|えん}', '{1人|ひとり}500{円|えん}'],
    ['10{月|つき}1{日|にち}', '10{月|がつ}{1日|ついたち}'],
    ['{二|に}{十|じゅう}{歳|さい}', '{二十歳|はたち}'],
    ['{一|いち}{通|とお}り', '{一|ひと}{通|とお}り'],
    ['{洗濯|せんたく}{物|ぶつ}', '{洗濯|せんたく}{物|もの}'],
    ['{午前|ごぜん}{中|なか}', '{午前|ごぜん}{中|ちゅう}'],
    ['{一|いち}{日|にち}{中|ちゅう}', '{一|いち}{日|にち}{中|じゅう}'],
    ['{辞書|じしょ}{形|がた}', '{辞書|じしょ}{形|けい}'],
    ['{今日|きょう}{中|ちゅう}に', '{今日|きょう}{中|じゅう}に'],
    ['{日|にち}{中|ちゅう}は', '{日中|にっちゅう}は'],
    ['{二|に}{十|じゅう}{日|にち}', '{二十日|はつか}'],
    [
      '{七月|しちがつ} {二|に}{十|じゅう}{日|にち}',
      '{七月|しちがつ} {二十日|はつか}'
    ],
    ['{一|いち}{年|ねん}{中|ちゅう}', '{一|いち}{年|ねん}{中|じゅう}'],
    ['{二|に}{人|ひと}で', '{二人|ふたり}で'],
    ['{三|さん}{日|にち}{前|まえ}', '{三日|みっか}{前|まえ}'],
    ['3{日|にち}{前|まえ}', '{3日|みっか}{前|まえ}'],
    ['{十|じゅう}{日|にち}', '{十日|とおか}'],
    ['ます{形|がた}', 'ます{形|けい}'],
    ['「て{形|かたち}」', '「て{形|けい}」'],
    ['{参加|さんか}する{方|ほう}は', '{参加|さんか}する{方|かた}は'],
    ['{以上|いじょう}の{方|ほう}は', '{以上|いじょう}の{方|かた}は'],
    ['{初|はじ}めての{方|ほう}は', '{初|はじ}めての{方|かた}は']
  ])('corrects %s', (draft, reviewed) => {
    expect(fixCounterReadings(draft)).toBe(reviewed)
  })

  it.each([
    '{十分|じゅうぶん}に{休|やす}む',
    '{二|に}{十|じゅっ}{分|ぷん}',
    '{後|のち}ほど',
    '{三|さん}{年|ねん}{後|ご}に',
    '{締|し}め{切|き}り{後|ご}の',
    '{閉店|へいてん}{後|ご}に',
    '{締|し}め{切|き}り{後|ご}に',
    '{電車|でんしゃ}の{方|ほう}が{速|はや}い',
    '{寝|ね}る{方|ほう}がいい',
    '{声|こえ}がする{方|ほう}へ',
    '{会|かい}が{行|おこな}った',
    '{似|に}た{形|かたち}',
    'ますをとった{形|かたち}',
    'まちがった{形|かたち}',
    'という{形|かたち}',
    '{一年中|いちねんじゅう}',
    '{百|ひゃく}{二|に}{十|じゅう}{日|にち}',
    '{千|せん}{二|に}{十|じゅう}{日|にち}',
    '{第|だい}{二|に}{十|じゅう}{日|にち}',
    '{十|じゅう}{分|ふん}に{一|いっ}{本|ぽん}',
    '{日|ひ}の{当|あ}たっている{方|ほう}に',
    '{二|に}{十|じゅう}{三|さん}{日|にち}',
    '13{日|にち}',
    '{第|だい}{三|さん}{日|にち}',
    '{第|だい}3{日|にち}',
    '{来日|らいにち}{中|ちゅう}です',
    '{日中|にっちゅう}{関係|かんけい}',
    '{形|かたち}がいい',
    '1か{月|げつ}'
  ])('keeps %s', (ruby) => {
    expect(fixCounterReadings(ruby)).toBe(ruby)
  })

  it('reads a name-like word as the word the text means', () => {
    expect(
      draftRuby('「章」と一日中畑', [
        { surface: '「', reading: '「' },
        { surface: '章', reading: 'アキラ' },
        { surface: '」', reading: '」' },
        { surface: 'と', reading: 'ト' },
        { surface: '一日', reading: 'イチニチ' },
        { surface: '中畑', reading: 'ナカハタ' }
      ])
    ).toBe('「{章|しょう}」と{一日|いちにち}{中|じゅう}{畑|はたけ}')
  })
})
