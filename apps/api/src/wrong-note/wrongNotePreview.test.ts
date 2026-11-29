import { describe, expect, it } from 'vitest'
import { createWrongNoteQuestionPreview } from './wrongNoteMapper.js'

describe('wrong note list line (#1368)', () => {
  it('keeps the question text when there is one', () => {
    expect(
      createWrongNoteQuestionPreview('「川」の読み方はどれですか。', [
        { speaker: 'M', text: '使わない行' }
      ])
    ).toBe('「川」の読み方はどれですか。')
  })

  it('takes the first dialogue line of a question without text', () => {
    expect(
      createWrongNoteQuestionPreview('', [
        { speaker: 'M', text: 'すみません、駅はどこですか。' },
        { speaker: 'F', text: 'あちらです。' }
      ])
    ).toBe('すみません、駅はどこですか。')
    expect(
      createWrongNoteQuestionPreview('', [
        { speaker: 'N', text: 'あ'.repeat(200) }
      ])
    ).toBe(`${'あ'.repeat(157)}...`)
  })

  it('leaves an empty text without a readable dialogue as it is', () => {
    expect(createWrongNoteQuestionPreview('', null)).toBe('')
    expect(createWrongNoteQuestionPreview('', [])).toBe('')
  })
})
