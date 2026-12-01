import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { toReviewedReadings, withReviewedReadings } from './reviewedFurigana.js'

const md5 = (text: string) =>
  createHash('md5').update(text, 'utf8').digest('hex')
const reviewed = (text: string, segments: unknown) => ({
  origin: 'REVIEWED',
  textMd5: md5(text),
  segments
})
const EKI = [{ start: 0, length: 1, reading: 'えき' }]

describe('#1413 reviewed readings after the answer', () => {
  it('글마다 검수본·같은 글자일 때만 읽기를 주고, 아니면 null이다', () => {
    const row = (
      target: string,
      key: { questionVersionId?: string; questionOptionId?: string },
      value: ReturnType<typeof reviewed>
    ) => ({
      target,
      questionVersionId: key.questionVersionId ?? null,
      questionOptionId: key.questionOptionId ?? null,
      ...value
    })
    const readings = toReviewedReadings(
      {
        id: 'v-1',
        questionText: '駅はどこ',
        explanationJa: '駅です',
        explanationKo: '駅은 えき'
      },
      [
        { id: 'o-1', text: '駅' },
        { id: 'o-2', text: '駅' },
        { id: 'o-3', text: 'えき' }
      ],
      [
        row(
          'QUESTION_TEXT',
          { questionVersionId: 'v-1' },
          reviewed('駅はどこ', EKI)
        ),
        // Another version's row is not this one's.
        row(
          'EXPLANATION_JA',
          { questionVersionId: 'v-2' },
          reviewed('駅です', EKI)
        ),
        row(
          'EXPLANATION_KO',
          { questionVersionId: 'v-1' },
          reviewed('駅은 えき', EKI)
        ),
        row('OPTION', { questionOptionId: 'o-1' }, reviewed('駅', EKI)),
        // An automatic draft is never shown.
        row(
          'OPTION',
          { questionOptionId: 'o-2' },
          {
            ...reviewed('駅', EKI),
            origin: 'AUTO'
          }
        )
      ]
    )
    expect(readings.questionTextFurigana).toEqual(EKI)
    expect(readings.explanationJaFurigana).toBeNull()
    expect(readings.explanationKoFurigana).toEqual(EKI)
    expect([...readings.optionFurigana]).toEqual([
      ['o-1', EKI],
      ['o-2', null],
      ['o-3', null]
    ])

    const question = {
      id: 'q',
      options: [
        { id: 'o-1', label: '1', text: '駅' },
        { id: 'o-3', label: '2', text: 'えき' }
      ]
    }
    // #1413 QA: every target hides a draft or a row made for another text.
    const hidden = toReviewedReadings(
      {
        id: 'v-1',
        questionText: '駅はどこ',
        explanationJa: null,
        explanationKo: '駅은 えき'
      },
      [],
      [
        row(
          'QUESTION_TEXT',
          { questionVersionId: 'v-1' },
          reviewed('駅はどこですか', EKI)
        ),
        row(
          'EXPLANATION_KO',
          { questionVersionId: 'v-1' },
          { ...reviewed('駅은 えき', EKI), origin: 'AUTO' }
        )
      ]
    )
    expect(hidden.questionTextFurigana).toBeNull()
    expect(hidden.explanationJaFurigana).toBeNull()
    expect(hidden.explanationKoFurigana).toBeNull()

    expect(withReviewedReadings(question, undefined)).toBe(question)
    expect(withReviewedReadings(question, readings)).toEqual({
      id: 'q',
      questionTextFurigana: EKI,
      options: [
        { id: 'o-1', label: '1', text: '駅', textFurigana: EKI },
        { id: 'o-3', label: '2', text: 'えき', textFurigana: null }
      ],
      explanationJaFurigana: null,
      explanationKoFurigana: EKI
    })
  })
})
