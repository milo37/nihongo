import type { PassageFuriganaRow } from '../question/passageFurigana.js'
import { findQuestionTextFurigana } from '../question/reviewedFurigana.js'
import type {
  DashboardRepeatedWrongQuestion,
  DashboardSubjectStat
} from '@nihongo/contracts/dashboard/get-dashboard-stats'
import {
  Prisma,
  type PrismaClient,
  type StudyMode
} from '../generated/prisma/client.js'
import { dashboardSubjectIn } from './dashboardSubjects.js'

export interface DashboardReadWindow {
  readonly activityFromInclusive: Date | null
  readonly activityToExclusive: Date | null
  readonly dailyFromInclusive: Date
  readonly dailyToExclusive: Date
  readonly level: DashboardRepeatedWrongQuestion['level'] | null
  readonly userId: string
}

export interface DashboardSubjectAggregateRecord {
  readonly answeredCount: bigint
  readonly correctCount: bigint
  readonly subject: DashboardSubjectStat['subject']
}

export interface DashboardRecentSessionRecord {
  readonly correctCount: number
  readonly correctRateBasisPoints: number
  readonly durationSec: number
  readonly id: string
  readonly level: 'N5' | 'N4' | 'N3' | 'N2' | 'N1'
  readonly mode: StudyMode
  readonly subject: DashboardSubjectStat['subject']
  readonly submittedAt: Date
  readonly totalCount: number
}

export interface DashboardDailyAggregateRecord {
  readonly count: bigint
  readonly date: string
}

interface DashboardWrongNoteCountsRecord {
  readonly solvedCount: bigint
  readonly totalCount: bigint
}

interface DashboardRepeatedWrongRecord {
  readonly lastWrongAt: Date
  readonly level: DashboardRepeatedWrongQuestion['level']
  readonly questionId: string
  readonly questionText: string
  /** JLP-1006: the shown version and its question text readings. */
  readonly questionVersionId?: string
  readonly questionTextFurigana?: PassageFuriganaRow
  readonly status: DashboardRepeatedWrongQuestion['status']
  readonly subject: DashboardRepeatedWrongQuestion['subject']
  readonly wrongCount: number
}

export interface DashboardSnapshotRecord {
  readonly dailyCounts: readonly DashboardDailyAggregateRecord[]
  readonly noteCounts: DashboardWrongNoteCountsRecord
  readonly recentSessions: readonly DashboardRecentSessionRecord[]
  readonly repeatedWrongQuestions: readonly DashboardRepeatedWrongRecord[]
  readonly subjectStats: readonly DashboardSubjectAggregateRecord[]
}

export interface DashboardRepository {
  readOwnedSnapshot: (
    input: DashboardReadWindow
  ) => Promise<DashboardSnapshotRecord>
}

export class DashboardRepositoryUnavailableError extends Error {
  constructor(options: ErrorOptions) {
    super('Dashboard repository is unavailable.', options)
    this.name = 'DashboardRepositoryUnavailableError'
  }
}

export class DashboardRepositoryIntegrityError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options)
    this.name = 'DashboardRepositoryIntegrityError'
  }
}

const UNAVAILABLE_PRISMA_CODES = new Set(['P1001', 'P1002', 'P2024', 'P2034'])

const isDatabaseUnavailableError = (error: unknown): boolean =>
  error instanceof Prisma.PrismaClientInitializationError ||
  (error instanceof Prisma.PrismaClientKnownRequestError &&
    UNAVAILABLE_PRISMA_CODES.has(error.code))

const executeRepositoryOperation = async <Result>(
  operation: () => Promise<Result>
): Promise<Result> => {
  try {
    return await operation()
  } catch (error: unknown) {
    if (isDatabaseUnavailableError(error)) {
      throw new DashboardRepositoryUnavailableError({ cause: error })
    }
    throw error
  }
}

const toActivityRangeSql = (input: DashboardReadWindow): Prisma.Sql =>
  input.activityFromInclusive && input.activityToExclusive
    ? Prisma.sql`
        AND session."submittedAt" >= ${input.activityFromInclusive}
        AND session."submittedAt" < ${input.activityToExclusive}`
    : Prisma.sql``

// JLP-853: a session counts for its own level; a wrong note for the level of
// the question version it was last missed on.
const toSessionLevelSql = (input: DashboardReadWindow): Prisma.Sql =>
  input.level
    ? Prisma.sql`
        AND session."level" = ${input.level}::"JlptLevel"`
    : Prisma.sql``

const toNoteLevelSql = (input: DashboardReadWindow): Prisma.Sql =>
  input.level
    ? Prisma.sql`
        AND EXISTS (
          SELECT 1 FROM "QuestionVersion" AS note_version
          WHERE note_version."questionId" = note."questionId"
            AND note_version."id" = note."lastWrongQuestionVersionId"
            AND note_version."level" = ${input.level}::"JlptLevel"
        )`
    : Prisma.sql``

const SESSION_SUBJECT = Prisma.sql`
              AND ${dashboardSubjectIn('session."subject"')}`

// A wrong note counts by the subject of the version it was last missed on.
const NOTE_SUBJECT = Prisma.sql`
              AND EXISTS (
                SELECT 1 FROM "QuestionVersion" AS subject_version
                WHERE subject_version."questionId" = note."questionId"
                  AND subject_version."id" = note."lastWrongQuestionVersionId"
                  AND ${dashboardSubjectIn('subject_version."subject"')}
              )`

