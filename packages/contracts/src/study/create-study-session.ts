import { z } from 'zod'
import {
  jlptLevelSchema,
  questionSubjectSchema,
  questionTypeSchema,
  studyModeSchema
} from '../common/enum.js'
import { wrongNoteTagLabelSchema } from '../wrong-note/list-wrong-notes.js'
import { createApiFailureSchema } from '../common/error.js'
import { versionedStudySessionPayloadSchema } from './study-session.js'
import { practiceContractV2HeadersSchema } from './practice-contract.js'
import { getMemberCountLimit } from './member-counts.js'

export const createStudySessionOperationId = 'study.createStudySession' as const

/** #1244: a new random reading set holds at most this many questions. */
export const READING_SESSION_QUESTION_LIMIT = getMemberCountLimit('READING')

/** #1368: a new random listening set holds at most this many questions. */
export const LISTENING_SESSION_QUESTION_LIMIT =
  getMemberCountLimit('LISTENING')

export const createStudySessionBodySchema = z
  .object({
    level: jlptLevelSchema,
    subject: questionSubjectSchema,
    mode: studyModeSchema,
    count: z.number().int().min(1).max(20)
  })
  .strict()

const reviewSelectionFilterSchema = z
  .object({
    questionType: questionTypeSchema.optional(),
    tag: wrongNoteTagLabelSchema.optional()
  })
  .strict()

export const createStudySessionV2BodySchema = createStudySessionBodySchema
  .extend({ reviewFilter: reviewSelectionFilterSchema.optional() })
  .superRefine((body, context) => {
    if (
      body.reviewFilter !== undefined &&
      body.mode !== 'DAILY_REVIEW' &&
      body.mode !== 'WRONG_NOTE'
    ) {
      context.addIssue({
        code: 'custom',
        path: ['reviewFilter'],
        message:
          'reviewFilter는 DAILY_REVIEW 또는 WRONG_NOTE mode에서만 사용할 수 있습니다.'
      })
    }
    // Only the study tab's random sets; review modes keep their size.
    if (
      body.mode === 'RANDOM' &&
      body.subject === 'READING' &&
      body.count > READING_SESSION_QUESTION_LIMIT
    ) {
      context.addIssue({
        code: 'custom',
        path: ['count'],
        message: `독해는 ${READING_SESSION_QUESTION_LIMIT}문제까지 고를 수 있습니다.`
      })
    }
    if (
      body.mode === 'RANDOM' &&
      body.subject === 'LISTENING' &&
      body.count > LISTENING_SESSION_QUESTION_LIMIT
    ) {
      context.addIssue({
        code: 'custom',
        path: ['count'],
        message: `청해는 ${LISTENING_SESSION_QUESTION_LIMIT}문제까지 고를 수 있습니다.`
      })
    }
  })

export const createStudySessionV2HeadersSchema = practiceContractV2HeadersSchema

export const createStudySessionV2ResponseSchema =
  versionedStudySessionPayloadSchema.refine(
    ({ session }) =>
      session.status === 'IN_PROGRESS' && session.practiceContractVersion === 2,
    {
      path: ['session'],
      message: '새 v2 학습 세션은 version 2 IN_PROGRESS 상태여야 합니다.'
    }
  )

const createStudySessionErrorCodeSchema = z.enum([
  'INVALID_JSON',
  'INVALID_REQUEST',
  'INVALID_CSRF',
  'UNTRUSTED_ORIGIN',
  'AUTHENTICATION_REQUIRED',
  'GUEST_LIMIT_REACHED',
  'STUDY_HOURLY_LIMIT_REACHED',
  'STUDY_DAILY_LIMIT_REACHED',
  'ACCOUNT_RESTRICTED',
  'VALIDATION_ERROR',
  'QUESTION_NOT_AVAILABLE',
  'NO_ELIGIBLE_QUESTIONS',
  'RATE_LIMITED',
  'INTERNAL_SERVER_ERROR',
  'SERVICE_UNAVAILABLE'
])

export const createStudySessionErrorSchema = createApiFailureSchema(
  createStudySessionErrorCodeSchema
)

export type CreateStudySessionV2Body = z.input<
  typeof createStudySessionV2BodySchema
>
export type ParsedCreateStudySessionV2Body = z.output<
  typeof createStudySessionV2BodySchema
>
export type ReviewSelectionFilter = z.output<typeof reviewSelectionFilterSchema>
export type CreateStudySessionV2Response = z.output<
  typeof createStudySessionV2ResponseSchema
>
export type CreateStudySessionError = z.output<
  typeof createStudySessionErrorSchema
>
