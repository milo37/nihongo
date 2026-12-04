import { describe, expect, it } from 'vitest'
import {
  adminAuditEnvironmentSchema,
  adminPassageGroupSchema,
  isApplicableQuestionContentType,
  listAdminAuditLogQuerySchema
} from './content-read.js'

describe('Admin read transport', () => {
  it('accepts the canonical production audit environment', () => {
    expect(adminAuditEnvironmentSchema.options).toEqual([
      'TEST',
      'DEVELOPMENT',
      'PRODUCTION'
    ])
    expect(
      listAdminAuditLogQuerySchema.parse({ environment: 'PRODUCTION' })
    ).toEqual({ environment: 'PRODUCTION', limit: 20 })
  })

  it('pairs an open version with its status in a passage group (#1196)', () => {
    const question = {
      questionId: '00000000-0000-4000-8000-000000000001',
      questionRowVersion: 2,
      passageOrder: 1,
      level: 'N5',
      questionType: 'SHORT_READING',
      questionTextPreview: '本文の内容に合うものを選んでください。',
      openVersionId: '00000000-0000-4000-8000-000000000002',
      openVersionStatus: 'DRAFT'
    }
    const group = {
      passageId: '00000000-0000-4000-8000-000000000003',
      questions: [question],
      editing: false
    }
    expect(adminPassageGroupSchema.parse(group)).toEqual(group)
    for (const changed of [
      { openVersionStatus: null },
      { openVersionId: null },
      { openVersionStatus: 'PUBLISHED' }
    ])
      expect(
        adminPassageGroupSchema.safeParse({
          ...group,
          questions: [{ ...question, ...changed }]
        }).success
      ).toBe(false)
  })
})

describe('JLP-1018 reading round 4 types', () => {
  // Matches "QuestionVersion_content_type_check" after
  // 20261207090000_reading_round4_types.
  const READING = {
    N5: ['SHORT_READING', 'MEDIUM_READING', 'INFO_RETRIEVAL'],
    N4: ['SHORT_READING', 'MEDIUM_READING', 'INFO_RETRIEVAL'],
    N3: ['SHORT_READING', 'MEDIUM_READING', 'LONG_READING', 'INFO_RETRIEVAL'],
    N2: [
      'SHORT_READING',
      'MEDIUM_READING',
      'LONG_READING',
      'INTEGRATED_COMPREHENSION',
      'INFO_RETRIEVAL'
    ],
    N1: [
      'SHORT_READING',
      'MEDIUM_READING',
      'LONG_READING',
      'INTEGRATED_COMPREHENSION',
      'INFO_RETRIEVAL'
    ]
  } as const
  const CANDIDATES = [
    'SHORT_READING',
    'MEDIUM_READING',
    'LONG_READING',
    'INFO_RETRIEVAL',
    'INTEGRATED_COMPREHENSION',
    'TASK_COMPREHENSION',
    'GRAMMAR_SELECT'
  ] as const

  it('독해는 급수별 새 유형표만 받는다', () => {
    for (const [level, allowed] of Object.entries(READING)) {
      for (const type of CANDIDATES) {
        expect(
          isApplicableQuestionContentType(
            level as keyof typeof READING,
            'READING',
            type
          ),
          `${level} ${type}`
        ).toBe((allowed as readonly string[]).includes(type))
      }
    }
  })

  it('청해 통합이해는 그대로 N2·N1만이다', () => {
    expect(
      isApplicableQuestionContentType(
        'N3',
        'LISTENING',
        'INTEGRATED_COMPREHENSION'
      )
    ).toBe(false)
    expect(
      isApplicableQuestionContentType(
        'N2',
        'LISTENING',
        'INTEGRATED_COMPREHENSION'
      )
    ).toBe(true)
  })
})
