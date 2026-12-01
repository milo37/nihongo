import { describe, expect, it } from 'vitest'
import {
  getStudyResultErrorSchema,
  getStudyResultParamsSchema,
  getStudyResultResponseSchema
} from '../src/study/get-study-result.js'
import {
  duplicateAnswerValidationMarker,
  submitStudySessionParamsSchema,
  submitStudySessionV2BodySchema,
  submitStudySessionV2ErrorCodeSchema,
  submitStudySessionV2ErrorSchema,
  submitStudySessionV2HeadersSchema,
  submitStudySessionV2ResponseSchema
} from '../src/study/submit-study-session.js'
import { publicPracticeQuestionSchema } from '../src/question/get-question.js'

const id = (index: number): string =>
  `018f6b7a-1f4b-7d5e-8a91-${index.toString(16).padStart(12, '0')}`

const createReviewedQuestion = (index: number) => ({
  id: id(index),
  questionVersionId: id(index + 1),
  level: 'N5',
  subject: 'VOCABULARY',
  questionType: 'KANJI_READING',
  passage: null,
  questionText: `문제 ${index}`,
  options: Array.from({ length: 4 }, (_, optionIndex) => ({
    id: id(index + 2 + optionIndex),
    label: String(optionIndex + 1),
    text: `보기 ${optionIndex + 1}`
  })),
  difficulty: 'EASY',
  tags: [{ id: id(index + 6), label: '한자 읽기' }],
  correctOptionId: id(index + 2),
  explanationKo: '한국어 해설',
  explanationJa: null
})

const firstQuestion = createReviewedQuestion(10)
const secondQuestion = createReviewedQuestion(30)

const result = {
  sessionId: id(1),
  level: 'N5',
  subject: 'VOCABULARY',
  mode: 'RANDOM',
  totalCount: 2,
  correctCount: 1,
  incorrectCount: 1,
  correctRate: 50,
  durationSec: 30,
  submittedAt: '2026-08-15T10:00:00+09:00',
  items: [
    {
      sessionQuestionId: id(2),
      question: firstQuestion,
      selectedOptionId: firstQuestion.correctOptionId,
      isCorrect: true,
      wrongNoteStatus: 'SOLVED'
    },
    {
      sessionQuestionId: id(3),
      question: secondQuestion,
      selectedOptionId: null,
      isCorrect: false,
      wrongNoteStatus: 'NEW'
    }
  ]
}

const body = {
  answers: [
    {
      studySessionQuestionId: id(2),
      selectedOptionId: firstQuestion.correctOptionId,
      elapsedSec: 10
    },
    {
      studySessionQuestionId: id(3),
      selectedOptionId: null,
      elapsedSec: 20
    }
  ],
  durationSec: 30,
  expectedDraftRevision: 0
}

