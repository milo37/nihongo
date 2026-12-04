import { randomUUID } from 'node:crypto'
import { getDashboardInsightsResponseSchema } from '@nihongo/contracts/dashboard/get-dashboard-insights'
import { getDashboardStatsResponseSchema } from '@nihongo/contracts/dashboard/get-dashboard-stats'
import type { QuestionType } from '@nihongo/contracts/common/enum'
import { getWrongNoteResponseSchema } from '@nihongo/contracts/wrong-note/get-wrong-note'
import {
  listReviewListQuerySchema,
  listReviewListResponseSchema
} from '@nihongo/contracts/wrong-note/list-review-list'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { issueOwnedSession } from '../auth/ownedSessionAuthority.js'
import { parseApiEnvironment } from '../config/env.js'
import {
  createDatabaseRuntime,
  createRoleDatabaseRuntime
} from '../db/database.js'
import { assertSafeTestDatabase } from '../db/databaseTargetGuard.js'
import { Prisma } from '../generated/prisma/client.js'
import { createPrismaStudyDraftRepository } from '../study/studyDraftRepository.js'
import {
  createPrismaStudySessionRepository,
  type ExistingStudyOwner
} from '../study/studySessionRepository.js'
import { createPrismaStudySubmissionRepository } from '../study/studySubmissionRepository.js'
import { createStudySubmissionService } from '../study/studySubmissionService.js'
import { createPrismaDashboardInsightsRepository } from './dashboardInsightsRepository.js'
import { createPrismaDashboardRepository } from './dashboardRepository.js'
import { createDashboardService } from './dashboardService.js'
import { createDashboardInsightsService } from './dashboardInsightsService.js'
import { createPrismaWrongNoteRepository } from '../wrong-note/wrongNoteRepository.js'
import { createWrongNoteService } from '../wrong-note/wrongNoteService.js'
import {
  createPrismaWrongNoteReviewListRepository,
  createWrongNoteReviewListService
} from '../wrong-note/wrongNoteReviewList.js'
import {
  createPrismaStudyGoalRepository,
  createStudyGoalService
} from '../member/studyGoal.js'

const DAY_MILLISECONDS = 86_400_000

const environment = parseApiEnvironment(process.env)
const adminDatabaseUrl = process.env.ADMIN_DATABASE_URL
if (!adminDatabaseUrl) {
  throw new Error('Integration requires the admin test URL.')
}
const appFixtureDatabaseUrl = process.env.TEST_APP_FIXTURE_DATABASE_URL
if (!appFixtureDatabaseUrl) {
  throw new Error('Integration requires the auth-gateway test URL.')
}
assertSafeTestDatabase({
  nodeEnvironment: environment.NODE_ENV,
  databaseUrl: environment.DATABASE_URL,
  productionDatabaseUrl: process.env.PRODUCTION_DATABASE_URL
})

const database = createRoleDatabaseRuntime(
  environment.DATABASE_URL,
  'nihongo_app'
)
const adminDatabase = createDatabaseRuntime(adminDatabaseUrl)
const authGatewayDatabase = createRoleDatabaseRuntime(
  appFixtureDatabaseUrl,
  'nihongo_app'
)
const sessionRepository = createPrismaStudySessionRepository(database.client)
const submissionRepository = createPrismaStudySubmissionRepository(
  database.client
)
const insightsService = createDashboardInsightsService(
  createPrismaDashboardInsightsRepository(database.client)
)
const wrongNoteService = createWrongNoteService(
  createPrismaWrongNoteRepository(database.client)
)
const reviewListService = createWrongNoteReviewListService(
  createPrismaWrongNoteReviewListRepository(database.client)
)
const statsService = createDashboardService(
  createPrismaDashboardRepository(database.client)
)

interface SubmittedFixture {
  readonly questionIds: readonly string[]
  readonly sessionId: string
}

