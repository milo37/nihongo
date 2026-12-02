import { toGradedFurigana } from '@app/practice/adapters/studyResultView'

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