export const createPrismaDashboardRepository = (
  client: PrismaClient
): DashboardRepository => ({
  readOwnedSnapshot: (input) =>
    executeRepositoryOperation(async () =>
      client.$transaction(
        async (transaction) => {
          await transaction.$executeRaw`SET TRANSACTION READ ONLY`
          const activityRange = toActivityRangeSql(input)
          const sessionLevel = toSessionLevelSql(input)
          const noteLevel = toNoteLevelSql(input)
          const subjectStats = await transaction.$queryRaw<
            DashboardSubjectAggregateRecord[]
          >(Prisma.sql`
            SELECT
              session."subject",
              SUM(result."totalCount")::bigint AS "answeredCount",
              SUM(result."correctCount")::bigint AS "correctCount"
            FROM "StudySession" AS session
            JOIN "StudyResult" AS result
              ON result."studySessionId" = session."id"
            WHERE session."userId" = ${input.userId}::uuid
              AND session."status" = 'SUBMITTED'::"StudySessionStatus"
              AND session."submittedAt" IS NOT NULL
              ${activityRange}
              ${sessionLevel}
              ${SESSION_SUBJECT}
            GROUP BY session."subject"
            ORDER BY CASE session."subject"
              WHEN 'VOCABULARY'::"QuestionSubject" THEN 1
              WHEN 'GRAMMAR'::"QuestionSubject" THEN 2
              WHEN 'READING'::"QuestionSubject" THEN 3
            END`)

          const recentSessions = await transaction.$queryRaw<
            DashboardRecentSessionRecord[]
          >(Prisma.sql`
            SELECT
              session."id",
              session."level",
              session."subject",
              session."mode",
              result."totalCount",
              result."correctCount",
              result."correctRateBasisPoints",
              result."durationSec",
              session."submittedAt"
            FROM "StudySession" AS session
            JOIN "StudyResult" AS result
              ON result."studySessionId" = session."id"
            WHERE session."userId" = ${input.userId}::uuid
              AND session."status" = 'SUBMITTED'::"StudySessionStatus"
              AND session."submittedAt" IS NOT NULL
              ${activityRange}
              ${sessionLevel}
              ${SESSION_SUBJECT}
            ORDER BY session."submittedAt" DESC, session."id" ASC
            LIMIT 5`)

          const dailyCounts = await transaction.$queryRaw<
            DashboardDailyAggregateRecord[]
          >(Prisma.sql`
            SELECT
              TO_CHAR(
                session."submittedAt" AT TIME ZONE 'UTC',
                'YYYY-MM-DD'
              ) AS "date",
              SUM(result."totalCount")::bigint AS "count"
            FROM "StudySession" AS session
            JOIN "StudyResult" AS result
              ON result."studySessionId" = session."id"
            WHERE session."userId" = ${input.userId}::uuid
              AND session."status" = 'SUBMITTED'::"StudySessionStatus"
              AND session."submittedAt" IS NOT NULL
              ${activityRange}
              ${sessionLevel}
              ${SESSION_SUBJECT}
              AND session."submittedAt" >= ${input.dailyFromInclusive}
              AND session."submittedAt" < ${input.dailyToExclusive}
            GROUP BY 1
            ORDER BY 1`)

          const noteCountRows = await transaction.$queryRaw<
            DashboardWrongNoteCountsRecord[]
          >(Prisma.sql`
            SELECT
              COUNT(*)::bigint AS "totalCount",
              -- JLP-812: "reviewed" counts every right answer after a miss.
              COUNT(*) FILTER (
                WHERE note."status" IN (
                  'REVIEWING'::"WrongNoteStatus",
                  'SOLVED'::"WrongNoteStatus"
                )
              )::bigint AS "solvedCount"
            FROM "WrongNote" AS note
            WHERE note."userId" = ${input.userId}::uuid
              ${noteLevel}
              ${NOTE_SUBJECT}`)
          const noteCounts = noteCountRows[0]
          if (!noteCounts) {
            throw new DashboardRepositoryIntegrityError(
              'Dashboard WrongNote count query returned no row.'
            )
          }

          const repeatedRows = await transaction.$queryRaw<
            DashboardRepeatedWrongRecord[]
          >(Prisma.sql`
            SELECT
              note."questionId",
              version."id"::text AS "questionVersionId",
              version."questionText",
              version."level",
              version."subject",
              note."wrongCount",
              note."status",
              note."lastWrongAt"
            FROM "WrongNote" AS note
            JOIN "QuestionVersion" AS version
              ON version."questionId" = note."questionId"
              AND version."id" = note."lastWrongQuestionVersionId"
            WHERE note."userId" = ${input.userId}::uuid
              ${noteLevel}
              ${NOTE_SUBJECT}
            ORDER BY
              note."wrongCount" DESC,
              note."lastWrongAt" DESC,
              note."id" ASC
            LIMIT 5`)
          const repeatedFurigana = await findQuestionTextFurigana(
            transaction,
            repeatedRows.flatMap(({ questionVersionId }) =>
              questionVersionId ? [questionVersionId] : []
            )
          )
          const repeatedWrongQuestions = repeatedRows.map((row) => {
            const questionTextFurigana = row.questionVersionId
              ? repeatedFurigana.get(row.questionVersionId)
              : undefined
            return questionTextFurigana ? { ...row, questionTextFurigana } : row
          })

          return {
            subjectStats,
            recentSessions,
            dailyCounts,
            noteCounts,
            repeatedWrongQuestions
          }
        },
        { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead }
      )
    )
})