const createUser = async (
  label: string
): Promise<{ sessionToken: string; userId: string }> => {
  const userId = randomUUID()
  const accountId = randomUUID()
  const now = new Date()
  await adminDatabase.client.$transaction(async (transaction) => {
    await transaction.$executeRaw`
      INSERT INTO "User" (
        "id", "name", "email", "emailVerified", "role", "targetLevel",
        "accountStatus", "createdAt", "updatedAt"
      ) VALUES (
        ${userId}::uuid, ${`${label}`},
        ${`test-${label}-${randomUUID()}@example.test`}, true, 'USER', 'N5',
        'ACTIVE', ${now}, ${now}
      )
    `
    await transaction.$executeRaw`
      INSERT INTO "Account" (
        "id", "accountId", "providerId", "userId", "password",
        "createdAt", "updatedAt"
      ) VALUES (
        ${accountId}, ${userId}, 'credential', ${userId}::uuid,
        'test-integration-password-hash', ${now}, ${now}
      )
    `
  })
  const sessionToken = `test-insights-${label}-${randomUUID()}`
  const sessionId = randomUUID()
  await issueOwnedSession(database.client, {
    userId,
    authorityGeneration: 1,
    role: 'USER',
    accountStatus: 'ACTIVE',
    sessionId,
    token: sessionToken,
    ipAddress: '127.0.0.1',
    userAgent: 'test-dashboard-insights',
    remember: false
  })
  return { sessionToken, userId }
}

const submitRandomSession = async ({
  correctPattern,
  level = 'N5',
  owner,
  requestedCount,
  subject = 'VOCABULARY',
  submittedAt
}: {
  readonly correctPattern: readonly boolean[]
  readonly level?: 'N5' | 'N1'
  readonly owner: Extract<ExistingStudyOwner, { kind: 'USER' }>
  readonly requestedCount: number
  readonly subject?: 'VOCABULARY' | 'READING'
  readonly submittedAt: Date
}): Promise<SubmittedFixture> => {
  const startedAt = new Date(submittedAt.getTime() - 1_000)
  const created = await sessionRepository.createRandom({
    level,
    subject,
    owner,
    requestedCount,
    startedAt,
    expiresAt: new Date(startedAt.getTime() + DAY_MILLISECONDS)
  })
  const materials = await database.client.studySessionQuestion.findMany({
    where: { studySessionId: created.session.id },
    orderBy: { ordinal: 'asc' },
    select: {
      id: true,
      questionId: true,
      questionVersion: { select: { correctOptionId: true } }
    }
  })
  if (materials.length === 0) {
    throw new Error('Random fixture requires selected questions.')
  }
  const answers = materials.map((material, index) => ({
    studySessionQuestionId: material.id,
    selectedOptionId:
      correctPattern[index] === true
        ? material.questionVersion.correctOptionId
        : null,
    elapsedSec: 10 + index
  }))
  const saved = await createPrismaStudyDraftRepository(
    database.client
  ).saveAtomic({
    sessionId: created.session.id,
    idempotencyKey: randomUUID(),
    owner,
    observedAt: submittedAt,
    body: { expectedRevision: 0, currentOrdinal: 1, answers }
  })
  await createStudySubmissionService(
    submissionRepository,
    () => submittedAt
  ).submit(
    created.session.id,
    randomUUID(),
    {
      answers,
      durationSec: materials.reduce((total, _, index) => total + 10 + index, 0),
      expectedDraftRevision: saved.response.revision
    },
    owner
  )
  return {
    sessionId: created.session.id,
    questionIds: materials.map(({ questionId }) => questionId)
  }
}

