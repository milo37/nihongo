import {
  hasGradedFurigana,
  paragraphRuby,
  toGradedFurigana
} from '@app/practice/session/passageFurigana'
import { passageParagraphs } from '@app/practice/session/passageParagraphs'

const rubyOf = (
  passage: string,
  segments: Array<{ start: number; length: number; reading: string }>
) =>
  passageParagraphs(passage).map((paragraph) =>
    paragraphRuby(paragraph, segments).map(
      ({ from, to, reading }) => `${paragraph.text.slice(from, to)}|${reading}`
    )
  )

describe('paragraphRuby (#1182)', () => {
  it('moves passage code points into each paragraph', () => {
    expect(
      rubyOf('四月に\n\n  花見。', [
        { start: 0, length: 2, reading: 'しがつ' },
        { start: 7, length: 2, reading: 'はなみ' }
      ])
    ).toEqual([['四月|しがつ'], ['花見|はなみ']])
  })

  it('counts a letter outside the BMP as one code point', () => {
    expect(
      rubyOf('𠮟る先生', [
        { start: 0, length: 1, reading: 'しか' },
        { start: 2, length: 2, reading: 'せんせい' }
      ])
    ).toEqual([['𠮟|しか', '先生|せんせい']])
  })

  it('keeps full-width digits and neighbouring groups apart', () => {
    expect(
      rubyOf('４月の三十日', [
        { start: 0, length: 2, reading: 'しがつ' },
        { start: 3, length: 1, reading: 'さん' },
        { start: 4, length: 1, reading: 'じゅう' },
        { start: 5, length: 1, reading: 'にち' }
      ])
    ).toEqual([['４月|しがつ', '三|さん', '十|じゅう', '日|にち']])
  })

  it('drops a group over a cut space, past the end or over the last one', () => {
    expect(
      rubyOf(' 雨。\n空', [
        { start: 0, length: 2, reading: 'あめ' },
        { start: 1, length: 1, reading: 'あめ' },
        { start: 1, length: 1, reading: 'あめ' },
        { start: 4, length: 3, reading: 'そら' },
        { start: 4, length: 1, reading: 'そら' }
      ])
    ).toEqual([['雨|あめ'], ['空|そら']])
  })
})

describe('toGradedFurigana (#1413)', () => {
  it('keys the API readings for the graded screens', () => {
    const reading = [{ start: 0, length: 2, reading: 'かいしゃ' }]
    expect(
      toGradedFurigana({
        questionTextFurigana: reading,
        options: [
          { id: 'a', textFurigana: reading },
          { id: 'b', textFurigana: [] },
          { id: 'c', textFurigana: null },
          { id: 'd' }
        ],
        explanationJaFurigana: null,
        explanationKoFurigana: reading
      })
    ).toEqual({
      question: reading,
      options: { a: reading },
      explanationJa: null,
      explanationKo: reading
    })
  })

  it('reads an older answer without the fields as no readings', () => {
    expect(toGradedFurigana({ options: [{ id: 'a' }] })).toEqual({
      question: null,
      options: {},
      explanationJa: null,
      explanationKo: null
    })
  })
})

describe('hasGradedFurigana (QA #1433)', () => {
  const hon = [{ start: 2, length: 1, reading: 'ほん' }]
  const furigana = {
    question: null,
    options: { o3: hon },
    explanationJa: hon,
    explanationKo: null
  }

  it('ignores readings on an option or explanation the screen hides', () => {
    // Result: only my answer and the correct answer; a Korean explanation.
    expect(hasGradedFurigana(furigana, ['o1', 'o2'], false)).toBe(false)
    expect(hasGradedFurigana(furigana, [null, 'o3'], false)).toBe(true)
    expect(hasGradedFurigana(furigana, [], true)).toBe(true)
  })
})
