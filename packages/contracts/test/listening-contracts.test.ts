import { describe, expect, it } from 'vitest'
import { adminQuestionContentInputSchema } from '../src/admin/content-future.js'
import { updateQuestionVersionRequestSchema } from '../src/admin/content-commands.js'
import { publicPracticeQuestionSchema } from '../src/question/get-question.js'
import {
  allowsNoQuestionText,
  listeningScriptSchema,
  questionOptionCount
} from '../src/question/listening.js'

// #1368: hive sample L-S1 (N5 quick response) in the agreed import shape.
const quickResponse = {
  level: 'N5',
  subject: 'LISTENING',
  questionType: 'QUICK_RESPONSE',
  difficulty: 'EASY',
  questionText: null,
  script: [
    { speaker: 'F', text: 'すみません、この いすに すわっても いいですか。' }
  ],
  explanationKo: '핵심: 「すわっても いいですか」\n허락을 묻는 말입니다.',
  explanationJa: 'ポイント：「すわっても いいですか」\nきいて います。',
  tagNames: ['listening.quick-response'],
  options: [
    { clientOptionKey: 'option-1', text: 'はい、どうぞ。' },
    { clientOptionKey: 'option-2', text: 'いいえ、すわりません。' },
    { clientOptionKey: 'option-3', text: 'はい、すわって います。' }
  ],
  correctOptionKey: 'option-1'
}

const pointComprehension = {
  ...quickResponse,
  level: 'N3',
  questionType: 'POINT_COMPREHENSION',
  questionText: '男の人はどうして引っ越すことにしましたか。',
  tagNames: ['listening.point'],
  options: [
    ...quickResponse.options,
    { clientOptionKey: 'option-4', text: '公園の近くに住みたいから' }
  ]
}

const issuesOf = (value: unknown): string[] => {
  const parsed = adminQuestionContentInputSchema.safeParse(value)
  return parsed.success
    ? []
    : parsed.error.issues.map((issue) => issue.path.join('.'))
}

describe('listening contracts (#1368)', () => {
  it('reads the option count and question text rule from the type', () => {
    expect(questionOptionCount('QUICK_RESPONSE')).toBe(3)
    expect(questionOptionCount('POINT_COMPREHENSION')).toBe(4)
    expect(questionOptionCount('KANJI_READING')).toBe(4)
    expect(allowsNoQuestionText('QUICK_RESPONSE')).toBe(true)
    expect(allowsNoQuestionText('SUMMARY_COMPREHENSION')).toBe(false)
  })

  it('takes the agreed import content without a passage key', () => {
    const parsed = adminQuestionContentInputSchema.parse(quickResponse)
    expect(parsed.questionText).toBe('')
    expect(parsed.passage).toBeNull()
    expect(parsed.script).toEqual(quickResponse.script)
    expect(issuesOf(pointComprehension)).toEqual([])
  })

  it('refuses listening content outside its rules', () => {
    expect(
      issuesOf({ ...quickResponse, options: pointComprehension.options })
    ).toContain('options')
    expect(
      issuesOf({
        ...pointComprehension,
        options: quickResponse.options
      })
    ).toContain('options')
    expect(issuesOf({ ...pointComprehension, questionText: null })).toContain(
      'questionText'
    )
    expect(issuesOf({ ...pointComprehension, level: 'N5' })).toContain(
      'questionType'
    )
    expect(issuesOf({ ...quickResponse, script: null })).toContain('script')
    expect(issuesOf({ ...quickResponse, passage: 'ある日のこと。' })).toContain(
      'passage'
    )
  })

  it('refuses a script outside listening and a malformed script', () => {
    expect(
      issuesOf({
        ...pointComprehension,
        subject: 'GRAMMAR',
        questionType: 'GRAMMAR_SELECT',
        level: 'N5'
      })
    ).toContain('script')
    for (const script of [
      [],
      [{ speaker: 'X', text: 'はい' }],
      [{ speaker: 'M', text: 'はい', note: 'x' }],
      [{ speaker: 'M', text: ' ' }]
    ]) {
      expect(listeningScriptSchema.safeParse(script).success).toBe(false)
    }
  })

  it('sends a quick response question with three options and no text', () => {
    const question = {
      id: '018f6b7a-1f4b-7d5e-8a91-4c27df9c10a1',
      questionVersionId: '018f6b7a-1f4b-7d5e-8a91-4c27df9c10a2',
      level: 'N5',
      subject: 'LISTENING',
      questionType: 'QUICK_RESPONSE',
      passage: null,
      questionText: '',
      options: ['はい', 'いいえ', 'まだです'].map((text, index) => ({
        id: `018f6b7a-1f4b-7d5e-8a91-4c27df9c10b${index}`,
        label: String(index + 1),
        text
      })),
      difficulty: 'EASY',
      tags: [{ id: '018f6b7a-1f4b-7d5e-8a91-4c27df9c10c1', label: '즉시응답' }]
    }
    expect(publicPracticeQuestionSchema.safeParse(question).success).toBe(true)
    expect(
      publicPracticeQuestionSchema.safeParse({
        ...question,
        subject: 'VOCABULARY',
        questionType: 'KANJI_READING'
      }).success
    ).toBe(false)
  })

  it('lets an edit carry the null script the create schema adds', () => {
    const edit = {
      level: 'N3',
      subject: 'READING',
      questionType: 'SHORT_READING',
      difficulty: 'NORMAL',
      questionText: '筆者の考えはどれですか。',
      passage: '雨の日は家で本を読む。',
      explanationKo: '핵심: 「本を読む」\n본문 그대로입니다.',
      explanationJa: 'ポイント：「本を読む」\n本文のとおりです。',
      tagNames: ['reading.opinion'],
      options: ['あ', 'い', 'う', 'え'].map((text, index) => ({
        id: `00000000-0000-4000-8000-00000000000${index + 1}`,
        ordinal: index + 1,
        text
      })),
      correctOptionId: '00000000-0000-4000-8000-000000000001',
      expectedRowVersion: 1
    }
    const parsed = updateQuestionVersionRequestSchema.safeParse(edit)
    expect(parsed.success ? [] : parsed.error.issues).toEqual([])
    expect(
      updateQuestionVersionRequestSchema.safeParse({ ...edit, script: null })
        .success
    ).toBe(true)
    expect(
      updateQuestionVersionRequestSchema.safeParse({
        ...edit,
        script: [{ speaker: 'M', text: 'はい' }]
      }).success
    ).toBe(false)
  })
})