describe('study submit/result contracts', () => {
  it('UUID params·lower-case idempotency header·strict body를 검증한다', () => {
    expect(
      submitStudySessionParamsSchema.parse({ sessionId: id(1).toUpperCase() })
    ).toEqual({ sessionId: id(1) })
    expect(
      submitStudySessionV2HeadersSchema.parse({
        'idempotency-key': id(99).toUpperCase(),
        'x-nihongo-practice-contract': '2'
      })
    ).toEqual({ 'idempotency-key': id(99), 'x-nihongo-practice-contract': '2' })
    expect(
      submitStudySessionV2BodySchema.parse({
        ...body,
        answers: body.answers.map((answer) => ({
          ...answer,
          studySessionQuestionId: answer.studySessionQuestionId.toUpperCase(),
          selectedOptionId: answer.selectedOptionId?.toUpperCase() ?? null
        }))
      })
    ).toEqual(body)

    for (const invalid of [
      { 'x-nihongo-practice-contract': '2' },
      { 'Idempotency-Key': id(99), 'x-nihongo-practice-contract': '2' },
      { 'idempotency-key': 'not-a-uuid', 'x-nihongo-practice-contract': '2' }
    ]) {
      expect(submitStudySessionV2HeadersSchema.safeParse(invalid).success).toBe(
        false
      )
    }

    expect(
      submitStudySessionV2BodySchema.safeParse({ ...body, isCorrect: true })
        .success
    ).toBe(false)
    expect(
      submitStudySessionV2BodySchema.safeParse({
        ...body,
        answers: [{ ...body.answers[0], questionId: id(10) }]
      }).success
    ).toBe(false)
  })

  it('v2 header를 강제하고 draft revision은 받되 쓰지 않는다', () => {
    expect(
      submitStudySessionV2HeadersSchema.parse({
        'idempotency-key': id(99),
        'x-nihongo-practice-contract': '2'
      })
    ).toEqual({
      'idempotency-key': id(99),
      'x-nihongo-practice-contract': '2'
    })
    expect(
      submitStudySessionV2HeadersSchema.safeParse({
        'idempotency-key': id(99)
      }).success
    ).toBe(false)
    expect(
      submitStudySessionV2BodySchema.parse({
        ...body,
        expectedDraftRevision: 0
      }).expectedDraftRevision
    ).toBe(0)
    // Optional and ignored: the server grades the answers as sent.
    expect(submitStudySessionV2BodySchema.safeParse(body).success).toBe(true)
    expect(
      submitStudySessionV2BodySchema.safeParse({
        ...body,
        expectedDraftRevision: -1
      }).success
    ).toBe(false)
    expect(
      submitStudySessionV2BodySchema.safeParse({
        ...body,
        expectedDraftRevision: Number.MAX_SAFE_INTEGER + 1
      }).success
    ).toBe(false)

    expect(submitStudySessionV2ErrorCodeSchema.options).toContain(
      'DUPLICATE_ANSWER'
    )
    expect(submitStudySessionV2ErrorCodeSchema.options).not.toContain(
      'DRAFT_VERSION_CONFLICT'
    )
    expect(submitStudySessionV2ErrorCodeSchema.options).not.toContain(
      'DRAFT_SUBMIT_MISMATCH'
    )
  })

  it('답안 중복을 식별 가능한 marker로 거부한다', () => {
    const firstAnswer = body.answers[0]
    if (!firstAnswer) {
      throw new Error('첫 번째 answer fixture가 필요합니다.')
    }
    const parsed = submitStudySessionV2BodySchema.safeParse({
      ...body,
      answers: [
        firstAnswer,
        {
          ...firstAnswer,
          studySessionQuestionId:
            firstAnswer.studySessionQuestionId.toUpperCase()
        }
      ]
    })

    expect(parsed.success).toBe(false)
    if (parsed.success) {
      throw new Error('중복 답안은 거부되어야 합니다.')
    }

    expect(parsed.error.issues).toContainEqual(
      expect.objectContaining({
        code: 'custom',
        path: ['answers', 1, 'studySessionQuestionId'],
        params: { contractCode: duplicateAnswerValidationMarker }
      })
    )
  })

  it('elapsedSec와 durationSec 경계를 고정한다', () => {
    expect(
      submitStudySessionV2BodySchema.safeParse({
        ...body,
        answers: [{ ...body.answers[0], elapsedSec: 86_401 }]
      }).success
    ).toBe(false)
    expect(
      submitStudySessionV2BodySchema.safeParse({
        ...body,
        durationSec: 604_801
      }).success
    ).toBe(false)
    expect(
      submitStudySessionV2BodySchema.safeParse({
        answers: [
          { ...body.answers[0], elapsedSec: 86_400 },
          { ...body.answers[1], elapsedSec: 0 }
        ],
        durationSec: 604_800,
        expectedDraftRevision: 0
      }).success
    ).toBe(true)
  })

  it('submit/get이 동일한 canonical StudyResult를 사용한다', () => {
    const submitted = submitStudySessionV2ResponseSchema.parse(result)
    const fetched = getStudyResultResponseSchema.parse(result)

    // #1094: only the submit adds stampEarned; stored older answers read false.
    expect(submitted).toEqual({ ...fetched, stampEarned: false })
    expect(
      submitStudySessionV2ResponseSchema.parse({ ...result, stampEarned: true })
        .stampEarned
    ).toBe(true)
    expect(
      getStudyResultResponseSchema.safeParse({ ...result, stampEarned: true })
        .success
    ).toBe(false)
    expect(submitted.submittedAt).toBe('2026-08-15T01:00:00.000Z')
    expect(
      getStudyResultParamsSchema.parse({ sessionId: result.sessionId })
    ).toEqual({ sessionId: result.sessionId })
  })

  it('고정 version 정답·선택 보기·채점·오답 상태의 일치를 강제한다', () => {
    const firstItem = result.items[0]
    if (!firstItem) {
      throw new Error('첫 번째 result item fixture가 필요합니다.')
    }

    for (const invalidItem of [
      {
        ...firstItem,
        question: { ...firstItem.question, correctOptionId: id(500) }
      },
      { ...firstItem, selectedOptionId: id(500) },
      { ...firstItem, isCorrect: false },
      { ...firstItem, wrongNoteStatus: 'NEW' }
    ]) {
      expect(
        submitStudySessionV2ResponseSchema.safeParse({
          ...result,
          items: [invalidItem, result.items[1]]
        }).success
      ).toBe(false)
    }
  })

  it('count·basis points 정답률·item 고유성 불일치를 거부한다', () => {
    for (const invalid of [
      { ...result, correctCount: 2, incorrectCount: 0, correctRate: 100 },
      { ...result, correctRate: 49.99 },
      { ...result, totalCount: 1 },
      { ...result, items: [result.items[0], result.items[0]] }
    ]) {
      expect(
        submitStudySessionV2ResponseSchema.safeParse(invalid).success
      ).toBe(false)
    }
  })

  it('ReviewedQuestion 외 위치의 정답·owner·admin metadata를 거부한다', () => {
    const firstItem = result.items[0]
    if (!firstItem) {
      throw new Error('첫 번째 result item fixture가 필요합니다.')
    }

    for (const leaked of [
      { ...result, userId: id(80) },
      {
        ...result,
        items: [{ ...firstItem, correctOptionId: id(12) }, result.items[1]]
      },
      {
        ...result,
        items: [
          {
            ...firstItem,
            question: { ...firstItem.question, createdByUserId: id(81) }
          },
          result.items[1]
        ]
      }
    ]) {
      expect(submitStudySessionV2ResponseSchema.safeParse(leaked).success).toBe(
        false
      )
    }
  })

  it('채점 뒤 문제 문장·보기·해설 후리가나는 결과에만 실린다 (#1413)', () => {
    const reading = [{ start: 0, length: 1, reading: 'えき' }]
    const withReadings = {
      ...firstQuestion,
      questionText: '駅の前',
      questionTextFurigana: reading,
      options: firstQuestion.options.map((option, index) => ({
        ...option,
        textFurigana: index === 0 ? reading : null
      })),
      explanationJa: '駅',
      explanationJaFurigana: reading,
      explanationKoFurigana: null
    }
    const withItem = (question: unknown) => ({
      ...result,
      items: [{ ...result.items[0], question }, result.items[1]]
    })
    expect(
      getStudyResultResponseSchema.parse(withItem(withReadings)).items[0]
        ?.question
    ).toEqual(withReadings)
    // Absent fields stay valid for an older response.
    expect(getStudyResultResponseSchema.safeParse(result).success).toBe(true)
    expect(
      getStudyResultResponseSchema.safeParse(
        withItem({
          ...withReadings,
          explanationJaFurigana: [{ start: 0, length: 1, reading: 'エキ' }]
        })
      ).success
    ).toBe(false)

    // While solving, the strict practice question refuses every reading but
    // the passage's.
    const { correctOptionId, explanationKo, explanationJa, ...practice } =
      firstQuestion
    void correctOptionId
    void explanationKo
    void explanationJa
    expect(publicPracticeQuestionSchema.safeParse(practice).success).toBe(true)
    expect(
      publicPracticeQuestionSchema.safeParse({
        ...practice,
        questionTextFurigana: reading
      }).success
    ).toBe(false)
    expect(
      publicPracticeQuestionSchema.safeParse({
        ...practice,
        options: practice.options.map((option) => ({
          ...option,
          textFurigana: null
        }))
      }).success
    ).toBe(false)
  })

  it('operation별 닫힌 오류 code를 강제한다', () => {
    const failure = {
      message: '요청을 처리할 수 없습니다.',
      requestId: id(90),
      retryable: false
    }

    expect(
      submitStudySessionV2ErrorSchema.safeParse({
        ...failure,
        code: 'DUPLICATE_ANSWER'
      }).success
    ).toBe(true)
    expect(
      submitStudySessionV2ErrorSchema.safeParse({
        ...failure,
        code: 'STUDY_RESULT_NOT_READY'
      }).success
    ).toBe(false)
    expect(
      getStudyResultErrorSchema.safeParse({
        ...failure,
        code: 'STUDY_RESULT_NOT_READY'
      }).success
    ).toBe(true)
    expect(
      getStudyResultErrorSchema.safeParse({
        ...failure,
        code: 'DUPLICATE_ANSWER'
      }).success
    ).toBe(false)
  })
})
