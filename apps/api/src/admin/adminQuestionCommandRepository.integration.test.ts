import { contentFingerprint } from './adminQuestionWorkflowImport.js'
import { createHash, randomUUID } from 'node:crypto'
import { installAuditDigestSql } from '../../test/fixtures/db/auditDigestSql.js'
import {
  applyQuestionImportRequestSchema,
  assertAdminImportApplyForRequest,
  assertAdminImportValidationForRequest,
  assertAdminQuestionExportDocumentForRequest,
  assertCreateAdminQuestionResponse,
  assertCreateAdminQuestionVersionResponse,
  assertCreateQuestionReportForRequest,
  assertApproveQuestionVersionResponse,
  assertArchiveAdminQuestionResponse,
  assertPublishQuestionVersionResponse,
  assertRequestContentReviewBatchResponse,
  assertRequestContentReviewResponse,
  assertRequestQuestionChangesResponse,
  assertResolveAdminQuestionReportResponse,
  assertRetireQuestionVersionResponse,
  assertTriageAdminQuestionReportResponse,
  assertUpdateQuestionVersionResponse,
  approveQuestionVersionRequestSchema,
  withdrawQuestionApprovalRequestSchema,
  archiveAdminQuestionRequestSchema,
  createQuestionReportRequestSchema,
  createAdminQuestionRequestSchema,
  createAdminQuestionVersionRequestSchema,
  assertEditReadingPassageResponse,
  editReadingPassageRequestSchema,
  previewQuestionVersionResponseSchema,
  createQuestionDuplicateIdentityKey,
  exportAdminQuestionsRequestSchema,
  listAdminAuditLogQuerySchema,
  listAdminQuestionReportsQuerySchema,
  listQuestionVersionReviewsResponseSchema,
  publishQuestionVersionRequestSchema,
  requestContentReviewBatchRequestSchema,
  requestContentReviewRequestSchema,
  requestQuestionChangesRequestSchema,
  resolveAdminQuestionReportRequestSchema,
  retireQuestionVersionRequestSchema,
  triageAdminQuestionReportRequestSchema,
  updateQuestionVersionRequestSchema,
  validateQuestionImportRequestSchema,
  type AdminImportItem,
  type AdminQuestionMutationResult,
  type CreateAdminQuestionRequest,
  type Sha256TextPort,
  type UpdateQuestionVersionRequest
} from '@nihongo/contracts/admin/content-operations'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  issueOwnedSession,
  signOutOwnedSession
} from '../auth/ownedSessionAuthority.js'
import { Client } from 'pg'
import { createSsoAdminFreshRepository } from '../auth/ssoAdminFreshRepository.js'
import { createSsoSessionFixture } from '../../test/fixtures/db/ssoSession.js'
import { createPrismaBookmarkRepository } from '../bookmark/bookmarkRepository.js'
import {
  createDatabaseRuntime,
  createRoleDatabaseRuntime,
  type DatabaseRuntime,
  type RoleDatabaseRuntime
} from '../db/database.js'
import { createPostgresStartupOptions } from '../db/databaseOptions.js'
import { ApplicationError } from '../errors/applicationError.js'
import { createPrismaQuestionRepository } from '../question/questionRepository.js'
import {
  createPrismaStudySessionRepository,
  NoEligibleQuestionsError
} from '../study/studySessionRepository.js'
import { createPrismaStudySubmissionRepository } from '../study/studySubmissionRepository.js'
import { createPrismaWrongNoteRepository } from '../wrong-note/wrongNoteRepository.js'
import { createWrongNoteService } from '../wrong-note/wrongNoteService.js'
import { Prisma, type PrismaClient } from '../generated/prisma/client.js'
import {
  createPreparedAdminQuestionCommandRepository,
  type AdminCommandAuthority
} from './adminQuestionCommandRepository.js'
import {
  createAdminQuestionCommandService,
  createAdminQuestionPublicationCommandService,
  createAdminQuestionWorkflowCommandService,
  type AdminQuestionCommandService,
  type AdminQuestionPublicationCommandService,
  type AdminQuestionWorkflowCommandService
} from './adminQuestionCommandService.js'
import { createPrismaAdminQuestionRepository } from './adminQuestionRepository.js'
import { createAdminQuestionService } from './adminQuestionService.js'
import { createPrismaAdminQuestionWorkflowRepository } from './adminQuestionWorkflowRepository.js'
import { createPrismaQuestionReportRepository } from './questionReportRepository.js'
import {
  createQuestionReportService,
  type QuestionReportService
} from './questionReportService.js'
import { eraseTestUser } from '../../test/fixtures/db/accountErasure.js'

const requireEnvironmentValue = (name: string): string => {
  const value = process.env[name]
  if (!value) {
    throw new Error(`Admin command integration requires ${name}.`)
  }
  return value
}

const adminDatabaseUrl = requireEnvironmentValue('TEST_API_ADMIN_DATABASE_URL')
const applicationDatabaseUrl = requireEnvironmentValue('DATABASE_URL')
const appFixtureDatabaseUrl = requireEnvironmentValue(
  'TEST_APP_FIXTURE_DATABASE_URL'
)
const schemaName = new URL(adminDatabaseUrl).searchParams.get('schema')
if (!schemaName || !/^nihongo_[a-f0-9]{32}_test$/u.test(schemaName)) {
  throw new Error('Admin command integration received an unsafe schema.')
}

const authorId = randomUUID()
const reviewerId = randomUUID()
const learnerId = randomUUID()
const revocationLearnerId = randomUUID()
const erasureLearnerId = randomUUID()
const actorIds = [
  authorId,
  reviewerId,
  learnerId,
  revocationLearnerId,
  erasureLearnerId
]
let authorToken = ''
let reviewerToken = ''
const learnerToken = `test-command-learner-${randomUUID()}`
const adminClient = new Client({
  connectionString: adminDatabaseUrl,
  options: createPostgresStartupOptions(schemaName)
})
const erasureWorkerClient = new Client({
  connectionString: appFixtureDatabaseUrl,
  options: createPostgresStartupOptions(schemaName)
})

let adminConnected = false
let erasureWorkerConnected = false
let applicationRuntime: DatabaseRuntime | undefined
let authGatewayRuntime: RoleDatabaseRuntime | undefined
let commandService:
  | (AdminQuestionCommandService & AdminQuestionPublicationCommandService)
  | undefined
let workflowCommandService: AdminQuestionWorkflowCommandService | undefined
let questionReportService: QuestionReportService | undefined
let baseQuestionId = ''
let baseQuestionRowVersion = 0
let baseQuestionUpdatedAt = new Date(0)
let tagName = ''

const insertCredentialUser = async (
  id: string,
  role: 'ADMIN' | 'USER' = 'ADMIN'
): Promise<void> => {
  const now = new Date()
  await adminClient.query('BEGIN')
  try {
    await adminClient.query(
      `INSERT INTO "User" (
         "id", "name", "email", "emailVerified", "role",
         "accountStatus", "createdAt", "updatedAt"
       ) VALUES (
         $1, 'Command integration', $2, true, $4::"UserRole",
         'ACTIVE', $3, $3
       )`,
      [id, `test-command-${randomUUID()}@example.test`, now, role]
    )
    await adminClient.query(
      `INSERT INTO "Account" (
         "id", "accountId", "providerId", "userId", "password",
         "createdAt", "updatedAt"
       ) VALUES (
         $1, $2::uuid::text, 'credential', $2::uuid,
         'integration-password-hash', $3, $3
       )`,
      [randomUUID(), id, now]
    )
    await adminClient.query('COMMIT')
  } catch (error: unknown) {
    await adminClient.query('ROLLBACK')
    throw error
  }
}

const loadCanonicalContentFixture = async (): Promise<void> => {
  const result = await adminClient.query<{
    questionId: string
    rowVersion: number
    tagName: string
    updatedAt: Date
  }>(
    `SELECT question."id" AS "questionId",
       question."rowVersion",
       question."updatedAt",
       tag."label" AS "tagName"
     FROM "Question" AS question
     JOIN "QuestionVersion" AS version
       ON version."id" = question."currentPublishedVersionId"
     JOIN "QuestionVersionTag" AS assignment
       ON assignment."questionVersionId" = version."id"
     JOIN "Tag" AS tag ON tag."id" = assignment."tagId"
     WHERE question."createdByLabelSnapshot" = 'SYSTEM_SEED'
       AND question."lifecycleStatus" = 'ACTIVE'
       AND version."status" = 'PUBLISHED'
       AND version."level" = 'N5'
       AND version."subject" = 'VOCABULARY'
       AND version."questionType" = 'KANJI_READING'
     ORDER BY question."id", tag."normalizedName"
     LIMIT 1`
  )
  const fixture = result.rows[0]
  if (!fixture) {
    throw new Error('Canonical seed fixture is unavailable.')
  }
  baseQuestionId = fixture.questionId
  baseQuestionRowVersion = fixture.rowVersion
  baseQuestionUpdatedAt = fixture.updatedAt
  tagName = fixture.tagName
}

const issueSession = async (
  userId: string,
  token: string,
  role: 'ADMIN' | 'USER' = 'ADMIN'
): Promise<void> => {
  if (!applicationRuntime) {
    throw new Error('Application runtime is unavailable.')
  }
  await issueOwnedSession(applicationRuntime.client, {
    userId,
    authorityGeneration: 1,
    role,
    accountStatus: 'ACTIVE',
    sessionId: randomUUID(),
    token,
    ipAddress: '127.0.0.1',
    userAgent: 'test-command-integration',
    remember: false
  })
}

const issueFreshAdminSession = async (userId: string): Promise<string> => {
  if (!authGatewayRuntime) {
    throw new Error('Auth gateway runtime is unavailable.')
  }
  const user = (
    await adminClient.query<{ id: string; email: string; name: string }>(
      'SELECT id,email,name FROM "User" WHERE id=$1',
      [userId]
    )
  ).rows[0]
  if (!user) throw new Error('Command ADMIN fixture is unavailable.')
  const session = await createSsoSessionFixture({
    owner: {
      $queryRawUnsafe: async <T = unknown>(sql: string, ...values: unknown[]) =>
        (await adminClient.query(sql, values)).rows as T
    },
    gateway: applicationRuntime!.client,
    role: 'ADMIN',
    existingUser: user,
    secret: 'test-command-test-session-secret-with-32-characters'
  })
  const fresh = createSsoAdminFreshRepository(applicationRuntime!.client)
  const context = await fresh.prepare(session.token, session.identity.provider)
  const proof = createHash('sha256').update(randomUUID()).digest('hex')
  if (
    !context ||
    !(await fresh.stageProof(context, session.identity, proof, '/login'))
  ) {
    throw new Error('Command ADMIN SSO proof was not staged.')
  }
  const confirmed = await fresh.complete(proof, session.token, {
    ipAddress: '127.0.0.1',
    userAgent: 'test-command-integration'
  })
  if (!confirmed || confirmed.userId !== userId) {
    throw new Error('Command ADMIN SSO proof was not confirmed.')
  }
  return confirmed.token
}

const authority = (actorId: string, rawSessionToken: string) =>
  ({
    actorId,
    rawSessionToken,
    requestId: randomUUID()
  }) satisfies AdminCommandAuthority

const sha256Port: Sha256TextPort = {
  digestUtf8: async (value) =>
    createHash('sha256').update(value, 'utf8').digest('hex')
}

const describeFailure = (value: unknown, depth = 0): string => {
  if (depth >= 5 || !(value instanceof Error)) return String(value)
  const details = value as Error & {
    readonly code?: unknown
    readonly disposition?: unknown
    readonly adminDisposition?: unknown
  }
  const code = typeof details.code === 'string' ? `:${details.code}` : ''
  const dispositionValue =
    typeof details.adminDisposition === 'string'
      ? details.adminDisposition
      : typeof details.disposition === 'string'
        ? details.disposition
        : ''
  const disposition = dispositionValue === '' ? '' : `:${dispositionValue}`
  const cause = value.cause
  return `${value.name}:${value.message}${code}${disposition}${
    cause === undefined ? '' : ` <- ${describeFailure(cause, depth + 1)}`
  }`
}

const createContent = (suffix: string): CreateAdminQuestionRequest =>
  createAdminQuestionRequestSchema.parse({
    level: 'N5',
    subject: 'VOCABULARY',
    questionType: 'KANJI_READING',
    difficulty: 'NORMAL',
    questionText: `次の漢字の読み方を選んでください。${suffix}`,
    passage: null,
    explanationKo: `실제 PostgreSQL 명령 통합 해설 ${suffix}`,
    explanationJa: null,
    tagNames: [tagName],
    options: [
      { clientOptionKey: 'a', text: `かな-${suffix}` },
      { clientOptionKey: 'b', text: `かんじ-${suffix}` },
      { clientOptionKey: 'c', text: `ことば-${suffix}` },
      { clientOptionKey: 'd', text: `ぶんぽう-${suffix}` }
    ],
    correctOptionKey: 'a'
  })

const createDraftQuestion = async (
  suffix: string
): Promise<AdminQuestionMutationResult> => {
  if (!commandService) throw new Error('Command service is unavailable.')
  const content = createContent(suffix)
  return assertCreateAdminQuestionResponse(
    content,
    await commandService.createQuestion(
      authority(authorId, authorToken),
      content
    )
  )
}

const createImportItem = (suffix: string): AdminImportItem => ({
  clientItemId: `import-${suffix}`,
  content: createContent(`import-${suffix}`)
})

interface ApprovedQuestionFixture {
  questionId: string
  questionRowVersion: number
  versionId: string
  versionRowVersion: number
}

const prepareApprovedQuestion = async (
  suffix: string
): Promise<ApprovedQuestionFixture> => {
  if (!commandService) throw new Error('Command service is unavailable.')
  const content = createContent(suffix)
  const created = assertCreateAdminQuestionResponse(
    content,
    await commandService.createQuestion(
      authority(authorId, authorToken),
      content
    )
  )
  const versionId = created.questionVersionId
  if (!versionId) throw new Error('Created version ID is unavailable.')
  const reviewRequest = requestContentReviewRequestSchema.parse({
    expectedRowVersion: created.versionRowVersion
  })
  const inReview = assertRequestContentReviewResponse(
    { versionId },
    reviewRequest,
    await commandService.requestReview(
      authority(authorId, authorToken),
      versionId,
      reviewRequest
    )
  )
  const approvalRequest = approveQuestionVersionRequestSchema.parse({
    expectedRowVersion: inReview.versionRowVersion
  })
  const approved = assertApproveQuestionVersionResponse(
    { versionId },
    approvalRequest,
    await commandService.approveVersion(
      authority(reviewerId, reviewerToken),
      versionId,
      approvalRequest
    )
  )
  if (approved.versionRowVersion === null) {
    throw new Error('Approved version rowVersion is unavailable.')
  }
  return {
    questionId: created.questionId,
    questionRowVersion: approved.questionRowVersion,
    versionId,
    versionRowVersion: approved.versionRowVersion
  }
}

const prepareApprovedVersion = async (
  questionId: string,
  expectedQuestionRowVersion: number,
  suffix: string
): Promise<ApprovedQuestionFixture> => {
  if (!commandService) throw new Error('Command service is unavailable.')
  const request = createAdminQuestionVersionRequestSchema.parse({
    ...createContent(suffix),
    expectedQuestionRowVersion
  })
  const created = assertCreateAdminQuestionVersionResponse(
    { questionId },
    request,
    await commandService.createVersion(
      authority(authorId, authorToken),
      questionId,
      request
    )
  )
  const versionId = created.questionVersionId
  if (!versionId) throw new Error('Created version ID is unavailable.')
  const reviewRequest = requestContentReviewRequestSchema.parse({
    expectedRowVersion: created.versionRowVersion
  })
  const inReview = assertRequestContentReviewResponse(
    { versionId },
    reviewRequest,
    await commandService.requestReview(
      authority(authorId, authorToken),
      versionId,
      reviewRequest
    )
  )
  const approvalRequest = approveQuestionVersionRequestSchema.parse({
    expectedRowVersion: inReview.versionRowVersion
  })
  const approved = assertApproveQuestionVersionResponse(
    { versionId },
    approvalRequest,
    await commandService.approveVersion(
      authority(reviewerId, reviewerToken),
      versionId,
      approvalRequest
    )
  )
  if (approved.versionRowVersion === null) {
    throw new Error('Approved version rowVersion is unavailable.')
  }
  return {
    questionId,
    questionRowVersion: approved.questionRowVersion,
    versionId,
    versionRowVersion: approved.versionRowVersion
  }
}

interface LearnerSnapshot {
  answerId: string
  bookmarkId: string
  currentReviewQuestionVersionId: string
  lastWrongQuestionVersionId: string
  resultId: string
  reviewScheduleId: string
  sessionQuestionId: string
  sessionQuestionVersionId: string
  studySessionId: string
  wrongNoteId: string
}

const insertLearnerSnapshot = async (
  questionId: string,
  versionId: string
): Promise<LearnerSnapshot> => {
  const ids: LearnerSnapshot = {
    answerId: randomUUID(),
    bookmarkId: randomUUID(),
    currentReviewQuestionVersionId: versionId,
    lastWrongQuestionVersionId: versionId,
    resultId: randomUUID(),
    reviewScheduleId: randomUUID(),
    sessionQuestionId: randomUUID(),
    sessionQuestionVersionId: versionId,
    studySessionId: randomUUID(),
    wrongNoteId: randomUUID()
  }
  const now = new Date()
  const expiresAt = new Date(now.getTime() + 60 * 60 * 1000)
  await adminClient.query('BEGIN')
  try {
    await adminClient.query('SET LOCAL session_replication_role = replica')
    await adminClient.query(
      `INSERT INTO "StudySession" (
         "id", "userId", "level", "subject", "mode", "status",
         "requestedCount", "actualCount", "usedFallback", "startedAt",
         "expiresAt", "submittedAt", "durationSec", "submissionHash",
         "practiceContractVersion", "createdAt", "updatedAt"
       ) VALUES (
         $1, $2, 'N5', 'VOCABULARY', 'RANDOM', 'SUBMITTED',
         1, 1, false, $3, $4, $3, 10, repeat('a', 64), 1, $3, $3
       )`,
      [ids.studySessionId, learnerId, now, expiresAt]
    )
    await adminClient.query(
      `INSERT INTO "StudySessionQuestion" (
         "id", "studySessionId", "questionId", "questionVersionId",
         "ordinal", "createdAt"
       ) VALUES ($1, $2, $3, $4, 1, $5)`,
      [ids.sessionQuestionId, ids.studySessionId, questionId, versionId, now]
    )
    await adminClient.query(
      `INSERT INTO "StudyResult" (
         "id", "studySessionId", "totalCount", "correctCount",
         "incorrectCount", "correctRateBasisPoints", "durationSec",
         "gradingVersion", "createdAt"
       ) VALUES ($1, $2, 1, 0, 1, 0, 10, 'server-grading-v1', $3)`,
      [ids.resultId, ids.studySessionId, now]
    )
    await adminClient.query(
      `INSERT INTO "StudyAnswer" (
         "id", "studySessionQuestionId", "questionVersionId",
         "selectedOptionId", "isCorrect", "elapsedSec", "gradingVersion",
         "answeredAt", "gradedAt"
       ) VALUES ($1, $2, $3, NULL, false, 10, 'server-grading-v1', $4, $4)`,
      [ids.answerId, ids.sessionQuestionId, versionId, now]
    )
    await adminClient.query(
      `INSERT INTO "WrongNote" (
         "id", "userId", "questionId", "lastWrongQuestionVersionId",
         "currentReviewQuestionVersionId", "wrongCount", "correctStreak",
         "status", "lastWrongAt", "createdAt", "updatedAt"
       ) VALUES ($1, $2, $3, $4, $4, 1, 0, 'NEW', $5, $5, $5)`,
      [ids.wrongNoteId, learnerId, questionId, versionId, now]
    )
    await adminClient.query(
      `INSERT INTO "ReviewSchedule" (
         "id", "wrongNoteId", "nextReviewAt", "intervalDays",
         "algorithmVersion", "updatedAt"
       ) VALUES ($1, $2, $3, 1, 1, $4)`,
      [
        ids.reviewScheduleId,
        ids.wrongNoteId,
        new Date(now.getTime() + 24 * 60 * 60 * 1_000),
        now
      ]
    )
    await adminClient.query(
      `INSERT INTO "Bookmark" (
         "id", "userId", "questionId", "createdAt"
       ) VALUES ($1, $2, $3, $4)`,
      [ids.bookmarkId, learnerId, questionId, now]
    )
    await adminClient.query('SET LOCAL session_replication_role = origin')
    await adminClient.query('COMMIT')
  } catch (error: unknown) {
    await adminClient.query('ROLLBACK')
    throw error
  }
  return ids
}