const submitWrongNoteSession = async (
  owner: Extract<ExistingStudyOwner, { kind: 'USER' }>,
  submittedAt: Date
): Promise<SubmittedFixture> => {
  const startedAt = new Date(submittedAt.getTime() - 1_000)
  const created = await sessionRepository.create({
    level: 'N5',
    subject: 'VOCABULARY',
    mode: 'WRONG_NOTE',
    owner,
    requestedCount: 1,
    practiceContractVersion: 2,
    startedAt,
    expiresAt: new Date(startedAt.getTime() + DAY_MILLISECONDS)
  })
  const material = await database.client.studySessionQuestion.findFirstOrThrow({
    where: { studySessionId: created.session.id },
    select: { id: true, questionId: true }
  })
  await createStudySubmissionService(
    submissionRepository,
    () => submittedAt
  ).submit(
    created.session.id,
    randomUUID(),
    {
      answers: [
        {
          studySessionQuestionId: material.id,
          selectedOptionId: null,
          elapsedSec: 0
        }
      ],
      durationSec: 0,
      expectedDraftRevision: 0
    },
    owner
  )
  return { sessionId: created.session.id, questionIds: [material.questionId] }
}

const readOwnedBusinessSnapshot = async (userId: string): Promise<unknown> =>
  await database.client.$queryRaw`
    SELECT jsonb_build_object(
      'sessions', (SELECT COUNT(*) FROM "StudySession" WHERE "userId" = ${userId}::uuid),
      'answers', (
        SELECT COUNT(*) FROM "StudyAnswer" AS answer
        JOIN "StudySessionQuestion" AS item
          ON item."id" = answer."studySessionQuestionId"
        JOIN "StudySession" AS session
          ON session."id" = item."studySessionId"
        WHERE session."userId" = ${userId}::uuid
      ),
      'wrongNotes', (SELECT COUNT(*) FROM "WrongNote" WHERE "userId" = ${userId}::uuid),
      'reviewSchedules', (
        SELECT COUNT(*) FROM "ReviewSchedule" AS schedule
        JOIN "WrongNote" AS note ON note."id" = schedule."wrongNoteId"
        WHERE note."userId" = ${userId}::uuid
      )
    ) AS snapshot
  `

beforeAll(async () => {
  await database.client.$queryRaw`SELECT 1`
  await adminDatabase.client.$queryRaw`SELECT 1`
  await authGatewayDatabase.client.$queryRaw`SELECT 1`
})

afterAll(async () => {
  await Promise.all([
    database.disconnect(),
    adminDatabase.disconnect(),
    authGatewayDatabase.disconnect()
  ])
})

