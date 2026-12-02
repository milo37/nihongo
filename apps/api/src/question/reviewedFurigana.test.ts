import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import {
  toPreviewFurigana,
  toReviewedReadings,
  withReviewedReadings
} from './reviewedFurigana.js'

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

describe('JLP-1006 list preview readings', () => {
  const text = '駅前の銀行で働く'
  const segments = [
    { start: 0, length: 2, reading: 'えきまえ' },
    { start: 3, length: 2, reading: 'ぎんこう' },
    { start: 6, length: 1, reading: 'はたら' }
  ]
  const row = reviewed(text, segments)

  it('미리보기가 글 전체면 모든 읽기를 준다', () => {
    expect(toPreviewFurigana(text, text, row)).toEqual(segments)
  })

  it('잘린 미리보기는 보이는 글자 안에 다 들어간 읽기만 준다', () => {
    // Shows 駅前の銀 + "...": 銀行 crosses the cut, so only 駅前 stays.
    expect(toPreviewFurigana(text, '駅前の銀...', row)).toEqual([segments[0]])
    expect(toPreviewFurigana(text, '駅前の銀行で...', row)).toEqual(
      segments.slice(0, 2)
    )
  })

  it('다른 글(청해 대사)·검수본 없음·글자 다름·안에 든 읽기 없음은 null이다', () => {
    expect(toPreviewFurigana('', 'A: こんにちは', row)).toBeNull()
    expect(toPreviewFurigana(text, text, null)).toBeNull()
    expect(toPreviewFurigana(text, text, { ...row, origin: 'AUTO' })).toBeNull()
    expect(toPreviewFurigana(text, text, reviewed('駅前', EKI))).toBeNull()
    expect(toPreviewFurigana(text, '駅...', row)).toBeNull()
  })

  it('고쳐도 원본 읽기 배열을 바꾸지 않는다', () => {
    const preview = toPreviewFurigana(text, text, row)!
    preview[0]!.reading = 'x'
    expect(segments[0]!.reading).toBe('えきまえ')
  })
})