const readLearnerSnapshot = async (
  questionId: string,
  studySessionId: string
): Promise<LearnerSnapshot> => {
  const result = await adminClient.query<LearnerSnapshot>(
    `SELECT answer."id" AS "answerId", bookmark."id" AS "bookmarkId",
       note."currentReviewQuestionVersionId",
       note."lastWrongQuestionVersionId",
       result."id" AS "resultId", schedule."id" AS "reviewScheduleId",
       item."id" AS "sessionQuestionId",
       item."questionVersionId" AS "sessionQuestionVersionId",
       session."id" AS "studySessionId",
       note."id" AS "wrongNoteId"
     FROM "Bookmark" AS bookmark
     JOIN "WrongNote" AS note
       ON note."userId" = bookmark."userId"
      AND note."questionId" = bookmark."questionId"
     JOIN "StudySessionQuestion" AS item
       ON item."questionId" = bookmark."questionId"
     JOIN "StudySession" AS session ON session."id" = item."studySessionId"
     JOIN "StudyResult" AS result ON result."studySessionId" = session."id"
     JOIN "StudyAnswer" AS answer
       ON answer."studySessionQuestionId" = item."id"
     JOIN "ReviewSchedule" AS schedule ON schedule."wrongNoteId" = note."id"
     WHERE bookmark."userId" = $1 AND bookmark."questionId" = $2
       AND session."id" = $3`,
    [learnerId, questionId, studySessionId]
  )
  const snapshot = result.rows[0]
  if (!snapshot)
    throw new Error('Learner preservation snapshot is unavailable.')
  return snapshot
}

const readActualLearnerContracts = async (
  questionId: string,
  studySessionId: string
) => {
  if (!applicationRuntime) {
    throw new Error('Application runtime is unavailable for learner reads.')
  }
  const client = applicationRuntime.client
  const owner = { kind: 'USER', userId: learnerId } as const
  const questionRepository = createPrismaQuestionRepository(client)
  const bookmarkRepository = createPrismaBookmarkRepository(client)
  const wrongNoteService = createWrongNoteService(
    createPrismaWrongNoteRepository(client)
  )
  const studySessionRepository = createPrismaStudySessionRepository(client)
  const studySubmissionRepository =
    createPrismaStudySubmissionRepository(client)
  const observedAt = new Date()
  const [
    publicQuestion,
    publicQuestions,
    bookmarks,
    storedBookmark,
    wrongNote,
    studySession,
    studyResult
  ] = await Promise.all([
    questionRepository.findPublishedById(questionId),
    questionRepository.listPublished({
      level: 'N5',
      subject: 'VOCABULARY',
      page: 1,
      pageSize: 100
    }),
    bookmarkRepository.listOwned({
      userId: learnerId,
      questionIds: [questionId],
      page: 1,
      pageSize: 20
    }),
    client.bookmark.findUnique({
      where: { userId_questionId: { userId: learnerId, questionId } },
      select: { id: true, createdAt: true }
    }),
    wrongNoteService.getWrongNote(learnerId, questionId),
    studySessionRepository.findOwnedById(studySessionId, owner, observedAt),
    studySubmissionRepository.findOwnedResult(studySessionId, owner, observedAt)
  ])
  // JLP-815: a bookmark of a question that is no longer public stays stored
  // but is not listed, so the page holds the bookmark or nothing.
  const bookmark = bookmarks.items[0]
  if (
    bookmarks.total > 1 ||
    bookmarks.items.length !== bookmarks.total ||
    !storedBookmark ||
    !studySession
  ) {
    throw new Error('Actual learner contract fixture is incomplete.')
  }
  return {
    bookmark,
    bookmarkTotal: bookmarks.total,
    storedBookmark,
    publicQuestion,
    publicQuestions,
    studyResult,
    studySession,
    wrongNote
  }
}

const createBookmarkPractice = async () => {
  if (!applicationRuntime) {
    throw new Error('Application runtime is unavailable for learner practice.')
  }
  const startedAt = new Date()
  return await createPrismaStudySessionRepository(
    applicationRuntime.client
  ).create({
    expiresAt: new Date(startedAt.getTime() + 60 * 60 * 1_000),
    level: 'N5',
    mode: 'BOOKMARK',
    owner: { kind: 'USER', userId: learnerId },
    practiceContractVersion: 2,
    requestedCount: 1,
    startedAt,
    subject: 'VOCABULARY'
  })
}

const readCommandEvidence = async (requestId: string) => {
  const audit = await adminClient.query<{
    changedFields: string[]
    command: string
    contentDigestValid: boolean
    metadata: Record<string, unknown>
    operationId: string
  }>(
    `SELECT audit."command", audit."operationId",
       audit."changedFields" AS "changedFields",
       audit."metadata" AS metadata,
       audit."contentDigest" = pg_temp."admin_audit_content_digest"(
         audit."operationId", audit."command", audit."targetType",
         audit."targetId", audit."beforeState", audit."afterState",
         audit."beforeRowVersion", audit."afterRowVersion",
         audit."changedFields", audit."metadata"
       ) AS "contentDigestValid"
     FROM "AdminAuditLog" AS audit WHERE audit."requestId" = $1`,
    [requestId]
  )
  const operationId = audit.rows[0]?.operationId
  const reviews = operationId
    ? await adminClient.query<{
        action: string
        counterpartActorId: string | null
        fromState: string
        reason: string | null
        toState: string
      }>(
        `SELECT "action", "counterpartActorId", "fromState", "reason",
           "toState"
         FROM "ContentReview" WHERE "operationId" = $1
         ORDER BY "questionVersionId"`,
        [operationId]
      )
    : { rows: [] }
  const intents = await adminClient.query<{ count: number }>(
    `SELECT COUNT(*)::int AS count FROM "OperationIntent"
     WHERE "requestId" = $1`,
    [requestId]
  )
  return {
    audit: audit.rows,
    intents: intents.rows[0]?.count ?? -1,
    reviews: reviews.rows
  }
}

const loadUpdateRequest = async ({
  expectedRowVersion,
  questionText,
  versionId
}: {
  expectedRowVersion: number
  questionText: string
  versionId: string
}): Promise<UpdateQuestionVersionRequest> => {
  const result = await adminClient.query<{
    id: string
    ordinal: number
    text: string
  }>(
    `SELECT "id", "ordinal", "text"
     FROM "QuestionOption" WHERE "questionVersionId" = $1
     ORDER BY "ordinal"`,
    [versionId]
  )
  const first = result.rows[0]
  if (!first || result.rows.length !== 4) {
    throw new Error('Command integration options are unavailable.')
  }
  return updateQuestionVersionRequestSchema.parse({
    level: 'N5',
    subject: 'VOCABULARY',
    questionType: 'KANJI_READING',
    difficulty: 'NORMAL',
    questionText,
    passage: null,
    explanationKo: `수정된 실제 PostgreSQL 해설 ${questionText}`,
    explanationJa: null,
    tagNames: [tagName],
    options: result.rows,
    correctOptionId: first.id,
    expectedRowVersion
  })
}

const readVersionWriteCounts = async (
  versionId: string
): Promise<{ audit: number; review: number; rowVersion: number }> => {
  const result = await adminClient.query<{
    audit: number
    review: number
    rowVersion: number
  }>(
    `SELECT version."rowVersion",
       (SELECT COUNT(*)::int FROM "AdminAuditLog"
        WHERE "targetId" = version."id") AS audit,
       (SELECT COUNT(*)::int FROM "ContentReview"
        WHERE "questionVersionId" = version."id") AS review
     FROM "QuestionVersion" AS version WHERE version."id" = $1`,
    [versionId]
  )
  const row = result.rows[0]
  if (!row) throw new Error('Version write counts are unavailable.')
  return row
}

const readGlobalWriteCounts = async (): Promise<{
  audit: number
  question: number
  review: number
  version: number
}> => {
  const result = await adminClient.query<{
    audit: number
    question: number
    review: number
    version: number
  }>(
    `SELECT
       (SELECT COUNT(*)::int FROM "Question") AS question,
       (SELECT COUNT(*)::int FROM "QuestionVersion") AS version,
       (SELECT COUNT(*)::int FROM "ContentReview") AS review,
       (SELECT COUNT(*)::int FROM "AdminAuditLog") AS audit`
  )
  const row = result.rows[0]
  if (!row) throw new Error('Global write counts are unavailable.')
  return row
}

const cleanupFixtures = async (): Promise<void> => {
  if (!adminConnected) return
  await adminClient.query('BEGIN')
  try {
    await adminClient.query('SET LOCAL session_replication_role = replica')
    const questions = await adminClient.query<{ id: string }>(
      `SELECT "id" FROM "Question"
       WHERE "createdByUserId" = ANY($1::uuid[])`,
      [actorIds]
    )
    const questionIds = questions.rows.map(({ id }) => id)
    const versions = await adminClient.query<{ id: string }>(
      `SELECT "id" FROM "QuestionVersion"
       WHERE "createdByUserId" = ANY($1::uuid[])`,
      [actorIds]
    )
    const versionIds = versions.rows.map(({ id }) => id)
    const passages = await adminClient.query<{ passageId: string }>(
      `SELECT DISTINCT "passageId" FROM "QuestionVersion"
       WHERE "id" = ANY($1::uuid[]) AND "passageId" IS NOT NULL`,
      [versionIds]
    )
    const passageIds = passages.rows.map(({ passageId }) => passageId)
    const studySessions = await adminClient.query<{ id: string }>(
      `SELECT "id" FROM "StudySession" WHERE "userId" = ANY($1::uuid[])`,
      [actorIds]
    )
    const studySessionIds = studySessions.rows.map(({ id }) => id)
    await adminClient.query(
      `DELETE FROM "QuestionReport"
       WHERE "reporterUserId" = ANY($1::uuid[])
          OR "assigneeUserId" = ANY($1::uuid[])
          OR "questionId" = ANY($2::uuid[])
          OR "questionVersionId" = ANY($3::uuid[])`,
      [actorIds, questionIds, versionIds]
    )
    await adminClient.query(
      `DELETE FROM "StudyAnswer"
       WHERE "studySessionQuestionId" IN (
         SELECT "id" FROM "StudySessionQuestion"
         WHERE "studySessionId" = ANY($1::uuid[])
       )`,
      [studySessionIds]
    )
    await adminClient.query(
      `DELETE FROM "StudyResult"
       WHERE "studySessionId" = ANY($1::uuid[])`,
      [studySessionIds]
    )
    await adminClient.query(
      `DELETE FROM "StudySessionQuestion"
       WHERE "studySessionId" = ANY($1::uuid[])`,
      [studySessionIds]
    )
    await adminClient.query(
      `DELETE FROM "StudySession" WHERE "id" = ANY($1::uuid[])`,
      [studySessionIds]
    )
    await adminClient.query(
      `DELETE FROM "ReviewSchedule"
       WHERE "wrongNoteId" IN (
         SELECT "id" FROM "WrongNote"
         WHERE "userId" = ANY($1::uuid[]) OR "questionId" = ANY($2::uuid[])
       )`,
      [actorIds, questionIds]
    )
    await adminClient.query(
      `DELETE FROM "WrongNote"
       WHERE "userId" = ANY($1::uuid[]) OR "questionId" = ANY($2::uuid[])`,
      [actorIds, questionIds]
    )
    await adminClient.query(
      `DELETE FROM "Bookmark"
       WHERE "userId" = ANY($1::uuid[]) OR "questionId" = ANY($2::uuid[])`,
      [actorIds, questionIds]
    )
    await adminClient.query(
      `DELETE FROM "OperationIntent"
       WHERE "actorUserId" = ANY($1::uuid[])`,
      [actorIds]
    )
    await adminClient.query(
      `DELETE FROM "AdminAuditLog"
       WHERE "actorUserId" = ANY($1::uuid[])
          OR "targetId" = ANY($2::uuid[])
          OR "targetId" = ANY($3::uuid[])`,
      [actorIds, questionIds, versionIds]
    )
    await adminClient.query(
      `DELETE FROM "ContentReview"
       WHERE "questionId" = ANY($1::uuid[])
          OR "questionVersionId" = ANY($2::uuid[])`,
      [questionIds, versionIds]
    )
    await adminClient.query(
      `DELETE FROM "QuestionVersionTag"
       WHERE "questionVersionId" = ANY($1::uuid[])`,
      [versionIds]
    )
    await adminClient.query(
      `DELETE FROM "QuestionOption"
       WHERE "questionVersionId" = ANY($1::uuid[])`,
      [versionIds]
    )
    await adminClient.query(
      `DELETE FROM "QuestionVersion" WHERE "id" = ANY($1::uuid[])`,
      [versionIds]
    )
    await adminClient.query(
      `DELETE FROM "Question" WHERE "id" = ANY($1::uuid[])`,
      [questionIds]
    )
    await adminClient.query(
      `DELETE FROM "ReadingPassage" AS passage
       WHERE passage."id" = ANY($1::uuid[])
         AND NOT EXISTS (
           SELECT 1 FROM "QuestionVersion" AS version
           WHERE version."passageId" = passage."id"
         )
         AND NOT EXISTS (
           SELECT 1 FROM "Furigana" AS furigana
           WHERE furigana."passageId" = passage."id"
         )`,
      [passageIds]
    )
    if (baseQuestionId !== '') {
      await adminClient.query(
        `UPDATE "Question"
         SET "rowVersion" = $2, "updatedAt" = $3
         WHERE "id" = $1`,
        [baseQuestionId, baseQuestionRowVersion, baseQuestionUpdatedAt]
      )
    }
    await adminClient.query(
      `DELETE FROM "Session" WHERE "userId" = ANY($1::uuid[])`,
      [actorIds]
    )
    await adminClient.query(
      `DELETE FROM "Account" WHERE "userId" = ANY($1::uuid[])`,
      [actorIds]
    )
    await adminClient.query(`DELETE FROM "User" WHERE "id" = ANY($1::uuid[])`, [
      actorIds
    ])
    await adminClient.query('SET LOCAL session_replication_role = origin')
    await adminClient.query('COMMIT')
  } catch (error: unknown) {
    await adminClient.query('ROLLBACK')
    throw error
  }
}

beforeAll(async () => {
  await adminClient.connect()
  // #504 P7 PR5b: the SQL audit digest is a test fixture now.
  await installAuditDigestSql(adminClient)
  adminConnected = true
  applicationRuntime = createDatabaseRuntime(applicationDatabaseUrl, {
    migrationProfile: 'current',
    startupRole: 'nihongo_app'
  })
  authGatewayRuntime = createRoleDatabaseRuntime(
    appFixtureDatabaseUrl,
    'nihongo_app'
  )
  await erasureWorkerClient.connect()
  erasureWorkerConnected = true
  await erasureWorkerClient.query(`SET ROLE "nihongo_app"`)
  await insertCredentialUser(authorId)
  await insertCredentialUser(reviewerId)
  await insertCredentialUser(learnerId, 'USER')
  await loadCanonicalContentFixture()
  authorToken = await issueFreshAdminSession(authorId)
  reviewerToken = await issueFreshAdminSession(reviewerId)
  await issueSession(learnerId, learnerToken, 'USER')
  const preparedRepository = createPreparedAdminQuestionCommandRepository({
    auditEnvironment: 'TEST',
    client: applicationRuntime.client
  })
  commandService = {
    ...createAdminQuestionCommandService(preparedRepository),
    ...createAdminQuestionPublicationCommandService(preparedRepository)
  }
  const workflowRepository = createPrismaAdminQuestionWorkflowRepository({
    auditEnvironment: 'TEST',
    client: applicationRuntime.client
  })
  workflowCommandService =
    createAdminQuestionWorkflowCommandService(workflowRepository)
  questionReportService = createQuestionReportService({
    rateLimiter: { consume: async () => undefined },
    repository: createPrismaQuestionReportRepository(applicationRuntime.client)
  })
}, 30_000)

afterAll(async () => {
  let cleanupError: unknown
  try {
    await cleanupFixtures()
  } catch (error: unknown) {
    cleanupError = error
  }
  await applicationRuntime?.disconnect()
  await authGatewayRuntime?.disconnect()
  if (erasureWorkerConnected) await erasureWorkerClient.end()
  if (adminConnected) await adminClient.end()
  if (cleanupError !== undefined) throw cleanupError
}, 30_000)

