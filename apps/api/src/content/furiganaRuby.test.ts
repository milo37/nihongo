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