describe.sequential('Dashboard insights PostgreSQL projection', () => {
  let ownerUserId: string
  let ownerSessionToken: string
  let foreignUserId: string
  let foreignSessionToken: string
  let repeatedQuestionId: string

  beforeAll(async () => {
    const ownerFixture = await createUser('owner')
    ownerUserId = ownerFixture.userId
    ownerSessionToken = ownerFixture.sessionToken
    const foreignFixture = await createUser('foreign')
    foreignUserId = foreignFixture.userId
    foreignSessionToken = foreignFixture.sessionToken
    const now = Date.now()
    const owner = { kind: 'USER' as const, userId: ownerUserId }
    await submitRandomSession({
      owner,
      requestedCount: 5,
      correctPattern: [false, true, false, true, false],
      submittedAt: new Date(now - 2 * DAY_MILLISECONDS)
    })
    const repeated = await submitWrongNoteSession(
      owner,
      new Date(now - DAY_MILLISECONDS)
    )
    repeatedQuestionId = repeated.questionIds[0]!
    await submitRandomSession({
      owner: { kind: 'USER', userId: foreignUserId },
      requestedCount: 1,
      correctPattern: [false],
      submittedAt: new Date(now - DAY_MILLISECONDS)
    })
  })

  it('raw StudyAnswer와 fixed/tag aggregate를 재조정하고 owner 격리·write 0을 지킨다', async () => {
    const before = await readOwnedBusinessSnapshot(ownerUserId)
    const response = getDashboardInsightsResponseSchema.parse(
      await insightsService.getDashboardInsights({
        sessionToken: ownerSessionToken,
        userId: ownerUserId
      })
    )
    const after = await readOwnedBusinessSnapshot(ownerUserId)
    const fromInclusive = new Date(response.window.fromInclusive)
    const toInclusive = new Date(response.window.toInclusive)
    const [overall] = await database.client.$queryRaw<
      Array<{
        attemptedCount: bigint
        correctCount: bigint
        elapsedTotal: bigint
        lastAnsweredAt: Date | null
      }>
    >`
      SELECT
        COUNT(*)::bigint AS "attemptedCount",
        COUNT(*) FILTER (WHERE answer."isCorrect")::bigint AS "correctCount",
        COALESCE(SUM(answer."elapsedSec"), 0)::bigint AS "elapsedTotal",
        MAX(answer."answeredAt") AS "lastAnsweredAt"
      FROM "StudySession" AS session
      JOIN "StudySessionQuestion" AS item
        ON item."studySessionId" = session."id"
      JOIN "StudyAnswer" AS answer
        ON answer."studySessionQuestionId" = item."id"
        AND answer."questionVersionId" = item."questionVersionId"
      WHERE session."userId" = ${ownerUserId}::uuid
        AND session."status" = 'SUBMITTED'::"StudySessionStatus"
        AND answer."answeredAt" >= ${fromInclusive}
        AND answer."answeredAt" <= ${toInclusive}
    `
    if (!overall) throw new Error('Raw aggregate row is required.')

    expect(after).toEqual(before)
    expect(response.stats.overall).toEqual({
      attemptedCount: Number(overall.attemptedCount),
      correctCount: Number(overall.correctCount),
      correctRateBasisPoints: Number(
        (overall.correctCount * 10_000n + overall.attemptedCount / 2n) /
          overall.attemptedCount
      ),
      averageElapsedSec: Number(
        (overall.elapsedTotal + overall.attemptedCount / 2n) /
          overall.attemptedCount
      ),
      lastAnsweredAt: overall.lastAnsweredAt?.toISOString() ?? null
    })
    expect(response.stats.overall.attemptedCount).toBe(6)
    expect(response.reviewQueueCounts.repeated).toBeGreaterThanOrEqual(1)
    // JLP-812: due means NEW or AGAIN on a public question, before any
    // review schedule date (the fixture's schedules are all in the future).
    const toReviewCount = await database.client.wrongNote.count({
      where: {
        userId: ownerUserId,
        status: { in: ['NEW', 'AGAIN'] },
        question: {
          lifecycleStatus: 'ACTIVE',
          currentPublishedVersion: { is: { status: 'PUBLISHED' } }
        }
      }
    })
    expect(toReviewCount).toBeGreaterThan(0)
    expect(response.reviewQueueCounts.due).toBe(toReviewCount)
    expect(
      response.recommendations
        .filter((recommendation) => recommendation.kind === 'DUE_REVIEW')
        .reduce(
          (total, recommendation) =>
            total +
            (recommendation.kind === 'DUE_REVIEW'
              ? recommendation.reason.dueCount
              : 0),
          0
        )
    ).toBeGreaterThan(0)

    const levelTotal = response.stats.byLevel.reduce(
      (total, stat) => total + stat.attemptedCount,
      0
    )
    const subjectTotal = response.stats.bySubject.reduce(
      (total, stat) => total + stat.attemptedCount,
      0
    )
    const typeTotal = response.stats.byQuestionType.reduce(
      (total, stat) => total + stat.attemptedCount,
      0
    )
    expect([levelTotal, subjectTotal, typeTotal]).toEqual([6, 6, 6])

    const rawTags = await database.client.$queryRaw<
      Array<{ attemptedCount: bigint; correctCount: bigint; tagId: string }>
    >`
      SELECT
        version_tag."tagId",
        COUNT(*)::bigint AS "attemptedCount",
        COUNT(*) FILTER (WHERE answer."isCorrect")::bigint AS "correctCount"
      FROM "StudySession" AS session
      JOIN "StudySessionQuestion" AS item
        ON item."studySessionId" = session."id"
      JOIN "StudyAnswer" AS answer
        ON answer."studySessionQuestionId" = item."id"
        AND answer."questionVersionId" = item."questionVersionId"
      JOIN "QuestionVersionTag" AS version_tag
        ON version_tag."questionVersionId" = item."questionVersionId"
      WHERE session."userId" = ${ownerUserId}::uuid
        AND session."status" = 'SUBMITTED'::"StudySessionStatus"
        AND answer."answeredAt" >= ${fromInclusive}
        AND answer."answeredAt" <= ${toInclusive}
      GROUP BY version_tag."tagId"
      ORDER BY version_tag."tagId"
    `
    expect(response.stats.byTagTotal).toBe(rawTags.length)
    expect(
      response.stats.byTag.map(({ attemptedCount, correctCount, tagId }) => ({
        tagId,
        attemptedCount: BigInt(attemptedCount),
        correctCount: BigInt(correctCount)
      }))
    ).toEqual(rawTags)

    const foreign = await insightsService.getDashboardInsights({
      sessionToken: foreignSessionToken,
      userId: foreignUserId
    })
    expect(foreign.stats.overall.attemptedCount).toBe(1)
    expect(foreign.stats.overall.correctCount).toBe(0)
  })

  it('archived current question을 actionability에서 제외하되 pinned historical fact는 보존한다', async () => {
    const original = await adminDatabase.client.question.findUniqueOrThrow({
      where: { id: repeatedQuestionId },
      select: {
        lifecycleStatus: true,
        archivedAt: true,
        currentPublishedVersionId: true
      }
    })
    const before = await insightsService.getDashboardInsights({
      sessionToken: ownerSessionToken,
      userId: ownerUserId
    })

    try {
      await adminDatabase.client.$transaction(async (transaction) => {
        await transaction.$executeRawUnsafe(
          'SET LOCAL session_replication_role = replica'
        )
        await transaction.question.update({
          where: { id: repeatedQuestionId },
          data: {
            lifecycleStatus: 'ARCHIVED',
            archivedAt: new Date(),
            currentPublishedVersionId: null
          }
        })
      })
      const archived = await insightsService.getDashboardInsights({
        sessionToken: ownerSessionToken,
        userId: ownerUserId
      })

      expect(archived.stats).toEqual(before.stats)
      expect(archived.reviewQueueCounts.repeated).toBeLessThan(
        before.reviewQueueCounts.repeated
      )
      expect(
        archived.recommendations.some(
          (recommendation) =>
            recommendation.kind === 'REPEATED_WRONG' &&
            recommendation.reason.questionId === repeatedQuestionId
        )
      ).toBe(false)
    } finally {
      await adminDatabase.client.$transaction(async (transaction) => {
        await transaction.$executeRawUnsafe(
          'SET LOCAL session_replication_role = replica'
        )
        await transaction.question.update({
          where: { id: repeatedQuestionId },
          data: original
        })
      })
    }
  })

  it('#1368 listening questions, sets and wrong notes stay off the dashboard; the wrong note detail brings the dialogue', async () => {
    const before = await insightsService.getDashboardInsights({
      sessionToken: ownerSessionToken,
      userId: ownerUserId
    })
    const answered = await adminDatabase.client.studySessionQuestion.findMany({
      where: { studySession: { userId: ownerUserId } },
      select: { questionId: true }
    })
    const unanswered = await adminDatabase.client.question.findFirstOrThrow({
      where: {
        lifecycleStatus: 'ACTIVE',
        id: { notIn: answered.map(({ questionId }) => questionId) },
        currentPublishedVersion: {
          is: { level: 'N5', subject: 'GRAMMAR', status: 'PUBLISHED' }
        }
      },
      orderBy: { id: 'asc' },
      select: { currentPublishedVersionId: true }
    })
    const repeated = await adminDatabase.client.question.findUniqueOrThrow({
      where: { id: repeatedQuestionId },
      select: { currentPublishedVersionId: true }
    })
    const listeningSessions = await adminDatabase.client.studySession.findMany({
      where: {
        userId: ownerUserId,
        questions: { some: { questionId: repeatedQuestionId } }
      },
      select: { id: true, subject: true }
    })
    expect(listeningSessions.length).toBeGreaterThan(0)
    const versionIds = [
      unanswered.currentPublishedVersionId!,
      repeated.currentPublishedVersionId!
    ]
    const originals = await adminDatabase.client.questionVersion.findMany({
      where: { id: { in: versionIds } },
      select: {
        id: true,
        subject: true,
        questionType: true,
        questionText: true
      }
    })
    // Turn rows into listening ones in place, as if the listening import had
    // published them and the member had studied a listening set through the
    // API (triggers off, checks still on; N5 listening is QUICK_RESPONSE).
    const asReplica = async (
      change: (transaction: Prisma.TransactionClient) => Promise<unknown>
    ) =>
      await adminDatabase.client.$transaction(async (transaction) => {
        await transaction.$executeRawUnsafe(
          'SET LOCAL session_replication_role = replica'
        )
        await change(transaction)
      })
    const toListening = async (ids: readonly string[]) =>
      await asReplica((transaction) =>
        transaction.questionVersion.updateMany({
          where: { id: { in: [...ids] } },
          data: {
            subject: 'LISTENING',
            questionType: 'QUICK_RESPONSE',
            // A quick response question has no question text.
            questionText: '',
            listeningScript: [{ speaker: 'N', text: '聴解のテストです。' }]
          }
        })
      )
    const readDashboard = async () => {
      const insights = getDashboardInsightsResponseSchema.parse(
        await insightsService.getDashboardInsights({
          sessionToken: ownerSessionToken,
          userId: ownerUserId
        })
      )
      const stats = getDashboardStatsResponseSchema.parse(
        await statsService.getDashboardStats(ownerUserId, {})
      )
      expect(JSON.stringify(insights)).not.toContain('LISTENING')
      expect(JSON.stringify(stats)).not.toContain('LISTENING')
      // The subject totals and the daily counts are the same sessions.
      expect(
        stats.dailyStudyCountLast7Days.reduce(
          (total, { count }) => total + count,
          0
        )
      ).toBe(stats.totalAnsweredCount)
      return { insights, stats }
    }

    const plainDetail = getWrongNoteResponseSchema.parse(
      await wrongNoteService.getWrongNote(ownerUserId, repeatedQuestionId)
    )
    expect(plainDetail.question).not.toHaveProperty('listeningScript')
    expect(plainDetail.question).not.toHaveProperty('listeningAudio')

    try {
      await toListening([unanswered.currentPublishedVersionId!])
      const published = await readDashboard()
      expect(published.insights.stats).toEqual(before.stats)

      await toListening([repeated.currentPublishedVersionId!])
      await asReplica((transaction) =>
        transaction.studySession.updateMany({
          where: { id: { in: listeningSessions.map(({ id }) => id) } },
          data: { subject: 'LISTENING' }
        })
      )
      await readDashboard()

      // #1368 v5: the wrong note detail of that question brings its dialogue
      // and audio slot, with the options as text, like the result.
      const detail = getWrongNoteResponseSchema.parse(
        await wrongNoteService.getWrongNote(ownerUserId, repeatedQuestionId)
      )
      expect(detail.question.subject).toBe('LISTENING')
      // No question text: the list line is the first dialogue line.
      expect(detail.wrongNote.questionPreview).toBe('聴解のテストです。')
      // The review list line of the same note, in whichever state it is.
      const reviewItems = []
      for (const state of ['TO_REVIEW', 'REVIEWED'] as const) {
        const page = listReviewListResponseSchema.parse(
          await reviewListService.listReviewList(
            ownerUserId,
            listReviewListQuerySchema.parse({ state, pageSize: 100 })
          )
        )
        reviewItems.push(...page.items)
      }
      expect(
        reviewItems.find(({ questionId }) => questionId === repeatedQuestionId)
      ).toMatchObject({
        subject: 'LISTENING',
        questionPreview: '聴解のテストです。'
      })
      expect(detail.question.listeningScript).toEqual([
        { speaker: 'N', text: '聴解のテストです。' }
      ])
      // No audio list in this release yet, so the slot is there and null.
      expect(detail.question).toHaveProperty('listeningAudio', null)
      expect(detail.question.options.map(({ text }) => text)).toEqual(
        (
          await adminDatabase.client.questionOption.findMany({
            where: { questionVersionId: repeated.currentPublishedVersionId! },
            orderBy: { ordinal: 'asc' },
            select: { text: true }
          })
        ).map(({ text }) => text)
      )
    } finally {
      await asReplica(async (transaction) => {
        for (const original of originals) {
          await transaction.questionVersion.update({
            where: { id: original.id },
            data: {
              subject: original.subject,
              questionType: original.questionType,
              questionText: original.questionText,
              listeningScript: Prisma.DbNull
            }
          })
        }
        for (const session of listeningSessions) {
          await transaction.studySession.update({
            where: { id: session.id },
            data: { subject: session.subject }
          })
        }
      })
    }
  })

  it('#1090 counts only the answers of sets submitted today (Asia/Seoul)', async () => {
    const { userId } = await createUser('study-goal')
    const owner = { kind: 'USER' as const, userId }
    const studyGoals = createStudyGoalService(
      createPrismaStudyGoalRepository(database.client)
    )
    expect(await studyGoals.read(userId)).toMatchObject({
      onboardingRequired: true,
      todayAnsweredCount: 0
    })
    await submitRandomSession({
      owner,
      requestedCount: 1,
      correctPattern: [true],
      submittedAt: new Date(Date.now() - DAY_MILLISECONDS)
    })
    const today = await submitRandomSession({
      owner,
      requestedCount: 2,
      correctPattern: [true, false],
      submittedAt: new Date()
    })
    expect(today.questionIds).toHaveLength(2)
    expect(await studyGoals.read(userId)).toMatchObject({
      todayAnsweredCount: 2
    })
  })

  it('JLP-1018 a reading round 4 type stays off the insights; stats still count it', async () => {
    const { userId, sessionToken } = await createUser('reading-round4')
    const owner = { kind: 'USER' as const, userId }
    const readInsights = async () =>
      getDashboardInsightsResponseSchema.parse(
        await insightsService.getDashboardInsights({ sessionToken, userId })
      )
    const empty = await readInsights()
    const submitted = await submitRandomSession({
      owner,
      level: 'N1',
      subject: 'READING',
      requestedCount: 2,
      correctPattern: [false, true],
      submittedAt: new Date(Date.now() - 2 * DAY_MILLISECONDS)
    })
    const versions = await adminDatabase.client.studySessionQuestion.findMany({
      where: { studySessionId: submitted.sessionId },
      select: {
        questionVersion: { select: { id: true, questionType: true } }
      }
    })
    expect(versions.length).toBeGreaterThan(0)
    // Before the change the answers show as N1 reading.
    expect(JSON.stringify((await readInsights()).stats)).toContain('READING')
    // Turn the versions into N1 integrated comprehension in place (triggers
    // off, checks on: the widened check accepts the pair).
    const setTypes = async (
      types: ReadonlyArray<readonly [string, QuestionType]>
    ) =>
      await adminDatabase.client.$transaction(async (transaction) => {
        await transaction.$executeRawUnsafe(
          'SET LOCAL session_replication_role = replica'
        )
        for (const [id, questionType] of types) {
          await transaction.questionVersion.update({
            where: { id },
            data: { questionType }
          })
        }
      })
    try {
      await setTypes(
        versions.map(({ questionVersion }) => [
          questionVersion.id,
          'INTEGRATED_COMPREHENSION'
        ])
      )
      const insights = await readInsights()
      expect(JSON.stringify(insights)).not.toContain('INTEGRATED_COMPREHENSION')
      expect(insights.stats).toEqual(empty.stats)
      const stats = getDashboardStatsResponseSchema.parse(
        await statsService.getDashboardStats(userId, {})
      )
      expect(stats.totalAnsweredCount).toBe(versions.length)
    } finally {
      await setTypes(
        versions.map(({ questionVersion }) => [
          questionVersion.id,
          questionVersion.questionType
        ])
      )
    }
  })
})