describe('ADMIN command TEST database integration', () => {
  it('executes the five Slice 3A command types with concurrency, SoD and atomic evidence', async () => {
    if (!commandService) throw new Error('Command service is unavailable.')
    const suffix = randomUUID()
    const content = createContent(suffix)
    const createAuthority = authority(authorId, authorToken)
    const createdRaw = await commandService.createQuestion(
      createAuthority,
      content
    )
    const created = assertCreateAdminQuestionResponse(content, createdRaw)
    const createdVersionId = created.questionVersionId
    if (!createdVersionId) throw new Error('Created version ID is unavailable.')

    const competingRequests = await Promise.all([
      loadUpdateRequest({
        expectedRowVersion: 1,
        questionText: `${content.questionText} 동시 수정 A`,
        versionId: createdVersionId
      }),
      loadUpdateRequest({
        expectedRowVersion: 1,
        questionText: `${content.questionText} 동시 수정 B`,
        versionId: createdVersionId
      })
    ])
    const updateAuthorities = [
      authority(authorId, authorToken),
      authority(authorId, authorToken)
    ] as const
    const outcomes = await Promise.allSettled(
      competingRequests.map((request, index) =>
        commandService!.updateVersion(
          updateAuthorities[index]!,
          createdVersionId,
          request
        )
      )
    )
    const winnerIndex = outcomes.findIndex(
      (outcome) => outcome.status === 'fulfilled'
    )
    const loser = outcomes.find((outcome) => outcome.status === 'rejected')
    expect(
      outcomes.filter(({ status }) => status === 'fulfilled')
    ).toHaveLength(1)
    expect(outcomes.filter(({ status }) => status === 'rejected')).toHaveLength(
      1
    )
    if (winnerIndex < 0 || !loser || loser.status !== 'rejected') {
      throw new Error('Concurrent update winner/loser is unavailable.')
    }
    assertUpdateQuestionVersionResponse(
      { versionId: createdVersionId },
      competingRequests[winnerIndex],
      (
        outcomes[
          winnerIndex
        ] as PromiseFulfilledResult<AdminQuestionMutationResult>
      ).value
    )
    const loserError: unknown = loser.reason
    expect(loserError).toBeInstanceOf(ApplicationError)
    expect(loserError).toMatchObject({ code: 'VERSION_CONFLICT' })

    const reviewRequest = requestContentReviewRequestSchema.parse({
      expectedRowVersion: 2,
      comment: '실제 DB 검수를 요청합니다.'
    })
    const reviewAuthority = authority(authorId, authorToken)
    const reviewRequested = assertRequestContentReviewResponse(
      { versionId: createdVersionId },
      reviewRequest,
      await commandService.requestReview(
        reviewAuthority,
        createdVersionId,
        reviewRequest
      )
    )
    expect(reviewRequested.versionStatus).toBe('IN_REVIEW')

    const beforeSelfDecision = await readVersionWriteCounts(createdVersionId)
    const selfChangeRequest = requestQuestionChangesRequestSchema.parse({
      expectedRowVersion: 3,
      reason: '작성자 본인의 검수 결정을 거부합니다.'
    })
    await expect(
      commandService.requestChanges(
        authority(authorId, authorToken),
        createdVersionId,
        selfChangeRequest
      )
    ).rejects.toMatchObject({
      code: 'SEPARATION_OF_DUTIES_VIOLATION',
      adminDisposition: 'DEFINITE_ROLLBACK'
    })
    expect(await readVersionWriteCounts(createdVersionId)).toEqual(
      beforeSelfDecision
    )

    const changeRequest = requestQuestionChangesRequestSchema.parse({
      expectedRowVersion: 3,
      reason: '해설 근거 보완',
      comment: '근거를 더 명확히 적어 주세요.'
    })
    const changeAuthority = authority(reviewerId, reviewerToken)
    assertRequestQuestionChangesResponse(
      { versionId: createdVersionId },
      changeRequest,
      await commandService.requestChanges(
        changeAuthority,
        createdVersionId,
        changeRequest
      )
    )

    const revisedRequest = await loadUpdateRequest({
      expectedRowVersion: 4,
      questionText: `${content.questionText} 검수 반영`,
      versionId: createdVersionId
    })
    const revisedAuthority = authority(authorId, authorToken)
    assertUpdateQuestionVersionResponse(
      { versionId: createdVersionId },
      revisedRequest,
      await commandService.updateVersion(
        revisedAuthority,
        createdVersionId,
        revisedRequest
      )
    )

    const rereviewRequest = requestContentReviewRequestSchema.parse({
      expectedRowVersion: 5
    })
    const rereviewAuthority = authority(authorId, authorToken)
    assertRequestContentReviewResponse(
      { versionId: createdVersionId },
      rereviewRequest,
      await commandService.requestReview(
        rereviewAuthority,
        createdVersionId,
        rereviewRequest
      )
    )

    const versionContent = createContent(`new-version-${randomUUID()}`)
    const createVersionRequest = createAdminQuestionVersionRequestSchema.parse({
      ...versionContent,
      expectedQuestionRowVersion: 1
    })
    const createVersionAuthority = authority(authorId, authorToken)
    const createdVersion = assertCreateAdminQuestionVersionResponse(
      { questionId: baseQuestionId },
      createVersionRequest,
      await commandService.createVersion(
        createVersionAuthority,
        baseQuestionId,
        createVersionRequest
      )
    )
    expect(createdVersion).toMatchObject({
      questionId: baseQuestionId,
      questionRowVersion: 2,
      versionStatus: 'DRAFT',
      versionRowVersion: 1
    })

    const successfulAuthorities = [
      createAuthority,
      updateAuthorities[winnerIndex]!,
      reviewAuthority,
      changeAuthority,
      revisedAuthority,
      rereviewAuthority,
      createVersionAuthority
    ]
    const successfulRequestIds = successfulAuthorities.map(
      ({ requestId }) => requestId
    )
    const evidence = await adminClient.query<{
      auditCount: number
      environmentCount: number
      intentCount: number
      reviewCount: number
    }>(
      `SELECT
         (SELECT COUNT(*)::int FROM "AdminAuditLog"
          WHERE "requestId" = ANY($1::uuid[])) AS "auditCount",
         (SELECT COUNT(*)::int FROM "AdminAuditLog"
          WHERE "requestId" = ANY($1::uuid[]) AND "environment" = 'TEST')
            AS "environmentCount",
         (SELECT COUNT(*)::int FROM "ContentReview"
          WHERE "questionVersionId" = $2) AS "reviewCount",
         (SELECT COUNT(*)::int FROM "OperationIntent"
          WHERE "requestId" = ANY($1::uuid[])) AS "intentCount"`,
      [successfulRequestIds, createdVersionId]
    )
    expect(evidence.rows).toEqual([
      {
        auditCount: 7,
        environmentCount: 7,
        intentCount: 0,
        reviewCount: 3
      }
    ])

    const finalState = await adminClient.query<{
      fingerprint: string
      optionCount: number
      rowVersion: number
      status: string
      tagCount: number
    }>(
      `SELECT version."status", version."rowVersion",
         version."contentFingerprint" AS fingerprint,
         (SELECT COUNT(*)::int FROM "QuestionOption"
          WHERE "questionVersionId" = version."id") AS "optionCount",
         (SELECT COUNT(*)::int FROM "QuestionVersionTag"
          WHERE "questionVersionId" = version."id") AS "tagCount"
       FROM "QuestionVersion" AS version WHERE version."id" = $1`,
      [createdVersionId]
    )
    expect(finalState.rows).toEqual([
      expect.objectContaining({
        status: 'IN_REVIEW',
        rowVersion: 6,
        optionCount: 4,
        tagCount: 1,
        fingerprint: createHash('sha256')
          .update(
            createQuestionDuplicateIdentityKey({
              correctOptionText:
                revisedRequest.options.find(
                  ({ id }) => id === revisedRequest.correctOptionId
                )?.text ?? '',
              optionTexts: revisedRequest.options.map(({ text }) => text),
              passage: revisedRequest.passage,
              questionText: revisedRequest.questionText,
              questionType: revisedRequest.questionType,
              subject: revisedRequest.subject
            }),
            'utf8'
          )
          .digest('hex')
      })
    ])
    expect(finalState.rows[0]?.fingerprint).not.toBe('0'.repeat(64))

    const beforeDuplicate = await adminClient.query<{
      audit: number
      question: number
      review: number
      version: number
    }>(
      `SELECT
         (SELECT COUNT(*)::int FROM "Question") AS question,
         (SELECT COUNT(*)::int FROM "QuestionVersion") AS version,
         (SELECT COUNT(*)::int FROM "ContentReview") AS review,
         (SELECT COUNT(*)::int FROM "AdminAuditLog") AS audit`
    )
    await expect(
      commandService.createQuestion(
        authority(authorId, authorToken),
        versionContent
      )
    ).rejects.toMatchObject({
      code: 'DUPLICATE_QUESTION_CONTENT',
      adminDisposition: 'NO_TX'
    })
    expect(
      await adminClient.query<{
        audit: number
        question: number
        review: number
        version: number
      }>(
        `SELECT
           (SELECT COUNT(*)::int FROM "Question") AS question,
           (SELECT COUNT(*)::int FROM "QuestionVersion") AS version,
           (SELECT COUNT(*)::int FROM "ContentReview") AS review,
           (SELECT COUNT(*)::int FROM "AdminAuditLog") AS audit`
      )
    ).toMatchObject({ rows: beforeDuplicate.rows })
  }, 60_000)

  it('publishes a batch item by item and reports per-item outcomes (#491)', async () => {
    if (!commandService) throw new Error('Command service is unavailable.')

    const first = await prepareApprovedQuestion(`batch-a-${randomUUID()}`)
    const second = await prepareApprovedQuestion(`batch-b-${randomUUID()}`)
    const missingId = randomUUID()
    const batchAuthority = authority(authorId, authorToken)

    const response = await commandService.publishVersionBatch(batchAuthority, {
      items: [
        {
          questionVersionId: first.versionId,
          expectedRowVersion: first.versionRowVersion
        },
        {
          questionVersionId: second.versionId,
          expectedRowVersion: second.versionRowVersion + 1
        },
        { questionVersionId: missingId, expectedRowVersion: 1 }
      ]
    })

    expect(response.publishedCount).toBe(1)
    expect(response.items).toEqual([
      {
        questionVersionId: first.versionId,
        result: 'PUBLISHED',
        rowVersion: first.versionRowVersion + 1
      },
      {
        questionVersionId: second.versionId,
        result: 'VERSION_CONFLICT',
        rowVersion: null
      },
      { questionVersionId: missingId, result: 'NOT_FOUND', rowVersion: null }
    ])
    const statuses = await adminClient.query<{ id: string; status: string }>(
      `SELECT "id", "status"::text AS "status" FROM "QuestionVersion"
         WHERE "id" = ANY($1::uuid[]) ORDER BY "id"`,
      [[first.versionId, second.versionId]]
    )
    expect(
      Object.fromEntries(statuses.rows.map((row) => [row.id, row.status]))
    ).toEqual({
      [first.versionId]: 'PUBLISHED',
      [second.versionId]: 'APPROVED'
    })

    const again = await commandService.publishVersionBatch(
      authority(authorId, authorToken),
      {
        items: [
          {
            questionVersionId: first.versionId,
            expectedRowVersion: first.versionRowVersion + 1
          }
        ]
      }
    )
    expect(again).toEqual({
      publishedCount: 0,
      items: [
        {
          questionVersionId: first.versionId,
          result: 'NOT_REVIEWED',
          rowVersion: null
        }
      ]
    })
  })

  it('approves a batch item by item with the single approval audit (#709)', async () => {
    if (!commandService) throw new Error('Command service is unavailable.')

    const inReview = async (suffix: string) => {
      const content = createContent(suffix)
      const created = assertCreateAdminQuestionResponse(
        content,
        await commandService!.createQuestion(
          authority(authorId, authorToken),
          content
        )
      )
      const versionId = created.questionVersionId
      if (!versionId) throw new Error('Created version ID is unavailable.')
      const request = requestContentReviewRequestSchema.parse({
        expectedRowVersion: created.versionRowVersion
      })
      const reviewed = assertRequestContentReviewResponse(
        { versionId },
        request,
        await commandService!.requestReview(
          authority(authorId, authorToken),
          versionId,
          request
        )
      )
      return { versionId, rowVersion: reviewed.versionRowVersion ?? 0 }
    }
    const first = await inReview(`approve-a-${randomUUID()}`)
    const second = await inReview(`approve-b-${randomUUID()}`)
    const approved = await prepareApprovedQuestion(`approve-c-${randomUUID()}`)
    const missingId = randomUUID()
    const batchAuthority = authority(reviewerId, reviewerToken)

    const response = await commandService.approveVersionBatch(batchAuthority, {
      items: [
        {
          questionVersionId: first.versionId,
          expectedRowVersion: first.rowVersion
        },
        {
          questionVersionId: second.versionId,
          expectedRowVersion: second.rowVersion + 1
        },
        {
          questionVersionId: approved.versionId,
          expectedRowVersion: approved.versionRowVersion
        },
        { questionVersionId: missingId, expectedRowVersion: 1 }
      ]
    })

    expect(response).toEqual({
      approvedCount: 1,
      items: [
        {
          questionVersionId: first.versionId,
          result: 'APPROVED',
          rowVersion: first.rowVersion + 1
        },
        {
          questionVersionId: second.versionId,
          result: 'VERSION_CONFLICT',
          rowVersion: null
        },
        {
          questionVersionId: approved.versionId,
          result: 'NOT_IN_REVIEW',
          rowVersion: null
        },
        { questionVersionId: missingId, result: 'NOT_FOUND', rowVersion: null }
      ]
    })
    const statuses = await adminClient.query<{ id: string; status: string }>(
      `SELECT "id", "status"::text AS "status" FROM "QuestionVersion"
         WHERE "id" = ANY($1::uuid[])`,
      [[first.versionId, second.versionId]]
    )
    expect(
      Object.fromEntries(statuses.rows.map((row) => [row.id, row.status]))
    ).toEqual({
      [first.versionId]: 'APPROVED',
      [second.versionId]: 'IN_REVIEW'
    })
    const evidence = await adminClient.query<{
      approvalCount: number
      auditCount: number
      reviews: string[]
    }>(
      `SELECT
         COUNT(*)::int AS "auditCount",
         COUNT(*) FILTER (WHERE "command" = 'APPROVAL')::int
           AS "approvalCount",
         (SELECT array_agg("action"::text) FROM "ContentReview"
          WHERE "requestId" = $1) AS "reviews"
       FROM "AdminAuditLog" WHERE "requestId" = $1`,
      [batchAuthority.requestId]
    )
    expect(evidence.rows[0]).toMatchObject({
      approvalCount: 1,
      reviews: ['APPROVED']
    })
  })

  it('retires a batch all or nothing with one RETIREMENT audit per item (JLP-816)', async () => {
    if (!commandService) throw new Error('Command service is unavailable.')

    const published = async (suffix: string) => {
      const approved = await prepareApprovedQuestion(suffix)
      const result = await commandService!.publishVersion(
        authority(authorId, authorToken),
        approved.versionId,
        publishQuestionVersionRequestSchema.parse({
          expectedRowVersion: approved.versionRowVersion,
          expectedQuestionRowVersion: approved.questionRowVersion
        })
      )
      return {
        questionId: approved.questionId,
        questionRowVersion: result.questionRowVersion,
        versionId: approved.versionId,
        versionRowVersion: result.versionRowVersion ?? 0
      }
    }
    const first = await published(`retire-a-${randomUUID()}`)
    const second = await published(`retire-b-${randomUUID()}`)
    const third = await published(`retire-c-${randomUUID()}`)
    const notPublished = await prepareApprovedQuestion(
      `retire-d-${randomUUID()}`
    )
    const item = (target: {
      versionId: string
      versionRowVersion: number
    }) => ({
      questionVersionId: target.versionId,
      expectedRowVersion: target.versionRowVersion
    })
    const readStatuses = async () => {
      const rows = await adminClient.query<{ id: string; status: string }>(
        `SELECT "id", "status"::text AS "status" FROM "QuestionVersion"
           WHERE "id" = ANY($1::uuid[])`,
        [[first.versionId, second.versionId, third.versionId]]
      )
      return Object.fromEntries(rows.rows.map((row) => [row.id, row.status]))
    }
    const allPublished = {
      [first.versionId]: 'PUBLISHED',
      [second.versionId]: 'PUBLISHED',
      [third.versionId]: 'PUBLISHED'
    }

    // One bad item rolls back the whole batch, including the valid first item.
    for (const [bad, code] of [
      [
        { ...item(second), expectedRowVersion: second.versionRowVersion + 1 },
        'VERSION_CONFLICT'
      ],
      [item(notPublished), 'INVALID_STATE_TRANSITION'],
      [
        { questionVersionId: randomUUID(), expectedRowVersion: 1 },
        'RESOURCE_NOT_FOUND'
      ]
    ] as const) {
      const failed = authority(authorId, authorToken)
      await expect(
        commandService.retireVersionBatch(failed, {
          items: [item(first), bad]
        })
      ).rejects.toMatchObject({ code, adminDisposition: 'DEFINITE_ROLLBACK' })
      expect(await readStatuses()).toEqual(allPublished)
      const audits = await adminClient.query(
        `SELECT 1 FROM "AdminAuditLog" WHERE "requestId" = $1`,
        [failed.requestId]
      )
      expect(audits.rowCount).toBe(0)
    }

    const batchAuthority = authority(authorId, authorToken)
    const response = await commandService.retireVersionBatch(batchAuthority, {
      items: [item(first), item(second), item(third)]
    })
    expect(response).toEqual({
      retiredCount: 3,
      items: [first, second, third].map((target) => ({
        questionId: target.questionId,
        questionVersionId: target.versionId,
        questionRowVersion: target.questionRowVersion + 1,
        rowVersion: target.versionRowVersion + 1
      }))
    })
    expect(await readStatuses()).toEqual({
      [first.versionId]: 'RETIRED',
      [second.versionId]: 'RETIRED',
      [third.versionId]: 'RETIRED'
    })
    // Hidden, not archived: the question stays ACTIVE without a published version.
    const questions = await adminClient.query<{
      lifecycleStatus: string
      currentPublishedVersionId: string | null
    }>(
      `SELECT "lifecycleStatus"::text AS "lifecycleStatus",
              "currentPublishedVersionId"
         FROM "Question" WHERE "id" = ANY($1::uuid[])`,
      [[first.questionId, second.questionId, third.questionId]]
    )
    expect(questions.rows).toEqual(
      Array.from({ length: 3 }, () => ({
        lifecycleStatus: 'ACTIVE',
        currentPublishedVersionId: null
      }))
    )
    const evidence = await adminClient.query<{
      command: string
      operationId: string
      targetId: string
    }>(
      `SELECT "command"::text AS "command", "operationId"::text AS "operationId",
              "targetId"::text AS "targetId"
         FROM "AdminAuditLog" WHERE "requestId" = $1`,
      [batchAuthority.requestId]
    )
    expect(evidence.rows.map((row) => row.command)).toEqual([
      'RETIREMENT',
      'RETIREMENT',
      'RETIREMENT'
    ])
    expect(new Set(evidence.rows.map((row) => row.operationId)).size).toBe(1)
    expect(evidence.rows.map((row) => row.targetId).sort()).toEqual(
      [first.versionId, second.versionId, third.versionId].sort()
    )
    const reviews = await adminClient.query<{ action: string; reason: string }>(
      `SELECT "action"::text AS "action", "reason" FROM "ContentReview"
         WHERE "requestId" = $1`,
      [batchAuthority.requestId]
    )
    expect(reviews.rows).toEqual(
      Array.from({ length: 3 }, () => ({
        action: 'RETIRED',
        reason: 'PUBLISHED_RETIREMENT'
      }))
    )
  })

  it('edits a shared passage for its whole group in one transaction (#1196)', async () => {
    if (!commandService) throw new Error('Command service is unavailable.')
    const service = commandService
    const own = () => authority(authorId, authorToken)
    const tag = await adminClient.query<{ label: string }>(
      `SELECT "label" FROM "Tag"
       WHERE "subject" = 'READING' OR "subject" IS NULL
       ORDER BY ("subject" IS NULL), "normalizedName" COLLATE "C"
       LIMIT 1`
    )
    const readingTag = tag.rows[0]?.label
    if (!readingTag) throw new Error('A reading tag is unavailable.')
    const readingContent = (
      suffix: string,
      passage: string
    ): CreateAdminQuestionRequest =>
      createAdminQuestionRequestSchema.parse({
        level: 'N5',
        subject: 'READING',
        questionType: 'SHORT_READING',
        difficulty: 'NORMAL',
        questionText: `本文の内容に合うものを選んでください。${suffix}`,
        passage,
        explanationKo: `지문 고치기 통합 해설 ${suffix}`,
        explanationJa: null,
        tagNames: [readingTag],
        options: [
          { clientOptionKey: 'a', text: `ただしい-${suffix}` },
          { clientOptionKey: 'b', text: `ちがう-${suffix}` },
          { clientOptionKey: 'c', text: `わからない-${suffix}` },
          { clientOptionKey: 'd', text: `どれでもない-${suffix}` }
        ],
        correctOptionKey: 'b'
      })
    const publishReading = async (suffix: string, passage: string) => {
      const content = readingContent(suffix, passage)
      const created = await service.createQuestion(own(), content)
      const versionId = created.questionVersionId!
      const inReview = await service.requestReview(
        own(),
        versionId,
        requestContentReviewRequestSchema.parse({
          expectedRowVersion: created.versionRowVersion
        })
      )
      const approved = await service.approveVersion(
        authority(reviewerId, reviewerToken),
        versionId,
        approveQuestionVersionRequestSchema.parse({
          expectedRowVersion: inReview.versionRowVersion
        })
      )
      const published = await service.publishVersion(
        own(),
        versionId,
        publishQuestionVersionRequestSchema.parse({
          expectedRowVersion: approved.versionRowVersion,
          expectedQuestionRowVersion: approved.questionRowVersion
        })
      )
      expect(published.versionStatus).toBe('PUBLISHED')
      return { questionId: created.questionId, versionId, published }
    }
    const readPlace = async (versionId: string) => {
      const result = await adminClient.query<{
        passageId: string
        passageOrder: number
        status: string
      }>(
        `SELECT "passageId", "passageOrder", "status"::text AS "status"
         FROM "QuestionVersion" WHERE "id" = $1`,
        [versionId]
      )
      const row = result.rows[0]
      if (!row) throw new Error('Version place is unavailable.')
      return row
    }
    const readQuestionRowVersion = async (questionId: string) => {
      const result = await adminClient.query<{ rowVersion: number }>(
        `SELECT "rowVersion" FROM "Question" WHERE "id" = $1`,
        [questionId]
      )
      return result.rows[0]!.rowVersion
    }

    const suffix = randomUUID()
    const oldText = `共有本文-${suffix}。きょうは あめです。`
    const first = await publishReading(`first-${suffix}`, oldText)
    const second = await publishReading(`second-${suffix}`, oldText)
    const firstPlace = await readPlace(first.versionId)
    const secondPlace = await readPlace(second.versionId)
    expect(secondPlace.passageId).toBe(firstPlace.passageId)
    expect([firstPlace.passageOrder, secondPlace.passageOrder]).toEqual([1, 2])
    const passageId = firstPlace.passageId
    const expectedQuestions = async () => [
      {
        questionId: first.questionId,
        expectedQuestionRowVersion: await readQuestionRowVersion(
          first.questionId
        )
      },
      {
        questionId: second.questionId,
        expectedQuestionRowVersion: await readQuestionRowVersion(
          second.questionId
        )
      }
    ]
    const edit = async (
      targetPassageId: string,
      text: string,
      items: unknown
    ) =>
      service.editPassage(
        own(),
        targetPassageId,
        editReadingPassageRequestSchema.parse({
          text,
          expectedQuestions: items
        })
      )

    const reader = createAdminQuestionService(
      createPrismaAdminQuestionRepository(applicationRuntime!.client)
    )
    const groupOf = async (versionId: string) =>
      previewQuestionVersionResponseSchema.parse(
        await reader.previewVersion(versionId)
      ).passageGroup
    const published = await groupOf(first.versionId)
    expect(published).toMatchObject({ passageId, editing: false })
    expect(
      published?.questions.map(
        ({ questionId, passageOrder, openVersionId }) => [
          questionId,
          passageOrder,
          openVersionId
        ]
      )
    ).toEqual([
      [first.questionId, 1, null],
      [second.questionId, 2, null]
    ])

    const before = await expectedQuestions()
    await expect(
      edit(randomUUID(), `${oldText}!`, before)
    ).rejects.toMatchObject({
      code: 'RESOURCE_NOT_FOUND',
      adminDisposition: 'NO_TX'
    })
    await expect(edit(passageId, oldText, before)).rejects.toMatchObject({
      code: 'VALIDATION_ERROR',
      adminDisposition: 'NO_TX',
      fieldErrors: { text: ['지금 지문과 같은 글자입니다.'] }
    })
    await expect(
      edit(passageId, `${oldText}!`, [
        before[0],
        { ...before[1]!, expectedQuestionRowVersion: 999 }
      ])
    ).rejects.toMatchObject({
      code: 'VERSION_CONFLICT',
      adminDisposition: 'NO_TX'
    })

    const newText = `共有本文-${suffix}。きょうは はれです。`
    const request = editReadingPassageRequestSchema.parse({
      text: newText,
      expectedQuestions: before
    })
    const edited = assertEditReadingPassageResponse(
      { passageId },
      request,
      await service.editPassage(own(), passageId, request)
    )
    expect(edited.items.map((item) => item.questionId)).toEqual([
      first.questionId,
      second.questionId
    ])
    expect(edited.passageId).not.toBe(passageId)
    const newPlaces = await Promise.all(
      edited.items.map((item) => readPlace(item.versionId))
    )
    expect(newPlaces).toEqual([
      { passageId: edited.passageId, passageOrder: 1, status: 'DRAFT' },
      { passageId: edited.passageId, passageOrder: 2, status: 'DRAFT' }
    ])
    const replacement = await adminClient.query<{
      replacesPassageId: string | null
      text: string
    }>(
      `SELECT "replacesPassageId", "text" FROM "ReadingPassage"
       WHERE "id" = $1`,
      [edited.passageId]
    )
    expect(replacement.rows).toEqual([
      { replacesPassageId: passageId, text: newText }
    ])
    // The copies keep the published question, options, answer and tags.
    const copied = await adminClient.query<{
      questionText: string
      options: string[]
      correct: string
      tags: string[]
    }>(
      `SELECT version."questionText",
         array_agg(option."text" ORDER BY option."ordinal") AS "options",
         (SELECT correct."text" FROM "QuestionOption" AS correct
          WHERE correct."id" = version."correctOptionId") AS "correct",
         (SELECT array_agg(assignment."tagId"::text ORDER BY assignment."tagId")
          FROM "QuestionVersionTag" AS assignment
          WHERE assignment."questionVersionId" = version."id") AS "tags"
       FROM "QuestionVersion" AS version
       JOIN "QuestionOption" AS option
         ON option."questionVersionId" = version."id"
       WHERE version."id" = ANY($1::uuid[])
       GROUP BY version."id", version."questionText", version."correctOptionId"
       ORDER BY version."passageOrder"`,
      [[first.versionId, edited.items[0]!.versionId]]
    )
    expect(copied.rows).toHaveLength(2)
    expect(copied.rows[1]).toEqual(copied.rows[0])
    const audits = await adminClient.query<{ targetId: string }>(
      `SELECT "targetId" FROM "AdminAuditLog"
       WHERE "command" = 'QUESTION_VERSION_CREATE'
         AND "targetId" = ANY($1::uuid[])`,
      [edited.items.map((item) => item.versionId)]
    )
    expect(audits.rows).toHaveLength(2)

    // The admin preview shows the open group on the new passage and the
    // drafts on the old one.
    const editing = await groupOf(edited.items[1]!.versionId)
    expect(editing).toMatchObject({
      passageId: edited.passageId,
      editing: true
    })
    expect(
      editing?.questions.map(({ questionId, openVersionStatus }) => [
        questionId,
        openVersionStatus
      ])
    ).toEqual([
      [first.questionId, 'DRAFT'],
      [second.questionId, 'DRAFT']
    ])
    expect(
      (await groupOf(first.versionId))?.questions.map(
        ({ openVersionId }) => openVersionId
      )
    ).toEqual(edited.items.map((item) => item.versionId))

    // An import cannot join the replaced passage or the open edit group.
    for (const text of [oldText, newText]) {
      const late = await workflowCommandService!.validateImport({
        items: [
          {
            clientItemId: `late-${suffix}-${text.length}`,
            content: readingContent(`late-${text}`, text)
          }
        ]
      })
      expect(late.errors).toContainEqual(
        expect.objectContaining({
          itemIndex: 0,
          fieldPath: '/items/0/content/passage',
          code: 'INVALID_READING_PASSAGE'
        })
      )
    }

    // A new question cannot join either passage, but a group draft keeps
    // its own passage when edited (#1196 QA).
    for (const text of [oldText, newText]) {
      await expect(
        service.createQuestion(own(), readingContent(`join-${text}`, text))
      ).rejects.toMatchObject({
        code: 'VALIDATION_ERROR',
        adminDisposition: 'NO_TX',
        fieldErrors: { passage: [expect.any(String)] }
      })
    }
    const draftOptions = await adminClient.query<{
      id: string
      ordinal: number
      text: string
    }>(
      `SELECT option."id", option."ordinal", option."text"
       FROM "QuestionOption" AS option
       WHERE option."questionVersionId" = $1
       ORDER BY option."ordinal"`,
      [edited.items[0]!.versionId]
    )
    const draftCorrect = await adminClient.query<{ id: string }>(
      `SELECT "correctOptionId" AS "id" FROM "QuestionVersion" WHERE "id" = $1`,
      [edited.items[0]!.versionId]
    )
    const firstContent = readingContent(`first-${suffix}`, newText)
    const updated = await service.updateVersion(
      own(),
      edited.items[0]!.versionId,
      updateQuestionVersionRequestSchema.parse({
        level: firstContent.level,
        subject: firstContent.subject,
        questionType: firstContent.questionType,
        difficulty: firstContent.difficulty,
        questionText: firstContent.questionText,
        passage: newText,
        explanationKo: `${firstContent.explanationKo} 고침`,
        explanationJa: null,
        tagNames: firstContent.tagNames,
        options: draftOptions.rows,
        correctOptionId: draftCorrect.rows[0]!.id,
        expectedRowVersion: 1
      })
    )
    expect(updated.versionRowVersion).toBe(2)

    // A second edit waits until the open drafts are cleared.
    await expect(
      edit(passageId, `${newText}!`, await expectedQuestions())
    ).rejects.toMatchObject({
      code: 'VALIDATION_ERROR',
      adminDisposition: 'NO_TX',
      fieldErrors: {
        expectedQuestions: [first.questionId, second.questionId]
      }
    })
    // The stale row versions from before the edit conflict.
    await expect(edit(passageId, `${newText}!`, before)).rejects.toMatchObject({
      code: 'VERSION_CONFLICT'
    })

    // New questions on one new text are not a group: each moves alone.
    const loneText = `新規本文-${suffix}。`
    const loneA = await service.createQuestion(
      own(),
      readingContent(`lone-a-${suffix}`, loneText)
    )
    const loneB = await service.createQuestion(
      own(),
      readingContent(`lone-b-${suffix}`, loneText)
    )
    await service.requestReview(
      own(),
      loneA.questionVersionId!,
      requestContentReviewRequestSchema.parse({
        expectedRowVersion: loneA.versionRowVersion
      })
    )
    expect([
      (await readPlace(loneA.questionVersionId!)).status,
      (await readPlace(loneB.questionVersionId!)).status
    ]).toEqual(['IN_REVIEW', 'DRAFT'])
    expect(await groupOf(loneA.questionVersionId!)).toMatchObject({
      editing: false
    })

    // A passage only one question uses is edited in the question editor.
    const single = await publishReading(
      `single-${suffix}`,
      `単独本文-${suffix}。`
    )
    const singlePlace = await readPlace(single.versionId)
    await expect(
      edit(singlePlace.passageId, `単独本文-${suffix}。!`, [
        {
          questionId: single.questionId,
          expectedQuestionRowVersion: single.published.questionRowVersion
        },
        { questionId: randomUUID(), expectedQuestionRowVersion: 1 }
      ])
    ).rejects.toMatchObject({
      code: 'INVALID_STATE_TRANSITION',
      adminDisposition: 'NO_TX'
    })

    // Review of one draft moves the whole passage group (stage B).
    const firstDraft = edited.items[0]!
    await service.requestReview(
      own(),
      firstDraft.versionId,
      requestContentReviewRequestSchema.parse({ expectedRowVersion: 2 })
    )
    expect(
      (
        await Promise.all(edited.items.map((item) => readPlace(item.versionId)))
      ).map((place) => place.status)
    ).toEqual(['IN_REVIEW', 'IN_REVIEW'])
  })

  it('lets a single operator approve, withdraw and publish their own version (JLP-704)', async () => {
    if (!commandService) throw new Error('Command service is unavailable.')
    const own = authority(authorId, authorToken)
    const created = await createDraftQuestion(`self-${randomUUID()}`)
    const versionId = created.questionVersionId
    if (!versionId) throw new Error('Created version ID is unavailable.')
    const review = async (expectedRowVersion: number) =>
      commandService!.requestReview(
        own,
        versionId,
        requestContentReviewRequestSchema.parse({ expectedRowVersion })
      )
    const approve = async (expectedRowVersion: number) =>
      commandService!.approveVersion(
        own,
        versionId,
        approveQuestionVersionRequestSchema.parse({ expectedRowVersion })
      )

    const firstReview = await review(created.versionRowVersion!)
    const firstApproval = await approve(firstReview.versionRowVersion!)
    expect(firstApproval.versionStatus).toBe('APPROVED')

    const withdrawn = await commandService.withdrawApproval(
      own,
      versionId,
      withdrawQuestionApprovalRequestSchema.parse({
        expectedRowVersion: firstApproval.versionRowVersion,
        reason: '본인 승인 철회'
      })
    )
    expect(withdrawn.versionStatus).toBe('CHANGES_REQUESTED')

    const secondReview = await review(withdrawn.versionRowVersion!)
    const secondApproval = await approve(secondReview.versionRowVersion!)
    const published = await commandService.publishVersion(
      own,
      versionId,
      publishQuestionVersionRequestSchema.parse({
        expectedRowVersion: secondApproval.versionRowVersion,
        expectedQuestionRowVersion: secondApproval.questionRowVersion
      })
    )
    expect(published.versionStatus).toBe('PUBLISHED')

    const history = listQuestionVersionReviewsResponseSchema.parse(
      await createAdminQuestionService(
        createPrismaAdminQuestionRepository(applicationRuntime!.client)
      ).listReviews(versionId, { limit: 20 })
    )
    expect(
      history.items
        .filter(({ action }) =>
          ['APPROVED', 'APPROVAL_WITHDRAWN'].includes(action)
        )
        .map(({ action }) => action)
        .sort()
    ).toEqual(['APPROVAL_WITHDRAWN', 'APPROVED', 'APPROVED'])
  })

  it('keeps the former CMS trigger rules and audits every command in the API (#504 P4)', async () => {
    if (!commandService) throw new Error('Command service is unavailable.')
    const own = () => authority(authorId, authorToken)
    const other = () => authority(reviewerId, reviewerToken)
    // Former publish content rules: the API request schema rejects a version
    // with three options, a reading question without a passage, no tags, or
    // a correct option that is not one of its own options.
    const valid = createContent(`p4-publish-${randomUUID()}`)
    for (const [invalid, field] of [
      [{ ...valid, options: valid.options.slice(0, 3) }, 'options'],
      [
        {
          ...valid,
          subject: 'READING',
          questionType: 'SHORT_READING',
          passage: null
        },
        'passage'
      ],
      [{ ...valid, tagNames: [] }, 'tagNames'],
      [{ ...valid, correctOptionKey: 'z' }, 'correctOptionKey']
    ] as const) {
      const parsed = createAdminQuestionRequestSchema.safeParse(invalid)
      expect(parsed.success).toBe(false)
      expect(parsed.error?.issues.map(({ path }) => path[0])).toContain(field)
    }
    const created = await createDraftQuestion(`p4-rules-${randomUUID()}`)
    const versionId = created.questionVersionId
    if (!versionId) throw new Error('Created version ID is unavailable.')
    const draftRowVersion = created.versionRowVersion!
    const untouched = await readVersionWriteCounts(versionId)

    // Former finish check: only the locked live author updates content.
    await expect(
      commandService.updateVersion(
        other(),
        versionId,
        await loadUpdateRequest({
          expectedRowVersion: draftRowVersion,
          questionText: `p4 타인 수정 ${randomUUID()}`,
          versionId
        })
      )
    ).rejects.toMatchObject({ code: 'FORBIDDEN' })
    // Former evidence trigger: a review request comes from the author.
    await expect(
      commandService.requestReview(
        other(),
        versionId,
        requestContentReviewRequestSchema.parse({
          expectedRowVersion: draftRowVersion
        })
      )
    ).rejects.toMatchObject({ code: 'FORBIDDEN' })
    // Former arm/status-transition rule: a DRAFT cannot be approved.
    await expect(
      commandService.approveVersion(
        other(),
        versionId,
        approveQuestionVersionRequestSchema.parse({
          expectedRowVersion: draftRowVersion
        })
      )
    ).rejects.toMatchObject({ code: 'INVALID_STATE_TRANSITION' })
    // Former arm target check: a stale rowVersion conflicts.
    await expect(
      commandService.requestReview(
        own(),
        versionId,
        requestContentReviewRequestSchema.parse({
          expectedRowVersion: draftRowVersion + 1
        })
      )
    ).rejects.toMatchObject({ code: 'VERSION_CONFLICT' })
    expect(await readVersionWriteCounts(versionId)).toEqual(untouched)

    const reviewed = await commandService.requestReview(
      own(),
      versionId,
      requestContentReviewRequestSchema.parse({
        expectedRowVersion: draftRowVersion
      })
    )
    expect(reviewed.versionStatus).toBe('IN_REVIEW')
    // Former QuestionVersion trigger: reviewed content is immutable.
    const inReview = await readVersionWriteCounts(versionId)
    await expect(
      commandService.updateVersion(
        own(),
        versionId,
        await loadUpdateRequest({
          expectedRowVersion: reviewed.versionRowVersion!,
          questionText: `p4 검수 중 수정 ${randomUUID()}`,
          versionId
        })
      )
    ).rejects.toMatchObject({ code: 'QUESTION_VERSION_IMMUTABLE' })
    expect(await readVersionWriteCounts(versionId)).toEqual(inReview)

    const approved = await commandService.approveVersion(
      own(),
      versionId,
      approveQuestionVersionRequestSchema.parse({
        expectedRowVersion: reviewed.versionRowVersion
      })
    )
    const published = await commandService.publishVersion(
      own(),
      versionId,
      publishQuestionVersionRequestSchema.parse({
        expectedRowVersion: approved.versionRowVersion,
        expectedQuestionRowVersion: approved.questionRowVersion
      })
    )
    expect(published.versionStatus).toBe('PUBLISHED')
    const archived = await commandService.archiveQuestion(
      own(),
      created.questionId,
      archiveAdminQuestionRequestSchema.parse({
        expectedQuestionRowVersion: published.questionRowVersion,
        expectedOpenCandidateVersionId: null,
        expectedOpenCandidateRowVersion: null
      })
    )
    expect(archived.lifecycleStatus).toBe('ARCHIVED')
    // Former arm rule: commands on an ARCHIVED question are rejected.
    await expect(
      commandService.createVersion(
        own(),
        created.questionId,
        createAdminQuestionVersionRequestSchema.parse({
          ...createContent(`p4-archived-${randomUUID()}`),
          expectedQuestionRowVersion: archived.questionRowVersion
        })
      )
    ).rejects.toMatchObject({ code: 'INVALID_STATE_TRANSITION' })

    // Every successful command left its audit row in the same transaction,
    // and the read API re-verifies each API-computed contentDigest.
    const auditService = createAdminQuestionService(
      createPrismaAdminQuestionRepository(applicationRuntime!.client)
    )
    const audited = await Promise.all(
      [versionId, created.questionId].map((targetId) =>
        auditService.listAuditLog(
          listAdminAuditLogQuerySchema.parse({ targetId, limit: 20 })
        )
      )
    )
    const commands = new Set(
      audited.flatMap(({ items }) => items.map(({ command }) => command))
    )
    for (const command of [
      'QUESTION_CREATE',
      'REVIEW_REQUEST',
      'APPROVAL',
      'PUBLICATION',
      'QUESTION_ARCHIVE'
    ]) {
      expect(commands).toContain(command)
    }
    const operations = await adminClient.query<{ count: number }>(
      `SELECT COUNT(*)::int AS count FROM "AdminAuditLog" AS audit
        WHERE audit."targetId" IN ($1, $2)
          AND NOT EXISTS (
            SELECT 1 FROM "OperationIntent" AS intent
             WHERE intent."operationId" = audit."operationId"
          )`,
      [versionId, created.questionId]
    )
    expect(operations.rows[0]?.count).toBeGreaterThanOrEqual(5)
  })

  it('rejects a tag whose subject differs from the question (JLP-733)', async () => {
    if (!commandService || !workflowCommandService) {
      throw new Error('Command services are unavailable.')
    }
    const suffix = randomUUID().slice(0, 8)
    const grammarLabel = `jlp733 문법 ${suffix}`
    const vocabularyLabel = `jlp733 어휘 ${suffix}`
    await adminClient.query(
      `INSERT INTO "Tag" ("id", "label", "normalizedName", "key", "subject",
         "status", "updatedAt")
       VALUES ($1, $2, $2, $3, 'GRAMMAR', 'ACTIVE', clock_timestamp()),
         ($4, $5, $5, $6, 'VOCABULARY', 'ACTIVE', clock_timestamp())`,
      [
        randomUUID(),
        grammarLabel,
        `grammar.jlp733-${suffix}`,
        randomUUID(),
        vocabularyLabel,
        `vocab.jlp733-${suffix}`
      ]
    )
    try {
      const mismatched = {
        ...createContent(`jlp733-${suffix}`),
        tagNames: [vocabularyLabel, grammarLabel]
      }
      await expect(
        commandService.createQuestion(
          authority(authorId, authorToken),
          mismatched
        )
      ).rejects.toMatchObject({
        code: 'TAG_SUBJECT_MISMATCH',
        fieldErrors: { tagNames: ['태그 과목이 문제 과목과 같아야 합니다.'] }
      })
      const validation = await workflowCommandService.validateImport({
        items: [{ clientItemId: `jlp733-${suffix}`, content: mismatched }]
      })
      expect(validation.errors).toEqual([
        {
          itemIndex: 0,
          fieldPath: '/items/0/content/tagNames/1',
          code: 'TAG_SUBJECT_MISMATCH',
          message: '태그 과목이 문제 과목과 같아야 합니다.'
        }
      ])
      // A tag of the question's subject and a tag without a subject pass.
      const matched = await workflowCommandService.validateImport({
        items: [
          {
            clientItemId: `jlp733-ok-${suffix}`,
            content: { ...mismatched, tagNames: [vocabularyLabel, tagName] }
          }
        ]
      })
      expect(matched.errors).toEqual([])
      // #646 3b: a tags.v2.json key names its tag; a key and its own label
      // are one tag, and a key keeps the subject check.
      const byKey = (clientItemId: string, tagNames: string[]) =>
        workflowCommandService!.validateImport({
          items: [{ clientItemId, content: { ...mismatched, tagNames } }]
        })
      expect(
        (await byKey(`jlp733-key-${suffix}`, [`vocab.jlp733-${suffix}`])).errors
      ).toEqual([])
      expect(
        (
          await byKey(`jlp733-dup-${suffix}`, [
            `vocab.jlp733-${suffix}`,
            vocabularyLabel
          ])
        ).errors
      ).toMatchObject([
        { fieldPath: '/items/0/content/tagNames/1', code: 'DUPLICATE_TAG' }
      ])
      // #712: the repository holds the two-tag limit without the contract.
      await expect(
        byKey(`jlp733-three-${suffix}`, [
          vocabularyLabel,
          tagName,
          `grammar.jlp733-${suffix}`
        ])
      ).rejects.toMatchObject({
        code: 'IMPORT_VALIDATION_FAILED',
        fieldErrors: {
          '/items/0/content/tagNames': ['태그는 2개까지입니다.']
        }
      })
      expect(
        (await byKey(`jlp733-subject-${suffix}`, [`grammar.jlp733-${suffix}`]))
          .errors
      ).toMatchObject([
        {
          fieldPath: '/items/0/content/tagNames/0',
          code: 'TAG_SUBJECT_MISMATCH'
        }
      ])
      await expect(
        commandService.createQuestion(authority(authorId, authorToken), {
          ...mismatched,
          tagNames: [`vocab.jlp733-${suffix}`, vocabularyLabel]
        })
      ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' })
    } finally {
      await adminClient.query(
        `DELETE FROM "Tag" WHERE "label" = ANY($1::text[])`,
        [[grammarLabel, vocabularyLabel]]
      )
    }
  })

  it('executes publication, retirement and all archive shapes atomically', async () => {
    if (!commandService) throw new Error('Command service is unavailable.')

    const initial = await prepareApprovedQuestion(`publish-${randomUUID()}`)
    const publishRequest = publishQuestionVersionRequestSchema.parse({
      expectedRowVersion: initial.versionRowVersion,
      expectedQuestionRowVersion: initial.questionRowVersion
    })
    const publishAuthorities = [
      authority(authorId, authorToken),
      authority(authorId, authorToken)
    ] as const
    const publishOutcomes = await Promise.allSettled(
      publishAuthorities.map((commandAuthority) =>
        commandService!.publishVersion(
          commandAuthority,
          initial.versionId,
          publishRequest
        )
      )
    )
    const publishWinnerIndex = publishOutcomes.findIndex(
      ({ status }) => status === 'fulfilled'
    )
    const publishLoserIndex = publishOutcomes.findIndex(
      ({ status }) => status === 'rejected'
    )
    expect(
      publishOutcomes.filter(({ status }) => status === 'fulfilled')
    ).toHaveLength(1)
    expect(
      publishOutcomes.filter(({ status }) => status === 'rejected')
    ).toHaveLength(1)
    if (publishWinnerIndex < 0 || publishLoserIndex < 0) {
      throw new Error('Concurrent publication winner/loser is unavailable.')
    }
    const publishWinner = publishOutcomes[publishWinnerIndex]
    const publishLoser = publishOutcomes[publishLoserIndex]
    if (
      publishWinner?.status !== 'fulfilled' ||
      publishLoser?.status !== 'rejected'
    ) {
      throw new Error('Concurrent publication outcome is malformed.')
    }
    assertPublishQuestionVersionResponse(
      { versionId: initial.versionId },
      publishRequest,
      publishWinner.value
    )
    expect(publishLoser.reason).toBeInstanceOf(ApplicationError)
    expect(publishLoser.reason).toMatchObject({
      code: 'VERSION_CONFLICT',
      adminDisposition: 'DEFINITE_ROLLBACK'
    })
    expect(
      await readCommandEvidence(
        publishAuthorities[publishLoserIndex]!.requestId
      )
    ).toEqual({ audit: [], intents: 0, reviews: [] })

    const initialPublicationEvidence = await readCommandEvidence(
      publishAuthorities[publishWinnerIndex]!.requestId
    )
    expect(initialPublicationEvidence).toMatchObject({
      audit: [
        {
          command: 'PUBLICATION',
          changedFields: ['VERSION_STATUS', 'CURRENT_PUBLISHED_VERSION_ID'],
          metadata: { kind: 'NONE_V1' },
          contentDigestValid: true
        }
      ],
      intents: 0,
      reviews: [
        {
          action: 'PUBLISHED',
          counterpartActorId: reviewerId,
          fromState: 'APPROVED',
          reason: null,
          toState: 'PUBLISHED'
        }
      ]
    })

    const learnerSnapshot = await insertLearnerSnapshot(
      initial.questionId,
      initial.versionId
    )
    expect(
      await readLearnerSnapshot(
        initial.questionId,
        learnerSnapshot.studySessionId
      )
    ).toEqual(learnerSnapshot)
    const learnerContractsBeforeReplacement = await readActualLearnerContracts(
      initial.questionId,
      learnerSnapshot.studySessionId
    )
    expect(learnerContractsBeforeReplacement.publicQuestion).toMatchObject({
      id: initial.questionId,
      questionVersionId: initial.versionId
    })
    expect(
      learnerContractsBeforeReplacement.publicQuestions.items.find(
        ({ id }) => id === initial.questionId
      )
    ).toMatchObject({
      id: initial.questionId,
      questionVersionId: initial.versionId
    })
    expect(learnerContractsBeforeReplacement.bookmark).toMatchObject({
      id: learnerSnapshot.bookmarkId,
      questionId: initial.questionId,
      availability: 'AVAILABLE',
      question: { questionVersionId: initial.versionId }
    })
    expect(learnerContractsBeforeReplacement.wrongNote).toMatchObject({
      lastWrongQuestionVersionId: initial.versionId,
      currentReviewQuestionVersionId: initial.versionId,
      question: { questionVersionId: initial.versionId },
      wrongNote: { reviewAvailability: 'AVAILABLE' }
    })
    expect(
      learnerContractsBeforeReplacement.studySession.questions[0]?.question
        .questionVersionId
    ).toBe(initial.versionId)
    expect(learnerContractsBeforeReplacement.studyResult).toEqual({
      kind: 'NOT_FOUND'
    })
    const initialPractice = await createBookmarkPractice()
    expect(initialPractice.session.practiceContractVersion).toBe(2)
    const initialDraft = await adminClient.query<{
      revision: number
      answerCount: number
    }>(
      `SELECT draft."revision", COUNT(answer."studySessionQuestionId")::int AS "answerCount"
       FROM "StudyDraft" AS draft
       LEFT JOIN "StudyDraftAnswer" AS answer ON answer."studySessionId" = draft."studySessionId"
       WHERE draft."studySessionId" = $1
       GROUP BY draft."studySessionId", draft."revision"`,
      [initialPractice.session.id]
    )
    expect(initialDraft.rows).toEqual([{ revision: 0, answerCount: 1 }])
    expect(initialPractice.session.questions[0]?.question).toMatchObject({
      id: initial.questionId,
      questionVersionId: initial.versionId
    })

    const replacement = await prepareApprovedVersion(
      initial.questionId,
      initial.questionRowVersion + 1,
      `replacement-${randomUUID()}`
    )
    const replacementRequest = publishQuestionVersionRequestSchema.parse({
      expectedRowVersion: replacement.versionRowVersion,
      expectedQuestionRowVersion: replacement.questionRowVersion
    })
    const replacementAuthority = authority(authorId, authorToken)
    assertPublishQuestionVersionResponse(
      { versionId: replacement.versionId },
      replacementRequest,
      await commandService.publishVersion(
        replacementAuthority,
        replacement.versionId,
        replacementRequest
      )
    )
    const replacementEvidence = await readCommandEvidence(
      replacementAuthority.requestId
    )
    expect(replacementEvidence.audit).toEqual([
      expect.objectContaining({
        command: 'PUBLICATION',
        changedFields: ['VERSION_STATUS', 'CURRENT_PUBLISHED_VERSION_ID'],
        metadata: { kind: 'NONE_V1' },
        contentDigestValid: true
      })
    ])
    expect(replacementEvidence.intents).toBe(0)
    expect(replacementEvidence.reviews).toEqual(
      expect.arrayContaining([
        {
          action: 'PUBLISHED',
          counterpartActorId: reviewerId,
          fromState: 'APPROVED',
          reason: null,
          toState: 'PUBLISHED'
        },
        {
          action: 'RETIRED',
          counterpartActorId: null,
          fromState: 'PUBLISHED',
          reason: 'PUBLISHED_REPLACEMENT',
          toState: 'RETIRED'
        }
      ])
    )
    expect(replacementEvidence.reviews).toHaveLength(2)
    expect(
      await readLearnerSnapshot(
        initial.questionId,
        learnerSnapshot.studySessionId
      )
    ).toEqual(learnerSnapshot)
    const learnerContractsAfterReplacement = await readActualLearnerContracts(
      initial.questionId,
      learnerSnapshot.studySessionId
    )
    expect(learnerContractsAfterReplacement.publicQuestion).toMatchObject({
      id: initial.questionId,
      questionVersionId: replacement.versionId
    })
    expect(
      learnerContractsAfterReplacement.publicQuestions.items.find(
        ({ id }) => id === initial.questionId
      )
    ).toMatchObject({
      id: initial.questionId,
      questionVersionId: replacement.versionId
    })
    expect(learnerContractsAfterReplacement.bookmark).toMatchObject({
      id: learnerSnapshot.bookmarkId,
      createdAt: learnerContractsBeforeReplacement.storedBookmark.createdAt,
      availability: 'AVAILABLE',
      question: { questionVersionId: replacement.versionId }
    })
    expect(learnerContractsAfterReplacement.wrongNote).toMatchObject({
      lastWrongQuestionVersionId: initial.versionId,
      currentReviewQuestionVersionId: initial.versionId,
      question: { questionVersionId: initial.versionId },
      wrongNote: { reviewAvailability: 'AVAILABLE' }
    })
    expect(learnerContractsAfterReplacement.studySession).toEqual(
      learnerContractsBeforeReplacement.studySession
    )
    expect(learnerContractsAfterReplacement.studyResult).toEqual(
      learnerContractsBeforeReplacement.studyResult
    )
    const replacementPractice = await createBookmarkPractice()
    expect(replacementPractice.session.questions[0]?.question).toMatchObject({
      id: initial.questionId,
      questionVersionId: replacement.versionId
    })

    const openCandidateRequest = createAdminQuestionVersionRequestSchema.parse({
      ...createContent(`archive-candidate-${randomUUID()}`),
      expectedQuestionRowVersion: replacement.questionRowVersion + 1
    })
    const openCandidate = assertCreateAdminQuestionVersionResponse(
      { questionId: initial.questionId },
      openCandidateRequest,
      await commandService.createVersion(
        authority(authorId, authorToken),
        initial.questionId,
        openCandidateRequest
      )
    )
    const openCandidateId = openCandidate.questionVersionId
    if (!openCandidateId || openCandidate.versionRowVersion === null) {
      throw new Error('Open candidate identity is unavailable.')
    }
    const archiveBothRequest = archiveAdminQuestionRequestSchema.parse({
      expectedQuestionRowVersion: openCandidate.questionRowVersion,
      expectedOpenCandidateVersionId: openCandidateId,
      expectedOpenCandidateRowVersion: openCandidate.versionRowVersion
    })
    const archiveBothAuthorities = [
      authority(reviewerId, reviewerToken),
      authority(reviewerId, reviewerToken)
    ]
    const archiveBothOutcomes = await Promise.allSettled(
      archiveBothAuthorities.map((commandAuthority) =>
        commandService!.archiveQuestion(
          commandAuthority,
          initial.questionId,
          archiveBothRequest
        )
      )
    )
    expect(
      archiveBothOutcomes.filter(({ status }) => status === 'fulfilled')
    ).toHaveLength(1)
    const archiveBothWinnerIndex = archiveBothOutcomes.findIndex(
      ({ status }) => status === 'fulfilled'
    )
    const archiveBothLoserIndex = archiveBothOutcomes.findIndex(
      ({ status }) => status === 'rejected'
    )
    const archiveBothWinner = archiveBothOutcomes[archiveBothWinnerIndex]
    const archiveBothLoser = archiveBothOutcomes[archiveBothLoserIndex]
    if (
      archiveBothWinner?.status !== 'fulfilled' ||
      archiveBothLoser?.status !== 'rejected'
    ) {
      throw new Error('Concurrent archive outcome is malformed.')
    }
    assertArchiveAdminQuestionResponse(
      { questionId: initial.questionId },
      archiveBothRequest,
      archiveBothWinner.value
    )
    expect(archiveBothLoser.reason).toBeInstanceOf(ApplicationError)
    expect(archiveBothLoser.reason).toMatchObject({
      code: 'VERSION_CONFLICT',
      adminDisposition: 'DEFINITE_ROLLBACK'
    })
    expect(
      await readCommandEvidence(
        archiveBothAuthorities[archiveBothLoserIndex]!.requestId
      )
    ).toEqual({ audit: [], intents: 0, reviews: [] })
    const archiveBothAuthority = archiveBothAuthorities[archiveBothWinnerIndex]!
    const archiveBothEvidence = await readCommandEvidence(
      archiveBothAuthority.requestId
    )
    expect(archiveBothEvidence.audit).toEqual([
      expect.objectContaining({
        command: 'QUESTION_ARCHIVE',
        changedFields: [
          'LIFECYCLE_STATUS',
          'VERSION_STATUS',
          'CURRENT_PUBLISHED_VERSION_ID'
        ],
        metadata: {
          kind: 'QUESTION_ARCHIVE_V1',
          retiredPublishedCount: 1,
          abandonedCandidateCount: 1
        },
        contentDigestValid: true
      })
    ])
    expect(archiveBothEvidence.intents).toBe(0)
    expect(archiveBothEvidence.reviews).toEqual(
      expect.arrayContaining([
        {
          action: 'RETIRED',
          counterpartActorId: null,
          fromState: 'PUBLISHED',
          reason: 'QUESTION_ARCHIVE',
          toState: 'RETIRED'
        },
        {
          action: 'ARCHIVE_ABANDONED',
          counterpartActorId: authorId,
          fromState: 'DRAFT',
          reason: 'QUESTION_ARCHIVE',
          toState: 'RETIRED'
        }
      ])
    )
    expect(archiveBothEvidence.reviews).toHaveLength(2)

    const archivedAggregate = await adminClient.query<{
      archivedAt: Date | null
      currentPublishedVersionId: string | null
      lifecycleStatus: string
      rowVersion: number
    }>(
      `SELECT "lifecycleStatus", "currentPublishedVersionId", "rowVersion",
         "archivedAt" FROM "Question" WHERE "id" = $1`,
      [initial.questionId]
    )
    expect(archivedAggregate.rows).toEqual([
      expect.objectContaining({
        lifecycleStatus: 'ARCHIVED',
        currentPublishedVersionId: null,
        rowVersion: openCandidate.questionRowVersion + 1,
        archivedAt: expect.any(Date)
      })
    ])
    const archivedVersions = await adminClient.query<{
      id: string
      publishedAt: Date | null
      retirementKind: string | null
      retiredAt: Date | null
      rowVersion: number
      status: string
    }>(
      `SELECT "id", "status", "rowVersion", "retirementKind",
         "publishedAt", "retiredAt" FROM "QuestionVersion"
       WHERE "id" = ANY($1::uuid[]) ORDER BY "id"`,
      [[replacement.versionId, openCandidateId]]
    )
    expect(archivedVersions.rows).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: replacement.versionId,
          status: 'RETIRED',
          rowVersion: replacement.versionRowVersion + 2,
          retirementKind: 'PUBLISHED_RETIREMENT',
          publishedAt: expect.any(Date),
          retiredAt: expect.any(Date)
        }),
        expect.objectContaining({
          id: openCandidateId,
          status: 'RETIRED',
          rowVersion: openCandidate.versionRowVersion + 1,
          retirementKind: 'QUESTION_ARCHIVE_ABANDONED',
          publishedAt: null,
          retiredAt: expect.any(Date)
        })
      ])
    )
    expect(
      await readLearnerSnapshot(
        initial.questionId,
        learnerSnapshot.studySessionId
      )
    ).toEqual(learnerSnapshot)
    const learnerAndPublicCounts = await adminClient.query<{
      candidateLearnerReferences: number
      publicCount: number
    }>(
      `SELECT
         (SELECT COUNT(*)::int FROM "Question" AS question
          JOIN "QuestionVersion" AS version
            ON version."id" = question."currentPublishedVersionId"
          WHERE question."id" = $1
            AND question."lifecycleStatus" = 'ACTIVE'
            AND version."status" = 'PUBLISHED') AS "publicCount",
         ((SELECT COUNT(*) FROM "StudySessionQuestion"
           WHERE "questionVersionId" = $2)
          + (SELECT COUNT(*) FROM "WrongNote"
             WHERE "lastWrongQuestionVersionId" = $2
                OR "currentReviewQuestionVersionId" = $2))::int
           AS "candidateLearnerReferences"`,
      [initial.questionId, openCandidateId]
    )
    expect(learnerAndPublicCounts.rows).toEqual([
      { publicCount: 0, candidateLearnerReferences: 0 }
    ])
    const learnerContractsAfterArchive = await readActualLearnerContracts(
      initial.questionId,
      learnerSnapshot.studySessionId
    )
    expect(learnerContractsAfterArchive.publicQuestion).toBeNull()
    expect(
      learnerContractsAfterArchive.publicQuestions.items.some(
        ({ id }) => id === initial.questionId
      )
    ).toBe(false)
    // JLP-815: the archived question's bookmark is kept but not listed.
    expect(learnerContractsAfterArchive.bookmark).toBeUndefined()
    expect(learnerContractsAfterArchive.bookmarkTotal).toBe(0)
    expect(learnerContractsAfterArchive.storedBookmark).toEqual(
      learnerContractsBeforeReplacement.storedBookmark
    )
    expect(learnerContractsAfterArchive.storedBookmark.id).toBe(
      learnerSnapshot.bookmarkId
    )
    expect(learnerContractsAfterArchive.wrongNote).toMatchObject({
      lastWrongQuestionVersionId: initial.versionId,
      currentReviewQuestionVersionId: initial.versionId,
      question: { questionVersionId: initial.versionId },
      wrongNote: { reviewAvailability: 'ARCHIVED' }
    })
    expect(learnerContractsAfterArchive.studySession).toEqual(
      learnerContractsBeforeReplacement.studySession
    )
    expect(learnerContractsAfterArchive.studyResult).toEqual(
      learnerContractsBeforeReplacement.studyResult
    )
    await expect(createBookmarkPractice()).rejects.toBeInstanceOf(
      NoEligibleQuestionsError
    )

    const retirementTarget = await prepareApprovedQuestion(
      `retirement-${randomUUID()}`
    )
    const retirementPublishRequest = publishQuestionVersionRequestSchema.parse({
      expectedRowVersion: retirementTarget.versionRowVersion,
      expectedQuestionRowVersion: retirementTarget.questionRowVersion
    })
    const retirementPublish = assertPublishQuestionVersionResponse(
      { versionId: retirementTarget.versionId },
      retirementPublishRequest,
      await commandService.publishVersion(
        authority(authorId, authorToken),
        retirementTarget.versionId,
        retirementPublishRequest
      )
    )
    const retirementLearnerSnapshot = await insertLearnerSnapshot(
      retirementTarget.questionId,
      retirementTarget.versionId
    )
    const retirementContractsBefore = await readActualLearnerContracts(
      retirementTarget.questionId,
      retirementLearnerSnapshot.studySessionId
    )
    expect(retirementContractsBefore.publicQuestion).toMatchObject({
      id: retirementTarget.questionId,
      questionVersionId: retirementTarget.versionId
    })
    expect(
      retirementContractsBefore.publicQuestions.items.find(
        ({ id }) => id === retirementTarget.questionId
      )
    ).toMatchObject({
      id: retirementTarget.questionId,
      questionVersionId: retirementTarget.versionId
    })
    expect(retirementContractsBefore.bookmark).toMatchObject({
      id: retirementLearnerSnapshot.bookmarkId,
      availability: 'AVAILABLE',
      question: { questionVersionId: retirementTarget.versionId }
    })
    expect(retirementContractsBefore.wrongNote).toMatchObject({
      lastWrongQuestionVersionId: retirementTarget.versionId,
      currentReviewQuestionVersionId: retirementTarget.versionId,
      question: { questionVersionId: retirementTarget.versionId },
      wrongNote: { reviewAvailability: 'AVAILABLE' }
    })
    const retirementPractice = await createBookmarkPractice()
    expect(retirementPractice.session.questions[0]?.question).toMatchObject({
      id: retirementTarget.questionId,
      questionVersionId: retirementTarget.versionId
    })
    const retirementRequest = retireQuestionVersionRequestSchema.parse({
      expectedRowVersion: retirementPublish.versionRowVersion,
      expectedQuestionRowVersion: retirementPublish.questionRowVersion
    })
    const retirementAuthorities = [
      authority(reviewerId, reviewerToken),
      authority(reviewerId, reviewerToken)
    ]
    const retirementOutcomes = await Promise.allSettled(
      retirementAuthorities.map((commandAuthority) =>
        commandService!.retireVersion(
          commandAuthority,
          retirementTarget.versionId,
          retirementRequest
        )
      )
    )
    expect(
      retirementOutcomes.filter(({ status }) => status === 'fulfilled')
    ).toHaveLength(1)
    const retirementWinnerIndex = retirementOutcomes.findIndex(
      ({ status }) => status === 'fulfilled'
    )
    const retirementLoserIndex = retirementOutcomes.findIndex(
      ({ status }) => status === 'rejected'
    )
    const retirementWinner = retirementOutcomes[retirementWinnerIndex]
    const retirementLoser = retirementOutcomes[retirementLoserIndex]
    if (
      retirementWinner?.status !== 'fulfilled' ||
      retirementLoser?.status !== 'rejected'
    ) {
      throw new Error('Concurrent retirement outcome is malformed.')
    }
    assertRetireQuestionVersionResponse(
      { versionId: retirementTarget.versionId },
      retirementRequest,
      retirementWinner.value
    )
    expect(retirementLoser.reason).toBeInstanceOf(ApplicationError)
    expect(retirementLoser.reason).toMatchObject({
      code: 'VERSION_CONFLICT',
      adminDisposition: 'DEFINITE_ROLLBACK'
    })
    expect(
      await readCommandEvidence(
        retirementAuthorities[retirementLoserIndex]!.requestId
      )
    ).toEqual({ audit: [], intents: 0, reviews: [] })
    const retirementAuthority = retirementAuthorities[retirementWinnerIndex]!
    expect(
      await readCommandEvidence(retirementAuthority.requestId)
    ).toMatchObject({
      audit: [
        {
          command: 'RETIREMENT',
          changedFields: ['VERSION_STATUS', 'CURRENT_PUBLISHED_VERSION_ID'],
          metadata: { kind: 'NONE_V1' },
          contentDigestValid: true
        }
      ],
      intents: 0,
      reviews: [
        {
          action: 'RETIRED',
          counterpartActorId: null,
          fromState: 'PUBLISHED',
          reason: 'PUBLISHED_RETIREMENT',
          toState: 'RETIRED'
        }
      ]
    })
    expect(
      await readLearnerSnapshot(
        retirementTarget.questionId,
        retirementLearnerSnapshot.studySessionId
      )
    ).toEqual(retirementLearnerSnapshot)
    const retirementContractsAfter = await readActualLearnerContracts(
      retirementTarget.questionId,
      retirementLearnerSnapshot.studySessionId
    )
    expect(retirementContractsAfter.publicQuestion).toBeNull()
    expect(
      retirementContractsAfter.publicQuestions.items.some(
        ({ id }) => id === retirementTarget.questionId
      )
    ).toBe(false)
    // JLP-815: the retired question's bookmark is kept but not listed.
    expect(retirementContractsAfter.bookmark).toBeUndefined()
    expect(retirementContractsAfter.bookmarkTotal).toBe(0)
    expect(retirementContractsAfter.storedBookmark).toEqual(
      retirementContractsBefore.storedBookmark
    )
    expect(retirementContractsAfter.storedBookmark.id).toBe(
      retirementLearnerSnapshot.bookmarkId
    )
    expect(retirementContractsAfter.wrongNote).toMatchObject({
      lastWrongQuestionVersionId: retirementTarget.versionId,
      currentReviewQuestionVersionId: retirementTarget.versionId,
      question: { questionVersionId: retirementTarget.versionId },
      wrongNote: { reviewAvailability: 'ARCHIVED' }
    })
    expect(retirementContractsAfter.studySession).toEqual(
      retirementContractsBefore.studySession
    )
    expect(retirementContractsAfter.studyResult).toEqual(
      retirementContractsBefore.studyResult
    )
    await expect(createBookmarkPractice()).rejects.toBeInstanceOf(
      NoEligibleQuestionsError
    )
    const archiveEmptyRequest = archiveAdminQuestionRequestSchema.parse({
      expectedQuestionRowVersion: retirementWinner.value.questionRowVersion,
      expectedOpenCandidateVersionId: null,
      expectedOpenCandidateRowVersion: null
    })
    const archiveEmptyAuthority = authority(authorId, authorToken)
    assertArchiveAdminQuestionResponse(
      { questionId: retirementTarget.questionId },
      archiveEmptyRequest,
      await commandService.archiveQuestion(
        archiveEmptyAuthority,
        retirementTarget.questionId,
        archiveEmptyRequest
      )
    )
    expect(
      await readCommandEvidence(archiveEmptyAuthority.requestId)
    ).toMatchObject({
      audit: [
        {
          command: 'QUESTION_ARCHIVE',
          changedFields: ['LIFECYCLE_STATUS'],
          metadata: {
            kind: 'QUESTION_ARCHIVE_V1',
            retiredPublishedCount: 0,
            abandonedCandidateCount: 0
          },
          contentDigestValid: true
        }
      ],
      intents: 0,
      reviews: []
    })

    const currentOnly = await prepareApprovedQuestion(
      `archive-current-${randomUUID()}`
    )
    const currentOnlyPublishRequest = publishQuestionVersionRequestSchema.parse(
      {
        expectedRowVersion: currentOnly.versionRowVersion,
        expectedQuestionRowVersion: currentOnly.questionRowVersion
      }
    )
    const currentOnlyPublished = assertPublishQuestionVersionResponse(
      { versionId: currentOnly.versionId },
      currentOnlyPublishRequest,
      await commandService.publishVersion(
        authority(authorId, authorToken),
        currentOnly.versionId,
        currentOnlyPublishRequest
      )
    )
    const archiveCurrentOnlyRequest = archiveAdminQuestionRequestSchema.parse({
      expectedQuestionRowVersion: currentOnlyPublished.questionRowVersion,
      expectedOpenCandidateVersionId: null,
      expectedOpenCandidateRowVersion: null
    })
    const archiveCurrentOnlyAuthority = authority(reviewerId, reviewerToken)
    assertArchiveAdminQuestionResponse(
      { questionId: currentOnly.questionId },
      archiveCurrentOnlyRequest,
      await commandService.archiveQuestion(
        archiveCurrentOnlyAuthority,
        currentOnly.questionId,
        archiveCurrentOnlyRequest
      )
    )
    expect(
      await readCommandEvidence(archiveCurrentOnlyAuthority.requestId)
    ).toMatchObject({
      audit: [
        {
          command: 'QUESTION_ARCHIVE',
          changedFields: [
            'LIFECYCLE_STATUS',
            'VERSION_STATUS',
            'CURRENT_PUBLISHED_VERSION_ID'
          ],
          metadata: {
            kind: 'QUESTION_ARCHIVE_V1',
            retiredPublishedCount: 1,
            abandonedCandidateCount: 0
          },
          contentDigestValid: true
        }
      ],
      intents: 0,
      reviews: [
        {
          action: 'RETIRED',
          counterpartActorId: null,
          fromState: 'PUBLISHED',
          reason: 'QUESTION_ARCHIVE',
          toState: 'RETIRED'
        }
      ]
    })

    const candidateContent = createContent(`archive-draft-${randomUUID()}`)
    const candidateOnlyCreated = assertCreateAdminQuestionResponse(
      candidateContent,
      await commandService.createQuestion(
        authority(authorId, authorToken),
        candidateContent
      )
    )
    const candidateOnlyId = candidateOnlyCreated.questionVersionId
    if (!candidateOnlyId) throw new Error('Candidate-only ID is unavailable.')
    const archiveCandidateOnlyRequest = archiveAdminQuestionRequestSchema.parse(
      {
        expectedQuestionRowVersion: candidateOnlyCreated.questionRowVersion,
        expectedOpenCandidateVersionId: candidateOnlyId,
        expectedOpenCandidateRowVersion: candidateOnlyCreated.versionRowVersion
      }
    )
    const archiveCandidateOnlyAuthority = authority(reviewerId, reviewerToken)
    assertArchiveAdminQuestionResponse(
      { questionId: candidateOnlyCreated.questionId },
      archiveCandidateOnlyRequest,
      await commandService.archiveQuestion(
        archiveCandidateOnlyAuthority,
        candidateOnlyCreated.questionId,
        archiveCandidateOnlyRequest
      )
    )
    expect(
      await readCommandEvidence(archiveCandidateOnlyAuthority.requestId)
    ).toMatchObject({
      audit: [
        {
          command: 'QUESTION_ARCHIVE',
          changedFields: ['LIFECYCLE_STATUS', 'VERSION_STATUS'],
          metadata: {
            kind: 'QUESTION_ARCHIVE_V1',
            retiredPublishedCount: 0,
            abandonedCandidateCount: 1
          },
          contentDigestValid: true
        }
      ],
      intents: 0,
      reviews: [
        {
          action: 'ARCHIVE_ABANDONED',
          counterpartActorId: authorId,
          fromState: 'DRAFT',
          reason: 'QUESTION_ARCHIVE',
          toState: 'RETIRED'
        }
      ]
    })
  }, 120_000)

  it('executes workflow review batches atomically with one operation evidence set', async () => {
    if (!commandService || !workflowCommandService) {
      throw new Error('workflow command services are unavailable.')
    }
    const first = await createDraftQuestion(`batch-first-${randomUUID()}`)
    const second = await createDraftQuestion(`batch-second-${randomUUID()}`)
    if (!first.questionVersionId || !second.questionVersionId) {
      throw new Error('Batch target IDs are unavailable.')
    }
    const request = requestContentReviewBatchRequestSchema.parse({
      items: [
        {
          versionId: first.questionVersionId,
          expectedRowVersion: first.versionRowVersion,
          comment: '첫 번째 일괄 검수 요청'
        },
        {
          versionId: second.questionVersionId,
          expectedRowVersion: second.versionRowVersion
        }
      ]
    })
    const batchAuthority = authority(authorId, authorToken)
    const result = assertRequestContentReviewBatchResponse(
      request,
      await workflowCommandService.requestReviewBatch(batchAuthority, request)
    )
    expect(
      result.items.map(({ questionVersionId }) => questionVersionId)
    ).toEqual(request.items.map(({ versionId }) => versionId))
    expect(new Set(result.items.map(({ occurredAt }) => occurredAt)).size).toBe(
      1
    )
    const evidence = await adminClient.query<{
      auditCount: number
      batchCount: number
      operationCount: number
      reviewCount: number
    }>(
      `SELECT
         COUNT(*)::int AS "auditCount",
         COUNT(*) FILTER (
           WHERE "command" = 'REVIEW_REQUEST_BATCH'
         )::int AS "batchCount",
         COUNT(DISTINCT "operationId")::int AS "operationCount",
         (SELECT COUNT(*)::int FROM "ContentReview"
          WHERE "requestId" = $1) AS "reviewCount"
       FROM "AdminAuditLog" WHERE "requestId" = $1`,
      [batchAuthority.requestId]
    )
    expect(evidence.rows[0]).toEqual({
      auditCount: 3,
      batchCount: 1,
      operationCount: 1,
      reviewCount: 2
    })

    const rollbackTarget = await createDraftQuestion(
      `batch-rollback-${randomUUID()}`
    )
    if (!rollbackTarget.questionVersionId) {
      throw new Error('Batch rollback target ID is unavailable.')
    }
    const rollbackAuthority = authority(authorId, authorToken)
    await expect(
      workflowCommandService.requestReviewBatch(
        rollbackAuthority,
        requestContentReviewBatchRequestSchema.parse({
          items: [
            {
              versionId: rollbackTarget.questionVersionId,
              expectedRowVersion: rollbackTarget.versionRowVersion
            },
            { versionId: randomUUID(), expectedRowVersion: 1 }
          ]
        })
      )
    ).rejects.toMatchObject({
      code: 'RESOURCE_NOT_FOUND',
      adminDisposition: 'DEFINITE_ROLLBACK'
    })
    const rollbackState = await adminClient.query<{
      auditCount: number
      reviewCount: number
      rowVersion: number
      status: string
    }>(
      `SELECT version."status", version."rowVersion",
         (SELECT COUNT(*)::int FROM "AdminAuditLog"
          WHERE "requestId" = $2) AS "auditCount",
         (SELECT COUNT(*)::int FROM "ContentReview"
          WHERE "requestId" = $2) AS "reviewCount"
       FROM "QuestionVersion" AS version WHERE version."id" = $1`,
      [rollbackTarget.questionVersionId, rollbackAuthority.requestId]
    )
    expect(rollbackState.rows[0]).toEqual({
      status: 'DRAFT',
      rowVersion: rollbackTarget.versionRowVersion,
      auditCount: 0,
      reviewCount: 0
    })

    const invalidStateTarget = await createDraftQuestion(
      `batch-invalid-state-${randomUUID()}`
    )
    const staleTarget = await createDraftQuestion(
      `batch-stale-rv-${randomUUID()}`
    )
    if (
      !invalidStateTarget.questionVersionId ||
      !staleTarget.questionVersionId ||
      staleTarget.versionRowVersion === null
    ) {
      throw new Error('Batch precedence target IDs are unavailable.')
    }
    const invalidStateRequest = requestContentReviewRequestSchema.parse({
      expectedRowVersion: invalidStateTarget.versionRowVersion
    })
    const invalidState = assertRequestContentReviewResponse(
      { versionId: invalidStateTarget.questionVersionId },
      invalidStateRequest,
      await commandService.requestReview(
        authority(authorId, authorToken),
        invalidStateTarget.questionVersionId,
        invalidStateRequest
      )
    )
    const stateFirstAuthority = authority(authorId, authorToken)
    await expect(
      workflowCommandService.requestReviewBatch(
        stateFirstAuthority,
        requestContentReviewBatchRequestSchema.parse({
          items: [
            {
              versionId: invalidStateTarget.questionVersionId,
              expectedRowVersion: invalidState.versionRowVersion
            },
            {
              versionId: staleTarget.questionVersionId,
              expectedRowVersion: staleTarget.versionRowVersion + 1
            }
          ]
        })
      )
    ).rejects.toMatchObject({
      code: 'INVALID_STATE_TRANSITION',
      adminDisposition: 'DEFINITE_ROLLBACK'
    })
    expect(await readCommandEvidence(stateFirstAuthority.requestId)).toEqual({
      audit: [],
      intents: 0,
      reviews: []
    })

    const staleFirstAuthority = authority(authorId, authorToken)
    await expect(
      workflowCommandService.requestReviewBatch(
        staleFirstAuthority,
        requestContentReviewBatchRequestSchema.parse({
          items: [
            {
              versionId: staleTarget.questionVersionId,
              expectedRowVersion: staleTarget.versionRowVersion + 1
            },
            {
              versionId: invalidStateTarget.questionVersionId,
              expectedRowVersion: invalidState.versionRowVersion
            }
          ]
        })
      )
    ).rejects.toMatchObject({
      code: 'VERSION_CONFLICT',
      adminDisposition: 'DEFINITE_ROLLBACK'
    })
    expect(await readCommandEvidence(staleFirstAuthority.requestId)).toEqual({
      audit: [],
      intents: 0,
      reviews: []
    })
  }, 120_000)

  it('validates and applies listening imports with script and three options (#1368)', async () => {
    if (!workflowCommandService) {
      throw new Error('workflow command service is unavailable.')
    }
    const suffix = randomUUID().slice(0, 8)
    const listeningTag = `listening.jlp1368-${suffix}`
    await adminClient.query(
      `INSERT INTO "Tag" ("id", "label", "normalizedName", "key", "subject",
         "status", "updatedAt")
       VALUES ($1, $2, $2, $3, 'LISTENING', 'ACTIVE', clock_timestamp())`,
      [randomUUID(), `청해 ${suffix}`, listeningTag]
    )
    const script = [
      {
        speaker: 'F',
        text: `すみません、この いすに すわっても いいですか。${suffix}`
      }
    ]
    const quick = {
      clientItemId: `jlp1368-quick-${suffix}`,
      content: {
        level: 'N5',
        subject: 'LISTENING',
        questionType: 'QUICK_RESPONSE',
        difficulty: 'EASY',
        questionText: null,
        script,
        explanationKo: `핵심: 「すわっても いいですか」 ${suffix}`,
        explanationJa: null,
        tagNames: [listeningTag],
        options: [
          { clientOptionKey: 'option-1', text: `はい、どうぞ。${suffix}` },
          {
            clientOptionKey: 'option-2',
            text: `いいえ、すわりません。${suffix}`
          },
          {
            clientOptionKey: 'option-3',
            text: `はい、すわって います。${suffix}`
          }
        ],
        correctOptionKey: 'option-1'
      }
    }
    const point = {
      clientItemId: `jlp1368-point-${suffix}`,
      content: {
        ...quick.content,
        level: 'N3',
        questionType: 'POINT_COMPREHENSION',
        questionText: `男の人はどうして引っ越すことにしましたか。${suffix}`,
        explanationKo: `핵심: 「眠れないんだ」 ${suffix}`,
        options: [
          ...quick.content.options,
          {
            clientOptionKey: 'option-4',
            text: `公園の近くに住みたいから${suffix}`
          }
        ]
      }
    }
    // Rules the repository holds beyond the item shape.
    const invalid = validateQuestionImportRequestSchema.parse({
      items: [
        {
          ...quick,
          clientItemId: `jlp1368-bad0-${suffix}`,
          content: { ...quick.content, script: null }
        },
        {
          ...point,
          clientItemId: `jlp1368-bad1-${suffix}`,
          content: { ...point.content, options: quick.content.options }
        },
        {
          ...point,
          clientItemId: `jlp1368-bad2-${suffix}`,
          content: { ...point.content, questionText: null }
        },
        {
          ...point,
          clientItemId: `jlp1368-bad3-${suffix}`,
          content: { ...point.content, level: 'N5' }
        }
      ]
    })
    expect(
      (await workflowCommandService.validateImport(invalid)).errors.map(
        ({ itemIndex, fieldPath, code }) => ({ itemIndex, fieldPath, code })
      )
    ).toEqual([
      {
        itemIndex: 0,
        fieldPath: '/items/0/content/script',
        code: 'INVALID_CONTENT'
      },
      {
        itemIndex: 1,
        fieldPath: '/items/1/content/options',
        code: 'INVALID_CONTENT'
      },
      {
        itemIndex: 2,
        fieldPath: '/items/2/content/questionText',
        code: 'INVALID_CONTENT'
      },
      {
        itemIndex: 3,
        fieldPath: '/items/3/content/questionType',
        code: 'INVALID_CONTENT'
      }
    ])

    const validationRequest = validateQuestionImportRequestSchema.parse({
      items: [quick, point]
    })
    const validation = await assertAdminImportValidationForRequest(
      sha256Port,
      validationRequest,
      await workflowCommandService.validateImport(validationRequest)
    )
    expect(validation).toMatchObject({
      valid: true,
      itemCount: 2,
      errors: []
    })
    const applied = await workflowCommandService.applyImport(
      authority(authorId, authorToken),
      applyQuestionImportRequestSchema.parse({
        importId: randomUUID(),
        items: validationRequest.items,
        validationDigest: validation.validationDigest
      })
    )
    expect(applied.response.createdCount).toBe(2)

    const stored = await adminClient.query<{
      questionType: string
      questionText: string
      listeningScript: unknown
      contentFingerprint: string
      optionCount: number
    }>(
      `SELECT version."questionType", version."questionText",
           version."listeningScript", version."contentFingerprint",
           (SELECT count(*)::int FROM "QuestionOption" AS option
             WHERE option."questionVersionId" = version."id") AS "optionCount"
         FROM "QuestionVersion" AS version
         WHERE version."explanationKo" LIKE $1
         ORDER BY version."questionType"`,
      [`%${suffix}`]
    )
    expect(stored.rows.map(({ contentFingerprint: _, ...row }) => row)).toEqual(
      [
        {
          questionType: 'QUICK_RESPONSE',
          questionText: '',
          listeningScript: script,
          optionCount: 3
        },
        {
          questionType: 'POINT_COMPREHENSION',
          questionText: point.content.questionText,
          listeningScript: script,
          optionCount: 4
        }
      ]
    )
    // The import's fingerprint is the database's, script included.
    expect(
      stored.rows.map(({ contentFingerprint }) => contentFingerprint)
    ).toEqual(
      validationRequest.items
        .map(({ content }) => content)

        .map(contentFingerprint)
    )
    // The same dialogue and options again is a duplicate.
    const again = validateQuestionImportRequestSchema.parse({
      items: [{ ...quick, clientItemId: `jlp1368-again-${suffix}` }]
    })
    expect(
      (await workflowCommandService.validateImport(again)).errors
    ).toMatchObject([{ code: 'DUPLICATE_QUESTION_CONTENT' }])
  })

  it('validates and atomically applies imports, then exports exact canonical audited bytes', async () => {
    if (!workflowCommandService) {
      throw new Error('workflow command service is unavailable.')
    }
    const validationRequest = validateQuestionImportRequestSchema.parse({
      items: [createImportItem(randomUUID()), createImportItem(randomUUID())]
    })
    const validation = await assertAdminImportValidationForRequest(
      sha256Port,
      validationRequest,
      await workflowCommandService.validateImport(validationRequest)
    )
    expect(validation).toMatchObject({
      valid: true,
      itemCount: 2,
      errors: []
    })

    const applyRequest = applyQuestionImportRequestSchema.parse({
      importId: randomUUID(),
      items: validationRequest.items,
      validationDigest: validation.validationDigest
    })
    const applyAuthority = authority(authorId, authorToken)
    const appliedRaw = await workflowCommandService.applyImport(
      applyAuthority,
      applyRequest
    )
    const applied = await assertAdminImportApplyForRequest(
      sha256Port,
      applyRequest,
      appliedRaw.response,
      appliedRaw.mappingDigest
    )
    expect(applied.response.createdCount).toBe(2)
    // Same importId, actor and body replays the stored response (#491).
    const replayed = await workflowCommandService.applyImport(
      applyAuthority,
      applyRequest
    )
    expect(replayed).toEqual(appliedRaw)
    const storedResult = await adminClient.query<{ actorUserId: string }>(
      `SELECT "actorUserId" FROM "QuestionImportResult" WHERE "importId" = $1`,
      [applyRequest.importId]
    )
    expect(storedResult.rows).toEqual([{ actorUserId: authorId }])
    const otherValidationRequest = validateQuestionImportRequestSchema.parse({
      items: [createImportItem(randomUUID())]
    })
    const otherValidation = await assertAdminImportValidationForRequest(
      sha256Port,
      otherValidationRequest,
      await workflowCommandService.validateImport(otherValidationRequest)
    )
    await expect(
      workflowCommandService.applyImport(
        applyAuthority,
        applyQuestionImportRequestSchema.parse({
          importId: applyRequest.importId,
          items: otherValidationRequest.items,
          validationDigest: otherValidation.validationDigest
        })
      )
    ).rejects.toMatchObject({ code: 'IMPORT_IDENTITY_CONFLICT' })
    const applyEvidence = await adminClient.query<{
      command: string
      contentDigestValid: boolean
      operationId: string
    }>(
      `SELECT audit."command", audit."operationId",
         audit."contentDigest" = pg_temp."admin_audit_content_digest"(
           audit."operationId", audit."command", audit."targetType",
           audit."targetId", audit."beforeState", audit."afterState",
           audit."beforeRowVersion", audit."afterRowVersion",
           audit."changedFields", audit."metadata"
         ) AS "contentDigestValid"
       FROM "AdminAuditLog" AS audit
       WHERE audit."requestId" = $1
       ORDER BY audit."command"::text, audit."targetId"`,
      [applyAuthority.requestId]
    )
    expect(applyEvidence.rows.map(({ command }) => command)).toEqual([
      'IMPORT_APPLY',
      'QUESTION_CREATE',
      'QUESTION_CREATE'
    ])
    expect(
      new Set(applyEvidence.rows.map(({ operationId }) => operationId)).size
    ).toBe(1)
    expect(
      applyEvidence.rows.every(({ contentDigestValid }) => contentDigestValid)
    ).toBe(true)

    const duplicateValidation =
      await workflowCommandService.validateImport(validationRequest)
    expect(duplicateValidation.valid).toBe(false)
    expect(duplicateValidation.errors.map(({ code }) => code)).toEqual([
      'DUPLICATE_QUESTION_CONTENT',
      'DUPLICATE_QUESTION_CONTENT'
    ])

    const questionIds = applied.response.items.map(
      ({ questionId }) => questionId
    )
    const exportRequest = exportAdminQuestionsRequestSchema.parse({
      questionIds
    })
    const exportAuthority = authority(reviewerId, reviewerToken)
    const exported = await workflowCommandService.exportQuestions(
      exportAuthority,
      exportRequest
    )
    const assertedExport = await assertAdminQuestionExportDocumentForRequest(
      sha256Port,
      exportRequest,
      exported.document,
      {
        canonicalResponseBody: exported.canonicalBody,
        auditEvidence: exported.auditEvidence
      }
    )
    expect(assertedExport.questionCount).toBe(2)
    expect(assertedExport.versionCount).toBe(2)
    expect(JSON.parse(exported.canonicalBody)).toEqual(exported.document)
    expect(
      Buffer.byteLength(exported.canonicalBody, 'utf8')
    ).toBeLessThanOrEqual(8 * 1024 * 1024)
    const exportEvidence = await adminClient.query<{
      command: string
      contentDigestValid: boolean
      metadata: {
        kind: string
        questionCount: number
        responseBodyDigest: string
        selectionDigest: string
        versionCount: number
      }
    }>(
      `SELECT audit."command", audit."metadata" AS metadata,
         audit."contentDigest" = pg_temp."admin_audit_content_digest"(
           audit."operationId", audit."command", audit."targetType",
           audit."targetId", audit."beforeState", audit."afterState",
           audit."beforeRowVersion", audit."afterRowVersion",
           audit."changedFields", audit."metadata"
         ) AS "contentDigestValid"
       FROM "AdminAuditLog" AS audit WHERE audit."requestId" = $1`,
      [exportAuthority.requestId]
    )
    expect(exportEvidence.rows).toEqual([
      {
        command: 'EXPORT',
        contentDigestValid: true,
        metadata: {
          kind: 'EXPORT_V1',
          ...exported.auditEvidence
        }
      }
    ])

    if (!applicationRuntime) {
      throw new Error('Application runtime is unavailable.')
    }
    const concurrentRequest = validateQuestionImportRequestSchema.parse({
      items: [createImportItem(`concurrent-${randomUUID()}`)]
    })
    const concurrentValidation = await assertAdminImportValidationForRequest(
      sha256Port,
      concurrentRequest,
      await workflowCommandService.validateImport(concurrentRequest)
    )
    const concurrentApplyRequest = applyQuestionImportRequestSchema.parse({
      importId: randomUUID(),
      items: concurrentRequest.items,
      validationDigest: concurrentValidation.validationDigest
    })
    let barrierArrivals = 0
    let releaseBarrier: (() => void) | undefined
    const barrier = new Promise<void>((resolve) => {
      releaseBarrier = resolve
    })
    const baseClient = applicationRuntime.client
    const createBarrierClient = (): PrismaClient => {
      return {
        $queryRawUnsafe: baseClient.$queryRawUnsafe.bind(baseClient),
        $transaction: async (
          callback: (transaction: Prisma.TransactionClient) => Promise<unknown>,
          options?: {
            readonly isolationLevel?: Prisma.TransactionIsolationLevel
            readonly maxWait?: number
            readonly timeout?: number
          }
        ) =>
          baseClient.$transaction(async (transaction) => {
            await transaction.$queryRawUnsafe('SELECT 1')
            barrierArrivals += 1
            if (barrierArrivals === 2) releaseBarrier?.()
            await barrier
            return callback(transaction)
          }, options)
      } as unknown as PrismaClient
    }
    const concurrentServices = [authorId, reviewerId].map(() =>
      createAdminQuestionWorkflowCommandService(
        createPrismaAdminQuestionWorkflowRepository({
          auditEnvironment: 'TEST',
          client: createBarrierClient()
        })
      )
    )
    const beforeConcurrent = await readGlobalWriteCounts()
    const concurrentOutcomes = await Promise.allSettled([
      concurrentServices[0]!.applyImport(
        authority(authorId, authorToken),
        concurrentApplyRequest
      ),
      concurrentServices[1]!.applyImport(authority(reviewerId, reviewerToken), {
        ...concurrentApplyRequest,
        importId: randomUUID()
      })
    ])
    expect(
      concurrentOutcomes.filter(({ status }) => status === 'fulfilled')
    ).toHaveLength(1)
    const concurrentLoser = concurrentOutcomes.find(
      (outcome) => outcome.status === 'rejected'
    )
    if (!concurrentLoser || concurrentLoser.status !== 'rejected') {
      throw new Error('Concurrent import loser is unavailable.')
    }
    expect(concurrentLoser.reason).toMatchObject({
      code: 'SERVICE_UNAVAILABLE',
      adminInternalReason: 'CONTENT_DUPLICATE_CONCURRENT_RACE',
      retryable: false,
      adminDisposition: 'DEFINITE_ROLLBACK'
    })
    const afterConcurrent = await readGlobalWriteCounts()
    expect(afterConcurrent).toEqual({
      question: beforeConcurrent.question + 1,
      version: beforeConcurrent.version + 1,
      review: beforeConcurrent.review,
      audit: beforeConcurrent.audit + 2
    })

    const faultValidationRequest = validateQuestionImportRequestSchema.parse({
      items: [
        createImportItem(`fault-first-${randomUUID()}`),
        createImportItem('WORKFLOW_FAULT_INJECTION_SECOND')
      ]
    })
    const faultValidation = await assertAdminImportValidationForRequest(
      sha256Port,
      faultValidationRequest,
      await workflowCommandService.validateImport(faultValidationRequest)
    )
    const faultApplyRequest = applyQuestionImportRequestSchema.parse({
      importId: randomUUID(),
      items: faultValidationRequest.items,
      validationDigest: faultValidation.validationDigest
    })
    const beforeFault = await readGlobalWriteCounts()
    await adminClient.query(
      `CREATE FUNCTION "test_fail_workflow_import"()
       RETURNS TRIGGER LANGUAGE plpgsql AS $function$
       BEGIN
         IF position('WORKFLOW_FAULT_INJECTION_SECOND' IN NEW."questionText") > 0
         THEN
           RAISE EXCEPTION 'workflow import fault injection.';
         END IF;
         RETURN NEW;
       END;
       $function$`
    )
    await adminClient.query(
      `CREATE TRIGGER "QuestionVersion_workflow_import_fault"
       BEFORE INSERT ON "QuestionVersion"
       FOR EACH ROW EXECUTE FUNCTION "test_fail_workflow_import"()`
    )
    try {
      await expect(
        workflowCommandService.applyImport(
          authority(authorId, authorToken),
          faultApplyRequest
        )
      ).rejects.toMatchObject({
        code: 'SERVICE_UNAVAILABLE',
        retryable: false,
        adminDisposition: 'DEFINITE_ROLLBACK'
      })
      expect(await readGlobalWriteCounts()).toEqual(beforeFault)
    } finally {
      await adminClient.query(
        `DROP TRIGGER IF EXISTS "QuestionVersion_workflow_import_fault"
         ON "QuestionVersion"`
      )
      await adminClient.query(
        `DROP FUNCTION IF EXISTS "test_fail_workflow_import"()`
      )
    }
  }, 120_000)

  it('creates, reads, deduplicates, triages and resolves learner reports with audited concurrency', async () => {
    if (
      !applicationRuntime ||
      !commandService ||
      !workflowCommandService ||
      !questionReportService
    ) {
      throw new Error('workflow report services are unavailable.')
    }
    const target = await prepareApprovedQuestion(`report-${randomUUID()}`)
    const publishRequest = publishQuestionVersionRequestSchema.parse({
      expectedRowVersion: target.versionRowVersion,
      expectedQuestionRowVersion: target.questionRowVersion
    })
    await commandService.publishVersion(
      authority(authorId, authorToken),
      target.versionId,
      publishRequest
    )
    const createRequest = createQuestionReportRequestSchema.parse({
      questionVersionId: target.versionId,
      reason: 'EXPLANATION_ERROR',
      description: '해설의 근거를 확인해 주세요.'
    })
    const createRepository = createPrismaQuestionReportRepository(
      applicationRuntime.client
    )
    let reportBarrierArrivals = 0
    let releaseReportBarrier: (() => void) | undefined
    const reportBarrier = new Promise<void>((resolve) => {
      releaseReportBarrier = resolve
    })
    const concurrentReportServices = [0, 1].map(() =>
      createQuestionReportService({
        rateLimiter: { consume: async () => undefined },
        repository: {
          ...createRepository,
          findEntitledDuplicateState: async (
            reporterId,
            questionVersionId,
            reason
          ) => {
            const state = await createRepository.findEntitledDuplicateState(
              reporterId,
              questionVersionId,
              reason
            )
            reportBarrierArrivals += 1
            if (reportBarrierArrivals === 2) releaseReportBarrier?.()
            await reportBarrier
            return state
          }
        }
      })
    )
    const reportCreateOutcomes = await Promise.allSettled(
      concurrentReportServices.map((service) =>
        service.createReport(
          { actorId: learnerId, rawSessionToken: learnerToken },
          createRequest
        )
      )
    )
    expect(
      reportCreateOutcomes.filter(({ status }) => status === 'fulfilled')
    ).toHaveLength(1)
    const reportCreateWinner = reportCreateOutcomes.find(
      (
        outcome
      ): outcome is PromiseFulfilledResult<
        Awaited<ReturnType<QuestionReportService['createReport']>>
      > => outcome.status === 'fulfilled'
    )
    const reportCreateLoser = reportCreateOutcomes.find(
      (outcome) => outcome.status === 'rejected'
    )
    if (
      !reportCreateWinner ||
      !reportCreateLoser ||
      reportCreateLoser.status !== 'rejected'
    ) {
      throw new Error('Concurrent report create outcome is unavailable.')
    }
    const created = assertCreateQuestionReportForRequest(
      createRequest,
      reportCreateWinner.value
    )
    expect(reportCreateLoser.reason).toMatchObject({
      code: 'QUESTION_REPORT_DUPLICATE',
      retryable: false,
      adminDisposition: 'DEFINITE_ROLLBACK'
    })
    await expect(
      questionReportService.createReport(
        { actorId: learnerId, rawSessionToken: learnerToken },
        createRequest
      )
    ).rejects.toMatchObject({
      code: 'QUESTION_REPORT_DUPLICATE'
    })
    const duplicateCount = await adminClient.query<{ count: number }>(
      `SELECT COUNT(*)::int AS count FROM "QuestionReport"
       WHERE "reporterActorId" = $1 AND "questionVersionId" = $2
         AND "reason" = $3::"QuestionReportReason"
         AND "status" IN ('OPEN', 'TRIAGED')`,
      [learnerId, target.versionId, createRequest.reason]
    )
    expect(duplicateCount.rows[0]?.count).toBe(1)

    const listQuery = listAdminQuestionReportsQuerySchema.parse({
      questionId: target.questionId,
      page: 1,
      pageSize: 20
    })
    const listed = await questionReportService.listReports(listQuery)
    expect(listed.items).toContainEqual(
      expect.objectContaining({
        id: created.id,
        reporter: expect.objectContaining({ actorId: learnerId }),
        status: 'OPEN'
      })
    )
    const detail = await questionReportService.getReport(created.id)
    expect(detail).toMatchObject({
      id: created.id,
      description: createRequest.description,
      status: 'OPEN'
    })

    const triageRequest = triageAdminQuestionReportRequestSchema.parse({
      expectedRowVersion: created.rowVersion
    })
    const triageAuthority = authority(reviewerId, reviewerToken)
    const triaged = assertTriageAdminQuestionReportResponse(
      { reportId: created.id },
      triageRequest,
      await workflowCommandService.triageReport(
        triageAuthority,
        created.id,
        triageRequest
      )
    )
    const resolutionRequest = resolveAdminQuestionReportRequestSchema.parse({
      expectedRowVersion: triaged.rowVersion,
      outcome: 'DISMISSED',
      reason: '현재 설명이 학습 목표와 일치합니다.'
    })
    let releaseStalledResolution: (() => void) | undefined
    const stalledResolutionGate = new Promise<void>((resolve) => {
      releaseStalledResolution = resolve
    })
    let markStalledTransactionReached: (() => void) | undefined
    const stalledTransactionReached = new Promise<void>((resolve) => {
      markStalledTransactionReached = resolve
    })
    const baseResolutionClient = applicationRuntime.client
    const stalledResolutionClient = {
      $queryRawUnsafe:
        baseResolutionClient.$queryRawUnsafe.bind(baseResolutionClient),
      $transaction: async (
        callback: (transaction: Prisma.TransactionClient) => Promise<unknown>,
        options?: {
          readonly isolationLevel?: Prisma.TransactionIsolationLevel
          readonly maxWait?: number
          readonly timeout?: number
        }
      ) => {
        markStalledTransactionReached?.()
        await stalledResolutionGate
        return baseResolutionClient.$transaction(callback, options)
      }
    } as unknown as PrismaClient
    const stalledResolutionService = createAdminQuestionWorkflowCommandService(
      createPrismaAdminQuestionWorkflowRepository({
        auditEnvironment: 'TEST',
        client: stalledResolutionClient
      })
    )
    const loserAuthority = authority(reviewerId, reviewerToken)
    const loserOutcomePromise = stalledResolutionService
      .resolveReport(loserAuthority, created.id, resolutionRequest)
      .then(
        (value) => ({ status: 'fulfilled' as const, value }),
        (reason: unknown) => ({ status: 'rejected' as const, reason })
      )
    await stalledTransactionReached
    const winnerAuthority = authority(reviewerId, reviewerToken)
    let winnerResult:
      | Awaited<
          ReturnType<AdminQuestionWorkflowCommandService['resolveReport']>
        >
      | undefined
    try {
      winnerResult = await workflowCommandService.resolveReport(
        winnerAuthority,
        created.id,
        resolutionRequest
      )
    } finally {
      releaseStalledResolution?.()
    }
    const loser = await loserOutcomePromise
    if (loser.status !== 'rejected') {
      throw new Error(
        `Expected stalled report resolution to fail: ${describeFailure(loser.value)}`
      )
    }
    if (!winnerResult) {
      throw new Error('Report resolution winner is unavailable.')
    }
    assertResolveAdminQuestionReportResponse(
      { reportId: created.id },
      resolutionRequest,
      winnerResult
    )
    expect(loser.reason).toMatchObject({
      code: 'VERSION_CONFLICT',
      adminDisposition: 'DEFINITE_ROLLBACK'
    })
    expect(await readCommandEvidence(loserAuthority.requestId)).toEqual({
      audit: [],
      intents: 0,
      reviews: []
    })
    const reportEvidence = await adminClient.query<{
      command: string
      contentDigestValid: boolean
    }>(
      `SELECT audit."command",
         audit."contentDigest" = pg_temp."admin_audit_content_digest"(
           audit."operationId", audit."command", audit."targetType",
           audit."targetId", audit."beforeState", audit."afterState",
           audit."beforeRowVersion", audit."afterRowVersion",
           audit."changedFields", audit."metadata"
         ) AS "contentDigestValid"
       FROM "AdminAuditLog" AS audit
       WHERE audit."targetId" = $1
         AND audit."command" IN ('REPORT_TRIAGE', 'REPORT_RESOLUTION')
       ORDER BY audit."command"::text`,
      [created.id]
    )
    expect(reportEvidence.rows).toEqual([
      { command: 'REPORT_RESOLUTION', contentDigestValid: true },
      { command: 'REPORT_TRIAGE', contentDigestValid: true }
    ])
  }, 120_000)

  it('rejects missing, self, cross-question and mutable remediation with report writes at zero', async () => {
    if (!commandService || !workflowCommandService || !questionReportService) {
      throw new Error('workflow report services are unavailable.')
    }
    const target = await prepareApprovedQuestion(
      `report-remediation-${randomUUID()}`
    )
    const publishRequest = publishQuestionVersionRequestSchema.parse({
      expectedRowVersion: target.versionRowVersion,
      expectedQuestionRowVersion: target.questionRowVersion
    })
    const published = assertPublishQuestionVersionResponse(
      { versionId: target.versionId },
      publishRequest,
      await commandService.publishVersion(
        authority(authorId, authorToken),
        target.versionId,
        publishRequest
      )
    )
    const createRequest = createQuestionReportRequestSchema.parse({
      questionVersionId: target.versionId,
      reason: 'TYPO_OR_GRAMMAR',
      description: '조치 버전 검증을 위한 신고입니다.'
    })
    const created = assertCreateQuestionReportForRequest(
      createRequest,
      await questionReportService.createReport(
        { actorId: learnerId, rawSessionToken: learnerToken },
        createRequest
      )
    )
    const triageRequest = triageAdminQuestionReportRequestSchema.parse({
      expectedRowVersion: created.rowVersion
    })
    const triaged = assertTriageAdminQuestionReportResponse(
      { reportId: created.id },
      triageRequest,
      await workflowCommandService.triageReport(
        authority(reviewerId, reviewerToken),
        created.id,
        triageRequest
      )
    )
    const mutableRequest = createAdminQuestionVersionRequestSchema.parse({
      ...createContent(`report-remediation-draft-${randomUUID()}`),
      expectedQuestionRowVersion: published.questionRowVersion
    })
    const mutableVersion = assertCreateAdminQuestionVersionResponse(
      { questionId: target.questionId },
      mutableRequest,
      await commandService.createVersion(
        authority(authorId, authorToken),
        target.questionId,
        mutableRequest
      )
    )
    if (
      !mutableVersion.questionVersionId ||
      mutableVersion.versionRowVersion === null
    ) {
      throw new Error('Mutable remediation version is unavailable.')
    }
    const crossTarget = await prepareApprovedQuestion(
      `report-remediation-cross-${randomUUID()}`
    )
    const crossPublishRequest = publishQuestionVersionRequestSchema.parse({
      expectedRowVersion: crossTarget.versionRowVersion,
      expectedQuestionRowVersion: crossTarget.questionRowVersion
    })
    await commandService.publishVersion(
      authority(authorId, authorToken),
      crossTarget.versionId,
      crossPublishRequest
    )

    for (const remediationVersionId of [
      randomUUID(),
      target.versionId,
      crossTarget.versionId,
      mutableVersion.questionVersionId
    ]) {
      const resolveAuthority = authority(reviewerId, reviewerToken)
      const resolveRequest = resolveAdminQuestionReportRequestSchema.parse({
        expectedRowVersion: triaged.rowVersion,
        outcome: 'RESOLVED',
        reason: '조치 버전 연결을 검증합니다.',
        remediationVersionId
      })
      await expect(
        workflowCommandService.resolveReport(
          resolveAuthority,
          created.id,
          resolveRequest
        )
      ).rejects.toMatchObject({
        code: 'RESOURCE_NOT_FOUND',
        adminDisposition: 'DEFINITE_ROLLBACK'
      })
      expect(await readCommandEvidence(resolveAuthority.requestId)).toEqual({
        audit: [],
        intents: 0,
        reviews: []
      })
    }
    const remediationReviewRequest = requestContentReviewRequestSchema.parse({
      expectedRowVersion: mutableVersion.versionRowVersion
    })
    const remediationInReview = assertRequestContentReviewResponse(
      { versionId: mutableVersion.questionVersionId },
      remediationReviewRequest,
      await commandService.requestReview(
        authority(authorId, authorToken),
        mutableVersion.questionVersionId,
        remediationReviewRequest
      )
    )
    const remediationApprovalRequest =
      approveQuestionVersionRequestSchema.parse({
        expectedRowVersion: remediationInReview.versionRowVersion
      })
    const remediationApproved = assertApproveQuestionVersionResponse(
      { versionId: mutableVersion.questionVersionId },
      remediationApprovalRequest,
      await commandService.approveVersion(
        authority(reviewerId, reviewerToken),
        mutableVersion.questionVersionId,
        remediationApprovalRequest
      )
    )
    if (remediationApproved.versionRowVersion === null) {
      throw new Error('Approved remediation rowVersion is unavailable.')
    }
    const remediationPublishRequest = publishQuestionVersionRequestSchema.parse(
      {
        expectedRowVersion: remediationApproved.versionRowVersion,
        expectedQuestionRowVersion: remediationApproved.questionRowVersion
      }
    )
    assertPublishQuestionVersionResponse(
      { versionId: mutableVersion.questionVersionId },
      remediationPublishRequest,
      await commandService.publishVersion(
        authority(authorId, authorToken),
        mutableVersion.questionVersionId,
        remediationPublishRequest
      )
    )
    const validResolutionRequest =
      resolveAdminQuestionReportRequestSchema.parse({
        expectedRowVersion: triaged.rowVersion,
        outcome: 'RESOLVED',
        reason: '후속 공개 버전에서 문제를 수정했습니다.',
        remediationVersionId: mutableVersion.questionVersionId
      })
    const resolved = assertResolveAdminQuestionReportResponse(
      { reportId: created.id },
      validResolutionRequest,
      await workflowCommandService.resolveReport(
        authority(reviewerId, reviewerToken),
        created.id,
        validResolutionRequest
      )
    )
    expect(resolved).toMatchObject({
      status: 'RESOLVED',
      resolution: {
        outcome: 'RESOLVED',
        reason: validResolutionRequest.reason,
        remediationVersionId: mutableVersion.questionVersionId
      }
    })

    const olderCreateRequest = createQuestionReportRequestSchema.parse({
      questionVersionId: mutableVersion.questionVersionId,
      reason: 'LEVEL_OR_TAXONOMY',
      description: '더 오래된 공개 계보 연결을 거부해야 합니다.'
    })
    const olderCreated = assertCreateQuestionReportForRequest(
      olderCreateRequest,
      await questionReportService.createReport(
        { actorId: learnerId, rawSessionToken: learnerToken },
        olderCreateRequest
      )
    )
    const olderTriageRequest = triageAdminQuestionReportRequestSchema.parse({
      expectedRowVersion: olderCreated.rowVersion
    })
    const olderTriaged = assertTriageAdminQuestionReportResponse(
      { reportId: olderCreated.id },
      olderTriageRequest,
      await workflowCommandService.triageReport(
        authority(reviewerId, reviewerToken),
        olderCreated.id,
        olderTriageRequest
      )
    )
    const olderResolutionAuthority = authority(reviewerId, reviewerToken)
    const olderResolutionRequest =
      resolveAdminQuestionReportRequestSchema.parse({
        expectedRowVersion: olderTriaged.rowVersion,
        outcome: 'RESOLVED',
        reason: '오래된 공개 계보는 조치 버전이 될 수 없습니다.',
        remediationVersionId: target.versionId
      })
    await expect(
      workflowCommandService.resolveReport(
        olderResolutionAuthority,
        olderCreated.id,
        olderResolutionRequest
      )
    ).rejects.toMatchObject({
      code: 'RESOURCE_NOT_FOUND',
      adminDisposition: 'DEFINITE_ROLLBACK'
    })
    expect(
      await readCommandEvidence(olderResolutionAuthority.requestId)
    ).toEqual({ audit: [], intents: 0, reviews: [] })
    await expect(
      questionReportService.getReport(olderCreated.id)
    ).resolves.toMatchObject({
      status: 'TRIAGED',
      rowVersion: olderTriaged.rowVersion,
      resolution: null
    })
  }, 120_000)

  it('keeps report list count and items in one repeatable-read snapshot', async () => {
    if (!applicationRuntime || !commandService || !questionReportService) {
      throw new Error('workflow report snapshot services are unavailable.')
    }
    const snapshotQuestionReportService = questionReportService
    const target = await prepareApprovedQuestion(
      `report-list-snapshot-${randomUUID()}`
    )
    const publishRequest = publishQuestionVersionRequestSchema.parse({
      expectedRowVersion: target.versionRowVersion,
      expectedQuestionRowVersion: target.questionRowVersion
    })
    await commandService.publishVersion(
      authority(authorId, authorToken),
      target.versionId,
      publishRequest
    )
    const initialRequest = createQuestionReportRequestSchema.parse({
      questionVersionId: target.versionId,
      reason: 'OTHER',
      description: '목록 snapshot의 첫 신고입니다.'
    })
    const initial = assertCreateQuestionReportForRequest(
      initialRequest,
      await questionReportService.createReport(
        { actorId: learnerId, rawSessionToken: learnerToken },
        initialRequest
      )
    )
    const concurrentRequest = createQuestionReportRequestSchema.parse({
      questionVersionId: target.versionId,
      reason: 'ANSWER_ERROR',
      description: 'count 이후 commit되는 두 번째 신고입니다.'
    })
    let concurrentInserted = false
    const snapshotBaseClient = applicationRuntime.client
    const snapshotClient = {
      $queryRawUnsafe:
        snapshotBaseClient.$queryRawUnsafe.bind(snapshotBaseClient),
      $transaction: async (
        callback: (transaction: Prisma.TransactionClient) => Promise<unknown>,
        options?: {
          readonly isolationLevel?: Prisma.TransactionIsolationLevel
          readonly maxWait?: number
          readonly timeout?: number
        }
      ) =>
        snapshotBaseClient.$transaction(async (transaction) => {
          const wrappedTransaction = {
            $executeRaw: transaction.$executeRaw.bind(transaction),
            $queryRawUnsafe: async <Result = unknown>(
              statement: string,
              ...parameters: unknown[]
            ): Promise<Result> => {
              const result = await transaction.$queryRawUnsafe<Result>(
                statement,
                ...parameters
              )
              if (
                !concurrentInserted &&
                statement.includes('SELECT COUNT(*)::bigint AS "total"')
              ) {
                concurrentInserted = true
                await snapshotQuestionReportService.createReport(
                  { actorId: learnerId, rawSessionToken: learnerToken },
                  concurrentRequest
                )
              }
              return result
            }
          } as unknown as Prisma.TransactionClient
          return callback(wrappedTransaction)
        }, options)
    } as unknown as PrismaClient
    const snapshotRepository =
      createPrismaQuestionReportRepository(snapshotClient)
    const query = listAdminQuestionReportsQuerySchema.parse({
      questionId: target.questionId,
      page: 1,
      pageSize: 20
    })
    const snapshot = await snapshotRepository.list(query)
    expect(snapshot).toMatchObject({ total: 1 })
    expect(snapshot.items.map(({ id }) => id)).toEqual([initial.id])
    const afterCommit =
      await createPrismaQuestionReportRepository(snapshotBaseClient).list(query)
    expect(afterCommit.total).toBe(2)
    expect(afterCommit.items).toHaveLength(2)
  }, 120_000)

  it('rechecks learner report entitlement and reporter authority after service preflight', async () => {
    if (
      !applicationRuntime ||
      !authGatewayRuntime ||
      !erasureWorkerConnected ||
      !commandService
    ) {
      throw new Error('workflow drift test services are unavailable.')
    }
    const driftCommandService = commandService
    const driftApplicationClient = applicationRuntime!.client
    const reportAuditCountBefore = await adminClient.query<{ count: number }>(
      `SELECT COUNT(*)::int AS "count"
       FROM "AdminAuditLog"
       WHERE "targetType" = 'QUESTION_REPORT'`
    )
    const entitlementTarget = await prepareApprovedQuestion(
      `report-entitlement-drift-${randomUUID()}`
    )
    const entitlementPublishRequest = publishQuestionVersionRequestSchema.parse(
      {
        expectedRowVersion: entitlementTarget.versionRowVersion,
        expectedQuestionRowVersion: entitlementTarget.questionRowVersion
      }
    )
    const entitlementPublished = assertPublishQuestionVersionResponse(
      { versionId: entitlementTarget.versionId },
      entitlementPublishRequest,
      await commandService.publishVersion(
        authority(authorId, authorToken),
        entitlementTarget.versionId,
        entitlementPublishRequest
      )
    )
    const entitlementCreateRequest = createQuestionReportRequestSchema.parse({
      questionVersionId: entitlementTarget.versionId,
      reason: 'ANSWER_ERROR',
      description: '공개 포인터 변경 경계를 검증합니다.'
    })
    const entitlementRepository = createPrismaQuestionReportRepository(
      applicationRuntime.client
    )
    let retired = false
    const entitlementDriftService = createQuestionReportService({
      rateLimiter: { consume: async () => undefined },
      repository: {
        ...entitlementRepository,
        findEntitledDuplicateState: async (
          reporterId,
          questionVersionId,
          reason
        ) => {
          const state = await entitlementRepository.findEntitledDuplicateState(
            reporterId,
            questionVersionId,
            reason
          )
          if (!retired) {
            retired = true
            const retireRequest = retireQuestionVersionRequestSchema.parse({
              expectedRowVersion: entitlementPublished.versionRowVersion,
              expectedQuestionRowVersion:
                entitlementPublished.questionRowVersion
            })
            await driftCommandService.retireVersion(
              authority(reviewerId, reviewerToken),
              entitlementTarget.versionId,
              retireRequest
            )
          }
          return state
        }
      }
    })
    await expect(
      entitlementDriftService.createReport(
        { actorId: learnerId, rawSessionToken: learnerToken },
        entitlementCreateRequest
      )
    ).rejects.toMatchObject({
      code: 'RESOURCE_NOT_FOUND',
      retryable: false,
      adminDisposition: 'DEFINITE_ROLLBACK'
    })

    const authorityTarget = await prepareApprovedQuestion(
      `report-authority-drift-${randomUUID()}`
    )
    const authorityPublishRequest = publishQuestionVersionRequestSchema.parse({
      expectedRowVersion: authorityTarget.versionRowVersion,
      expectedQuestionRowVersion: authorityTarget.questionRowVersion
    })
    await commandService.publishVersion(
      authority(authorId, authorToken),
      authorityTarget.versionId,
      authorityPublishRequest
    )
    const driftToken = `test-report-drift-${randomUUID()}`
    await issueSession(learnerId, driftToken, 'USER')
    const authorityCreateRequest = createQuestionReportRequestSchema.parse({
      questionVersionId: authorityTarget.versionId,
      reason: 'AMBIGUOUS',
      description: '세션 폐기 경계를 검증합니다.'
    })
    const authorityRepository = createPrismaQuestionReportRepository(
      applicationRuntime.client
    )
    let signedOut = false
    const authorityDriftService = createQuestionReportService({
      rateLimiter: { consume: async () => undefined },
      repository: {
        ...authorityRepository,
        findEntitledDuplicateState: async (
          reporterId,
          questionVersionId,
          reason
        ) => {
          const state = await authorityRepository.findEntitledDuplicateState(
            reporterId,
            questionVersionId,
            reason
          )
          if (!signedOut) {
            signedOut = true
            await signOutOwnedSession(driftApplicationClient, driftToken)
          }
          return state
        }
      }
    })
    await expect(
      authorityDriftService.createReport(
        { actorId: learnerId, rawSessionToken: driftToken },
        authorityCreateRequest
      )
    ).rejects.toMatchObject({
      code: 'AUTH_SESSION_EXPIRED',
      retryable: false,
      adminDisposition: 'DEFINITE_ROLLBACK'
    })

    await insertCredentialUser(revocationLearnerId, 'USER')
    const revocationToken = `test-report-revocation-${randomUUID()}`
    await issueSession(revocationLearnerId, revocationToken, 'USER')
    const revocationCreateRequest = createQuestionReportRequestSchema.parse({
      questionVersionId: authorityTarget.versionId,
      reason: 'ANSWER_ERROR',
      description: '전체 세션 폐기 경계를 검증합니다.'
    })
    const revocationRepository = createPrismaQuestionReportRepository(
      applicationRuntime.client
    )
    let revoked = false
    const revocationDriftService = createQuestionReportService({
      rateLimiter: { consume: async () => undefined },
      repository: {
        ...revocationRepository,
        findEntitledDuplicateState: async (
          reporterId,
          questionVersionId,
          reason
        ) => {
          const state = await revocationRepository.findEntitledDuplicateState(
            reporterId,
            questionVersionId,
            reason
          )
          if (!revoked) {
            revoked = true
            // The retired password change used to revoke every session
            // (#504 P6a); advancing the authority generation does the same.
            await adminClient.query('BEGIN')
            try {
              await adminClient.query(
                'SET LOCAL session_replication_role = replica'
              )
              await adminClient.query(
                `UPDATE "User"
                 SET "authorityGeneration" = "authorityGeneration" + 1
                 WHERE "id" = $1`,
                [revocationLearnerId]
              )
              await adminClient.query('COMMIT')
            } catch (error: unknown) {
              await adminClient.query('ROLLBACK')
              throw error
            }
          }
          return state
        }
      }
    })
    await expect(
      revocationDriftService.createReport(
        { actorId: revocationLearnerId, rawSessionToken: revocationToken },
        revocationCreateRequest
      )
    ).rejects.toMatchObject({
      code: 'AUTH_SESSION_EXPIRED',
      retryable: false,
      adminDisposition: 'DEFINITE_ROLLBACK'
    })

    await insertCredentialUser(erasureLearnerId, 'USER')
    const erasureToken = `test-report-erasure-${randomUUID()}`
    await issueSession(erasureLearnerId, erasureToken, 'USER')
    const erasureCreateRequest = createQuestionReportRequestSchema.parse({
      questionVersionId: authorityTarget.versionId,
      reason: 'EXPLANATION_ERROR',
      description: '계정 삭제 경계를 검증합니다.'
    })
    const erasureRepository = createPrismaQuestionReportRepository(
      applicationRuntime.client
    )
    let erased = false
    const erasureDriftService = createQuestionReportService({
      rateLimiter: { consume: async () => undefined },
      repository: {
        ...erasureRepository,
        findEntitledDuplicateState: async (
          reporterId,
          questionVersionId,
          reason
        ) => {
          const state = await erasureRepository.findEntitledDuplicateState(
            reporterId,
            questionVersionId,
            reason
          )
          if (!erased) {
            erased = true
            await eraseTestUser(applicationRuntime!.client, erasureLearnerId)
          }
          return state
        }
      }
    })
    await expect(
      erasureDriftService.createReport(
        { actorId: erasureLearnerId, rawSessionToken: erasureToken },
        erasureCreateRequest
      )
    ).rejects.toMatchObject({
      code: 'AUTH_SESSION_EXPIRED',
      retryable: false,
      adminDisposition: 'DEFINITE_ROLLBACK'
    })

    const wrongNoteTarget = await prepareApprovedQuestion(
      `report-wrong-note-drift-${randomUUID()}`
    )
    const wrongNotePublishRequest = publishQuestionVersionRequestSchema.parse({
      expectedRowVersion: wrongNoteTarget.versionRowVersion,
      expectedQuestionRowVersion: wrongNoteTarget.questionRowVersion
    })
    const wrongNotePublished = assertPublishQuestionVersionResponse(
      { versionId: wrongNoteTarget.versionId },
      wrongNotePublishRequest,
      await driftCommandService.publishVersion(
        authority(authorId, authorToken),
        wrongNoteTarget.versionId,
        wrongNotePublishRequest
      )
    )
    const wrongNoteSuccessor = await prepareApprovedVersion(
      wrongNoteTarget.questionId,
      wrongNotePublished.questionRowVersion,
      `report-wrong-note-successor-${randomUUID()}`
    )
    const wrongNoteSuccessorPublishRequest =
      publishQuestionVersionRequestSchema.parse({
        expectedRowVersion: wrongNoteSuccessor.versionRowVersion,
        expectedQuestionRowVersion: wrongNoteSuccessor.questionRowVersion
      })
    await driftCommandService.publishVersion(
      authority(authorId, authorToken),
      wrongNoteSuccessor.versionId,
      wrongNoteSuccessorPublishRequest
    )
    const wrongNoteId = randomUUID()
    const wrongNoteAt = new Date()
    await adminClient.query('BEGIN')
    try {
      await adminClient.query('SET LOCAL session_replication_role = replica')
      await adminClient.query(
        `INSERT INTO "WrongNote" (
           "id", "userId", "questionId", "lastWrongQuestionVersionId",
           "currentReviewQuestionVersionId", "wrongCount", "correctStreak",
           "status", "lastWrongAt", "createdAt", "updatedAt"
         ) VALUES ($1, $2, $3, $4, $4, 1, 0, 'NEW', $5, $5, $5)`,
        [
          wrongNoteId,
          learnerId,
          wrongNoteTarget.questionId,
          wrongNoteTarget.versionId,
          wrongNoteAt
        ]
      )
      await adminClient.query('COMMIT')
    } catch (error: unknown) {
      await adminClient.query('ROLLBACK')
      throw error
    }
    const wrongNoteCreateRequest = createQuestionReportRequestSchema.parse({
      questionVersionId: wrongNoteTarget.versionId,
      reason: 'OTHER',
      description: '오답노트 단독 entitlement 변경을 검증합니다.'
    })
    const wrongNoteRepository = createPrismaQuestionReportRepository(
      applicationRuntime.client
    )
    let wrongNoteRemoved = false
    const wrongNoteDriftService = createQuestionReportService({
      rateLimiter: { consume: async () => undefined },
      repository: {
        ...wrongNoteRepository,
        findEntitledDuplicateState: async (
          reporterId,
          questionVersionId,
          reason
        ) => {
          const state = await wrongNoteRepository.findEntitledDuplicateState(
            reporterId,
            questionVersionId,
            reason
          )
          if (!wrongNoteRemoved) {
            wrongNoteRemoved = true
            await adminClient.query('BEGIN')
            try {
              await adminClient.query(
                'SET LOCAL session_replication_role = replica'
              )
              await adminClient.query(
                `DELETE FROM "WrongNote" WHERE "id" = $1`,
                [wrongNoteId]
              )
              await adminClient.query('COMMIT')
            } catch (error: unknown) {
              await adminClient.query('ROLLBACK')
              throw error
            }
          }
          return state
        }
      }
    })
    await expect(
      wrongNoteDriftService.createReport(
        { actorId: learnerId, rawSessionToken: learnerToken },
        wrongNoteCreateRequest
      )
    ).rejects.toMatchObject({
      code: 'RESOURCE_NOT_FOUND',
      retryable: false,
      adminDisposition: 'DEFINITE_ROLLBACK'
    })
    const reportCounts = await adminClient.query<{
      authorityCount: number
      entitlementCount: number
      wrongNoteCount: number
    }>(
      `SELECT
         COUNT(*) FILTER (
           WHERE "questionVersionId" = $1
         )::int AS "entitlementCount",
         COUNT(*) FILTER (
           WHERE "questionVersionId" = $2
         )::int AS "authorityCount",
         COUNT(*) FILTER (
           WHERE "questionVersionId" = $3
         )::int AS "wrongNoteCount"
       FROM "QuestionReport"`,
      [
        entitlementTarget.versionId,
        authorityTarget.versionId,
        wrongNoteTarget.versionId
      ]
    )
    expect(reportCounts.rows[0]).toEqual({
      entitlementCount: 0,
      authorityCount: 0,
      wrongNoteCount: 0
    })
    const reportAuditCountAfter = await adminClient.query<{ count: number }>(
      `SELECT COUNT(*)::int AS "count"
       FROM "AdminAuditLog"
       WHERE "targetType" = 'QUESTION_REPORT'`
    )
    expect(reportAuditCountAfter.rows[0]).toEqual(
      reportAuditCountBefore.rows[0]
    )
  }, 120_000)

  it('classifies unknown and revoked tokens through the app-role resolver with write 0', async () => {
    if (!commandService) throw new Error('Command service is unavailable.')
    const before = await readGlobalWriteCounts()
    const unknownToken = `test-command-unknown-${randomUUID()}`

    await expect(
      commandService.createQuestion(
        authority(authorId, unknownToken),
        createContent(`unknown-token-${randomUUID()}`)
      )
    ).rejects.toMatchObject({
      code: 'AUTH_SESSION_EXPIRED',
      adminDisposition: 'DEFINITE_ROLLBACK'
    })

    const revokedToken = `test-command-revoked-${randomUUID()}`
    await issueSession(authorId, revokedToken)
    if (!applicationRuntime) {
      throw new Error('Application runtime is unavailable.')
    }
    await signOutOwnedSession(applicationRuntime.client, revokedToken)
    await expect(
      commandService.createQuestion(
        authority(authorId, revokedToken),
        createContent(`revoked-token-${randomUUID()}`)
      )
    ).rejects.toMatchObject({
      code: 'AUTH_SESSION_EXPIRED',
      adminDisposition: 'DEFINITE_ROLLBACK'
    })

    expect(await readGlobalWriteCounts()).toEqual(before)
  })
})
