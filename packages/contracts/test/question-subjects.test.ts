import { describe, expect, it } from 'vitest'
import { questionSubjectsResponseSchema } from '../src/question/question-subjects.js'

describe('question subjects (JLP-1001)', () => {
  it('takes the subjects in the enum order', () => {
    for (const subjects of [
      [],
      ['VOCABULARY', 'GRAMMAR', 'READING'],
      ['VOCABULARY', 'GRAMMAR', 'READING', 'LISTENING'],
      ['READING']
    ])
      expect(questionSubjectsResponseSchema.parse({ subjects })).toEqual({
        subjects
      })
  })

  it('refuses another order, a repeat, an unknown subject or an extra field', () => {
    for (const value of [
      { subjects: ['GRAMMAR', 'VOCABULARY'] },
      { subjects: ['READING', 'READING'] },
      { subjects: ['KANJI'] },
      { subjects: ['VOCABULARY'], levels: ['N5'] },
      {}
    ])
      expect(questionSubjectsResponseSchema.safeParse(value).success).toBe(
        false
      )
  })
})
