import { createHash, randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { getDailyQuestionResponseSchema } from '@nihongo/contracts/question/get-daily-question'
import { questionSubjectsResponseSchema } from '@nihongo/contracts/question/question-subjects'
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  buildAllQuestionSeeds,
  seedQuestionCatalog,
  verifyExistingQuestionSeed
} from '../../prisma/seedQuestionCatalog.js'
import { createApiApp } from '../app/createApp.js'
import { parseApiEnvironment } from '../config/env.js'
import { createDatabaseRuntime } from '../db/database.js'
import { assertSafeTestDatabase } from '../db/databaseTargetGuard.js'
import { Prisma } from '../generated/prisma/client.js'
import { createApplicationRateLimiter } from '../middleware/applicationRateLimiter.js'
import { createJsonLogger } from '../observability/logger.js'
import {
  DAILY_SHEET_MAX_CHARACTERS,
  createDailyQuestionService,
  createPrismaDailyQuestionRepository,
  dailySheetLength,
  dailySheetLengthSql,
  toDayNumber
} from './dailyQuestion.js'
import {
  createPrismaQuestionSubjectsRepository,
  createQuestionSubjectsService
} from './questionSubjects.js'
import {
  RUSH_WORD_ROWS_SQL,
  applyRushWordLoad,
  parseRushWordList,
  planRushWordLoad,
  type RushWordRow
} from '../content/rushWordList.js'
import {
  FURIGANA_TEXT_ROWS_SQL,
  listeningScriptTextSql
} from '../content/furiganaTextLoad.js'
import { listeningScriptText } from '../content/furiganaTextList.js'
import {
  FURIGANA_PASSAGE_ROWS_SQL,
  applyFuriganaLoad,
  planFuriganaLoad,
  type FuriganaPassageRow
} from '../content/furiganaLoad.js'
import { md5 } from '../content/furiganaPassageList.js'
import { toPassageFurigana } from './passageFurigana.js'
import { createPrismaQuestionRepository } from './questionRepository.js'
import { resolveReadingPassageId } from './readingPassageWrite.js'
import {
  createPrismaRushKanjiPairsRepository,
  createRushKanjiPairsReader
} from './rushKanjiPairs.js'

const environment = parseApiEnvironment(process.env)
assertSafeTestDatabase({
  nodeEnvironment: environment.NODE_ENV,
  databaseUrl: environment.DATABASE_URL,
  productionDatabaseUrl: process.env.PRODUCTION_DATABASE_URL
})

const isCurrentSourceIntegration =
  process.env.API_INTEGRATION_CURRENT_SOURCE === '1'
const fixtureDatabaseUrl = process.env.API_INTEGRATION_FIXTURE_DATABASE_URL
if (isCurrentSourceIntegration && !fixtureDatabaseUrl) {
  throw new Error('Question catalog requires a fixture database.')
}
if (fixtureDatabaseUrl) {
  assertSafeTestDatabase({
    nodeEnvironment: environment.NODE_ENV,
    databaseUrl: fixtureDatabaseUrl,
    productionDatabaseUrl: process.env.PRODUCTION_DATABASE_URL
  })
}

const database = createDatabaseRuntime(
  environment.DATABASE_URL,
  isCurrentSourceIntegration
    ? { migrationProfile: 'current', startupRole: 'nihongo_app' }
    : {}
)
const fixtureDatabase = fixtureDatabaseUrl
  ? createDatabaseRuntime(fixtureDatabaseUrl)
  : database
const questionRepository = createPrismaQuestionRepository(database.client)
const rushWordListFile = fileURLToPath(
  new URL('../../../../content/rush/kanji-words.v1.json', import.meta.url)
)
const applicationRateLimiter = createApplicationRateLimiter({
  client: database.client,
  keySecret: environment.GUEST_COOKIE_SECRET
})
const dailyQuestionRepository = createPrismaDailyQuestionRepository(
  database.client
)
const app = createApiApp({
  checkReadiness: database.checkReadiness,
  logger: createJsonLogger('silent'),
  dailyQuestionReader: createDailyQuestionService(dailyQuestionRepository),
  questionReadSecurity: {
    environment,
    rateLimiter: applicationRateLimiter
  }
})

const questionSubjectsRepository = createPrismaQuestionSubjectsRepository(
  database.client
)

const DAILY_QUESTION_RATE_LIMIT_PREFIX = 'application:daily-question-read:'

const resetQuestionRateLimits = async (): Promise<void> => {
  await database.client.rateLimit.deleteMany({
    where: {
      key: { startsWith: DAILY_QUESTION_RATE_LIMIT_PREFIX }
    }
  })
}

interface RawDatabaseErrorIdentity {
  readonly message: string
  readonly sqlState: string
}

const isUnknownRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null

const readRawDatabaseErrorIdentity = (
  error: unknown
): RawDatabaseErrorIdentity | undefined => {
  if (
    !(error instanceof Prisma.PrismaClientKnownRequestError) ||
    error.code !== 'P2010' ||
    !isUnknownRecord(error.meta)
  ) {
    return undefined
  }
  const identities: RawDatabaseErrorIdentity[] = []
  if (
    typeof error.meta.code === 'string' &&
    typeof error.meta.message === 'string'
  ) {
    identities.push({ message: error.meta.message, sqlState: error.meta.code })
  }
  const driverAdapterError = error.meta.driverAdapterError
  if (isUnknownRecord(driverAdapterError)) {
    const cause = driverAdapterError.cause
    if (
      isUnknownRecord(cause) &&
      typeof cause.originalCode === 'string' &&
      typeof cause.originalMessage === 'string'
    ) {
      identities.push({
        message: cause.originalMessage,
        sqlState: cause.originalCode
      })
    }
  }
  const [identity, ...rest] = identities
  if (
    !identity ||
    rest.some(
      (candidate) =>
        candidate.sqlState !== identity.sqlState ||
        candidate.message !== identity.message
    )
  ) {
    return undefined
  }
  return {
    message:
      identity.message
        .split('\n', 1)[0]
        ?.replace(/^ERROR:\s*/u, '')
        .trim() ?? '',
    sqlState: identity.sqlState
  }
}

const expectRawDatabaseError = async ({
  expectedMessage,
  operation,
  sqlState
}: {
  readonly expectedMessage: string
  readonly operation: () => Promise<unknown>
  readonly sqlState: string
}): Promise<void> => {
  let caughtError: unknown
  try {
    await operation()
  } catch (error: unknown) {
    caughtError = error
  }
  expect(caughtError).toMatchObject({ code: 'P2010' })
  expect(readRawDatabaseErrorIdentity(caughtError)).toEqual({
    message: expectedMessage,
    sqlState
  })
}

beforeEach(resetQuestionRateLimits)
afterEach(resetQuestionRateLimits)

afterAll(async () => {
  await resetQuestionRateLimits()
  if (fixtureDatabase !== database) {
    await fixtureDatabase.disconnect()
  }
  await database.disconnect()
})

describe('question catalog PostgreSQL integration', () => {
  it('65개 자체 제작 seed를 재실행해도 published data를 변경하지 않는다', async () => {
    await expect(seedQuestionCatalog(database.client)).resolves.toEqual({
      insertedCount: 0,
      verifiedCount: 65
    })

    const [questionCount, versions, optionCount, versionTagCount] =
      await Promise.all([
        database.client.question.count(),
        database.client.questionVersion.findMany({
          where: { status: 'PUBLISHED', versionNumber: 1 },
          select: {
            _count: { select: { options: true, tags: true } }
          }
        }),
        database.client.questionOption.count(),
        database.client.questionVersionTag.count()
      ])

    expect({
      questionCount,
      versionCount: versions.length,
      optionCount,
      versionTagCount
    }).toEqual({
      questionCount: 65,
      versionCount: 65,
      optionCount: 260,
      versionTagCount: 130
    })
    expect(
      versions.every(({ _count }) => _count.options === 4 && _count.tags >= 1)
    ).toBe(true)
  })

  it('오늘의 한 문제는 날짜마다 md5 순서로 돌고 독해·다른 급수·원고지를 넘는 문제는 고르지 않는다 (JLP-815, #1087)', async () => {
    const levelQuestions = buildAllQuestionSeeds().filter(
      ({ level, subject }) => level === 'N5' && subject !== 'READING'
    )
    const candidates = levelQuestions
      .filter(
        ({ questionText }) =>
          dailySheetLength(questionText) <= DAILY_SHEET_MAX_CHARACTERS
      )
      .map(({ questionId }) => questionId)
      .toSorted((left, right) => {
        const leftHash = createHash('md5').update(left).digest('hex')
        const rightHash = createHash('md5').update(right).digest('hex')
        return leftHash === rightHash
          ? left.localeCompare(right)
          : leftHash.localeCompare(rightHash)
      })
    expect(candidates.length).toBeGreaterThan(1)
    // The seed has N5 questions longer than the sheet; they never come up.
    expect(candidates.length).toBeLessThan(levelQuestions.length)

    const day = toDayNumber('2026-11-10')
    const picked: string[] = []
    for (let offset = 0; offset < candidates.length; offset += 1) {
      const record = await dailyQuestionRepository.findDaily('N5', day + offset)
      expect(record?.level).toBe('N5')
      expect(record?.subject).not.toBe('READING')
      picked.push(record!.id)
    }
    expect(picked).toEqual(
      candidates.map(
        (_, offset) => candidates[(day + offset) % candidates.length]
      )
    )
    // One full turn shows every candidate once.
    expect(new Set(picked).size).toBe(candidates.length)
    await expect(
      dailyQuestionRepository.findDaily('N5', day)
    ).resolves.toMatchObject({ id: picked[0] })

    const response = await app.request('/api/v1/daily-question?level=N5')
    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toMatch(
      /^public, max-age=\d+$/
    )
    const body = getDailyQuestionResponseSchema.parse(await response.json())
    expect(candidates).toContain(body.question.id)
    expect(body.question.options.map(({ id }) => id)).toContain(
      body.question.correctOptionId
    )
  })

  it('과목 목록은 학습자가 볼 수 있는 문제가 있는 과목만, 청해는 음성이 있는 환경에서만 준다 (JLP-1001)', async () => {
    const visible = await database.client.question.findMany({
      where: {
        lifecycleStatus: 'ACTIVE',
        currentPublishedVersion: { is: { status: 'PUBLISHED' } }
      },
      select: { currentPublishedVersion: { select: { subject: true } } }
    })
    const expected = [
      ...new Set(visible.map((row) => row.currentPublishedVersion!.subject))
    ].toSorted()
    expect(expected.length).toBeGreaterThan(0)
    expect(
      [...(await questionSubjectsRepository.findPublishedSubjects())].toSorted()
    ).toEqual(expected)

    for (const listeningAvailable of [false, true]) {
      const subjectsApp = createApiApp({
        checkReadiness: database.checkReadiness,
        logger: createJsonLogger('silent'),
        questionSubjectsReader: createQuestionSubjectsService(
          questionSubjectsRepository,
          { listeningAvailable }
        )
      })
      const response = await subjectsApp.request('/api/v1/question-subjects')
      expect(response.status).toBe(200)
      expect(response.headers.get('cache-control')).toBe('public, max-age=300')
      const body = questionSubjectsResponseSchema.parse(await response.json())
      expect([...body.subjects].toSorted()).toEqual(
        expected.filter(
          (subject) => listeningAvailable || subject !== 'LISTENING'
        )
      )
    }
  })

  it('러시 한자 쌍은 운영자가 넣은 RushKanjiWord로 만들고 앱은 읽기만 한다 (#1043)', async () => {
    const levels = ['N5', 'N4', 'N3', 'N2', 'N1'] as const
    // Migrations create the table empty; only the operator load fills it.
    expect(
      await createPrismaRushKanjiPairsRepository(database.client).listPairs(
        levels
      )
    ).toEqual([])
    if (isCurrentSourceIntegration) {
      await expect(
        database.client.$executeRaw`
          INSERT INTO "RushKanjiWord" ("sourceKey", "level", "word",
            "reading", "wrong")
          VALUES ('app-write', 'N5', '駅', 'えき',
            ARRAY['いき', 'えぎ', 'えく'])
        `
      ).rejects.toThrow(/permission denied/u)
    }

    // The repository file, loaded the way the operator command loads it, in
    // a transaction that rolls back.
    const list = parseRushWordList(await readFile(rushWordListFile))
    const rollback = new Error('rush word load rolled back')
    await expect(
      fixtureDatabase.client.$transaction(
        async (transaction) => {
          const rows = () =>
            transaction.$queryRawUnsafe<RushWordRow[]>(RUSH_WORD_ROWS_SQL)
          const plan = planRushWordLoad(list, await rows())
          expect(plan.steps).toHaveLength(list.words.length)
          await applyRushWordLoad(
            async (sql, values) =>
              await transaction.$executeRawUnsafe(sql, ...values),
            plan
          )
          expect(planRushWordLoad(list, await rows())).toEqual({
            steps: [],
            unchanged: list.words.length
          })

          const repository = createPrismaRushKanjiPairsRepository(transaction)
          const byWord = new Map(
            list.words.map((word) => [`${word.level}:${word.word}`, word])
          )
          const records = await repository.listPairs(levels)
          expect(records).toHaveLength(list.words.length)
          for (const record of records) {
            const word = byWord.get(`${record.level}:${record.word}`)
            expect(record).toEqual({
              id: expect.stringMatching(/^[0-9a-f-]{36}$/u),
              level: word?.level,
              word: word?.word,
              answer: word?.reading,
              wrong: word?.wrong
            })
          }
          // Each level has its own words; none is filled from another level.
          const reader = createRushKanjiPairsReader(repository)
          for (const level of levels) {
            const response = await reader.read(level)
            expect(response.pairs.length).toBe(
              list.words.filter((word) => word.level === level).length
            )
            for (const pair of response.pairs) {
              expect(byWord.get(`${level}:${pair.word}`)?.reading).toBe(
                pair.answer
              )
            }
          }
          throw rollback
        },
        { timeout: 60_000 }
      )
    ).rejects.toBe(rollback)

    // The table refuses a conjugated word and a repeated wrong reading.
    for (const [word, wrong, constraint] of [
      ['聞きました', ['きく', 'ぎく', 'きぐ'], 'RushKanjiWord_word_check'],
      ['聞く', ['ぎく', 'ぎく', 'きぐ'], 'RushKanjiWord_wrong_check']
    ] as const) {
      await expect(
        fixtureDatabase.client.$executeRaw`
          INSERT INTO "RushKanjiWord" ("sourceKey", "level", "word",
            "reading", "wrong")
          VALUES ('check-probe', 'N5', ${word}, 'きく', ${[...wrong]}::text[])
        `
      ).rejects.toThrow(constraint)
    }
    expect(
      await createPrismaRushKanjiPairsRepository(database.client).listPairs(
        levels
      )
    ).toEqual([])
  })

  it('독해 지문은 지문 표에 한 번만 두고, migration 옮기기 앞뒤 수가 같다 (#986)', async () => {
    // The probe changes the table as the fixture owner, in a rolled-back
    // transaction; only the current-source run has that connection.
    if (!isCurrentSourceIntegration) return
    await expect(
      database.client.$executeRaw`
        INSERT INTO "ReadingPassage" ("level", "subject", "text", "textMd5")
        VALUES ('N5', 'READING', 'app-write', md5('app-write'))
      `
    ).rejects.toThrow(/permission denied/u)
    type Counts = { linked: number; passages: number; broken: number }
    const counts = async (
      transaction: Prisma.TransactionClient
    ): Promise<Counts> => {
      const [row] = await transaction.$queryRaw<Counts[]>`
        SELECT
          count(*) FILTER (WHERE "passageId" IS NOT NULL)::integer AS "linked",
          (SELECT count(*)::integer FROM "ReadingPassage") AS "passages",
          count(*) FILTER (
            WHERE ("passageId" IS NULL) <> ("passageOrder" IS NULL)
          )::integer AS "broken"
        FROM "QuestionVersion"
      `
      return row!
    }

    const createProbe = async (transaction: Prisma.TransactionClient) => {
      // Two imported questions on one passage; the import lists the larger
      // id first, so the place follows the import, not the id.
      const [first, second] = [randomUUID(), randomUUID()].sort().reverse() as [
        string,
        string
      ]
      const text = `#986 지문 ${randomUUID()}`
      for (const id of [first, second]) {
        await transaction.question.create({
          data: { id, createdByLabelSnapshot: 'SYSTEM_SEED' }
        })
      }
      await transaction.$executeRaw`
        INSERT INTO "QuestionImportResult" (
          "importId", "actorUserId", "requestDigest", "response"
        ) VALUES (
          ${randomUUID()}::uuid, ${randomUUID()}::uuid, ${'0'.repeat(64)},
          ${JSON.stringify({
            response: { items: [{ questionId: first }, { questionId: second }] }
          })}::jsonb
        )
      `
      const createVersion = async (
        questionId: string,
        versionNumber: number,
        passage: string
      ) =>
        transaction.questionVersion.create({
          data: {
            id: randomUUID(),
            questionId,
            versionNumber,
            createdByLabelSnapshot: 'SYSTEM_SEED',
            level: 'N3',
            subject: 'READING',
            questionType: 'SHORT_READING',
            passageId: await resolveReadingPassageId(transaction, {
              questionId,
              level: 'N3',
              subject: 'READING',
              passage
            }),
            questionText: `#986 ${questionId} ${versionNumber}`,
            explanationKo: '같은 지문 묶음',
            difficulty: 'EASY'
          },
          select: { id: true, passageId: true, passageOrder: true }
        })
      return { first, second, text, createVersion }
    }
    const rollback = new Error('reading passage probe rolled back')

    // #1220: writers name the passage row (resolve_reading_passage); the
    // trigger keeps the place: a question new to a passage takes the next
    // place, a new version keeps its question's place, a caller cannot set
    // the place, and a changed text gets its own row while the old row keeps
    // its text.
    await expect(
      fixtureDatabase.client.$transaction(
        async (transaction) => {
          const { first, second, text, createVersion } =
            await createProbe(transaction)
          const secondV1 = await createVersion(second, 1, text)
          const firstV1 = await createVersion(first, 1, text)
          expect(secondV1.passageOrder).toBe(1)
          expect(firstV1).toMatchObject({
            passageId: secondV1.passageId,
            passageOrder: 2
          })
          // A new draft of a published question keeps that question's
          // place under its passage.
          const [published] = await transaction.$queryRaw<
            Array<{
              questionId: string
              versionNumber: number
              level: 'N5' | 'N4' | 'N3' | 'N2' | 'N1'
              subject: 'READING' | 'GRAMMAR'
              questionType: 'SHORT_READING'
              passage: string
              passageId: string
              passageOrder: number
            }>
          >`
            SELECT version."questionId", version."versionNumber",
              version."level", version."subject", version."questionType",
              passage."text" AS "passage", version."passageId",
              version."passageOrder"::integer AS "passageOrder"
            FROM "QuestionVersion" AS version
            JOIN "ReadingPassage" AS passage
              ON passage."id" = version."passageId"
            JOIN "Question" AS question
              ON question."currentPublishedVersionId" = version."id"
            ORDER BY version."id"
            LIMIT 1
          `
          const draft = await transaction.questionVersion.create({
            data: {
              id: randomUUID(),
              questionId: published!.questionId,
              versionNumber: published!.versionNumber + 1,
              createdByLabelSnapshot: 'SYSTEM_SEED',
              level: published!.level,
              subject: published!.subject,
              questionType: published!.questionType,
              passageId: await resolveReadingPassageId(transaction, {
                questionId: published!.questionId,
                level: published!.level,
                subject: published!.subject,
                passage: published!.passage
              }),
              questionText: '#986 새 버전',
              explanationKo: '같은 자리',
              difficulty: 'EASY'
            },
            select: { id: true, passageId: true, passageOrder: true }
          })
          expect(draft).toMatchObject({
            passageId: published!.passageId,
            passageOrder: published!.passageOrder
          })
          expect(
            await transaction.questionVersion.update({
              where: { id: draft.id },
              data: { passageOrder: 9 },
              select: { passageId: true, passageOrder: true }
            })
          ).toEqual({
            passageId: published!.passageId,
            passageOrder: published!.passageOrder
          })
          const edited = await transaction.questionVersion.update({
            where: { id: draft.id },
            data: {
              passageId: await resolveReadingPassageId(transaction, {
                questionId: published!.questionId,
                level: published!.level,
                subject: published!.subject,
                passage: `${published!.passage} 고침`,
                editedVersionId: draft.id
              })
            },
            select: { passageId: true, passageOrder: true }
          })
          expect(edited.passageId).not.toBe(published!.passageId)
          expect(edited.passageOrder).toBe(1)
          expect(
            await transaction.readingPassage.findUniqueOrThrow({
              where: { id: published!.passageId },
              select: { text: true }
            })
          ).toEqual({ text: published!.passage })
          expect((await counts(transaction)).broken).toBe(0)
          throw rollback
        },
        { timeout: 60_000 }
      )
    ).rejects.toBe(rollback)
  })

  it('공유 지문을 고치면 새 지문이 옛 지문을 대신하고 순서를 잇고, 묶음은 함께만 공개된다 (#1196)', async () => {
    // Probe rows are written as the fixture owner in rolled-back
    // transactions; only the current-source run has that connection.
    if (!isCurrentSourceIntegration) return
    const rollback = new Error('shared passage probe rolled back')
    const probe = async (transaction: Prisma.TransactionClient) => {
      const [first, second] = [randomUUID(), randomUUID()]
      for (const id of [first, second]) {
        await transaction.question.create({
          data: { id, createdByLabelSnapshot: 'SYSTEM_SEED' }
        })
      }
      const version = async (
        questionId: string,
        versionNumber: number,
        passage: string
      ) =>
        transaction.questionVersion.create({
          data: {
            id: randomUUID(),
            questionId,
            versionNumber,
            createdByLabelSnapshot: 'SYSTEM_SEED',
            level: 'N3',
            subject: 'READING',
            questionType: 'SHORT_READING',
            passageId: await resolveReadingPassageId(transaction, {
              questionId,
              level: 'N3',
              subject: 'READING',
              passage
            }),
            questionText: `#1196 ${questionId} ${versionNumber}`,
            explanationKo: '공유 지문 묶음',
            difficulty: 'EASY'
          },
          select: { id: true, passageId: true, passageOrder: true }
        })
      const publish = async (questionId: string, versionId: string) => {
        await transaction.$executeRaw`
          UPDATE "QuestionVersion" SET "status" = 'RETIRED',
            "retirementKind" = 'PUBLISHED_RETIREMENT',
            "retiredAt" = clock_timestamp()
          WHERE "questionId" = ${questionId}::uuid AND "status" = 'PUBLISHED'
        `
        await transaction.$executeRaw`
          UPDATE "QuestionVersion" SET "status" = 'PUBLISHED',
            "publishedAt" = clock_timestamp()
          WHERE "id" = ${versionId}::uuid
        `
        await transaction.$executeRaw`
          UPDATE "Question" SET "currentPublishedVersionId" = ${versionId}::uuid
          WHERE "id" = ${questionId}::uuid
        `
      }
      // Runs the commit check now, then defers it again so the rest of the
      // probe is checked only at the next check.
      const check = async () => {
        await transaction.$executeRawUnsafe(
          'SET CONSTRAINTS "QuestionVersion_passage_group_publication" IMMEDIATE'
        )
        await transaction.$executeRawUnsafe(
          'SET CONSTRAINTS "QuestionVersion_passage_group_publication" DEFERRED'
        )
      }
      const oldText = `#1196 지문 ${randomUUID()}`
      const firstV1 = await version(first, 1, oldText)
      const secondV1 = await version(second, 1, oldText)
      await publish(first, firstV1.id)
      await publish(second, secondV1.id)
      await check()
      // The second question is edited first and still keeps place 2.
      const newText = `${oldText} 고침`
      const secondV2 = await version(second, 2, newText)
      const firstV2 = await version(first, 2, newText)
      return {
        first,
        second,
        firstV1,
        secondV1,
        firstV2,
        secondV2,
        publish,
        check
      }
    }

    await expect(
      fixtureDatabase.client.$transaction(async (transaction) => {
        const { firstV1, firstV2, secondV2 } = await probe(transaction)
        expect(firstV1.passageOrder).toBe(1)
        expect(secondV2.passageId).not.toBe(firstV1.passageId)
        expect(secondV2.passageId).toBe(firstV2.passageId)
        expect([firstV2.passageOrder, secondV2.passageOrder]).toEqual([1, 2])
        const [replaced] = await transaction.$queryRaw<
          { replacesPassageId: string | null }[]
        >`
          SELECT "replacesPassageId"::text AS "replacesPassageId"
          FROM "ReadingPassage" WHERE "id" = ${secondV2.passageId}::uuid
        `
        expect(replaced?.replacesPassageId).toBe(firstV1.passageId)
        throw rollback
      })
    ).rejects.toBe(rollback)

    // Publishing one question of the group alone splits it: refused.
    await expect(
      fixtureDatabase.client.$transaction(async (transaction) => {
        const { second, secondV2, publish, check } = await probe(transaction)
        await publish(second, secondV2.id)
        await check()
      })
    ).rejects.toThrow('A shared reading passage group must publish together.')

    // Publishing the whole group together passes.
    await expect(
      fixtureDatabase.client.$transaction(async (transaction) => {
        const { first, second, firstV2, secondV2, publish, check } =
          await probe(transaction)
        await publish(second, secondV2.id)
        await publish(first, firstV2.id)
        await check()
        throw rollback
      })
    ).rejects.toBe(rollback)
  })

  it('후리가나 표는 대상 하나에 한 줄, 검수 표시는 함께, 앱은 읽기만 한다 (#1182, #1413)', async () => {
    // The probe writes as the fixture owner in a rolled-back transaction;
    // only the current-source run has that connection.
    if (!isCurrentSourceIntegration) return
    const text = '駅の前に図書館があります。（#1182 probe）'
    await expect(
      database.client.$executeRaw`
        INSERT INTO "Furigana" ("target", "passageId", "textMd5", "segments",
          "origin")
        VALUES ('PASSAGE', gen_random_uuid(), md5(${text}), '[]', 'AUTO')
      `
    ).rejects.toThrow(/permission denied/u)

    const rollback = new Error('furigana probe rolled back')
    await expect(
      fixtureDatabase.client.$transaction(async (transaction) => {
        const [passage] = await transaction.$queryRaw<{ id: string }[]>`
          INSERT INTO "ReadingPassage" ("level", "subject", "text", "textMd5")
          VALUES ('N5', 'READING', ${text}, md5(${text}))
          RETURNING "id"
        `
        const insert = (
          target: string,
          origin: string,
          reviewedBy: string | null
        ) => transaction.$executeRaw`
          INSERT INTO "Furigana" ("target", "passageId", "textMd5",
            "segments", "origin", "reviewedAt", "reviewedBy")
          VALUES (${target}::"FuriganaTarget", ${passage?.id}::uuid,
            md5(${text}), '[{"start":0,"length":1,"reading":"えき"}]',
            ${origin}::"FuriganaOrigin",
            CASE WHEN ${origin}::text = 'REVIEWED' THEN clock_timestamp() END,
            ${reviewedBy}::text)
        `
        // Each refused write rolls back to a savepoint so the probe goes on.
        const refuses = async (
          write: () => Promise<unknown>,
          constraint: string
        ) => {
          await transaction.$executeRawUnsafe('SAVEPOINT furigana_probe')
          await expect(write()).rejects.toThrow(constraint)
          await transaction.$executeRawUnsafe(
            'ROLLBACK TO SAVEPOINT furigana_probe'
          )
        }
        // Only the key that matches the target; a review says when and who.
        await refuses(
          () => insert('QUESTION_TEXT', 'AUTO', null),
          'Furigana_target_check'
        )
        await refuses(
          () => insert('PASSAGE', 'REVIEWED', null),
          'Furigana_review_check'
        )
        await refuses(
          () => insert('PASSAGE', 'AUTO', 'content'),
          'Furigana_review_check'
        )
        expect(await insert('PASSAGE', 'REVIEWED', 'content')).toBe(1)
        // One row per passage, and the passage cannot go while it has one.
        await refuses(
          () => insert('PASSAGE', 'AUTO', null),
          'Furigana_passageId_key'
        )
        await refuses(
          () => transaction.$executeRaw`
            DELETE FROM "ReadingPassage" WHERE "id" = ${passage?.id}::uuid
          `,
          'Furigana_passageId_fkey'
        )
        // #1413: a version has one row per target (question text and the two
        // explanations), and those targets take the version key only.
        const [version] = await transaction.$queryRaw<{ id: string }[]>`
          SELECT "id"::text AS "id" FROM "QuestionVersion"
          ORDER BY "id" LIMIT 1
        `
        const insertVersion = (target: string) => transaction.$executeRaw`
          INSERT INTO "Furigana" ("target", "questionVersionId", "textMd5",
            "segments", "origin")
          VALUES (${target}::"FuriganaTarget", ${version?.id}::uuid,
            md5(${text}), '[]', 'AUTO')
        `
        // JLP-1019: a listening dialogue's readings take the version key too.
        for (const target of [
          'QUESTION_TEXT',
          'EXPLANATION_JA',
          'EXPLANATION_KO',
          'LISTENING_SCRIPT'
        ]) {
          expect(await insertVersion(target)).toBe(1)
        }
        await refuses(
          () => insertVersion('EXPLANATION_JA'),
          'Furigana_questionVersionId_target_key'
        )
        await refuses(() => insertVersion('OPTION'), 'Furigana_target_check')
        await refuses(
          () => insert('EXPLANATION_KO', 'AUTO', null),
          'Furigana_target_check'
        )
        await refuses(
          () => insert('LISTENING_SCRIPT', 'AUTO', null),
          'Furigana_target_check'
        )
        throw rollback
      })
    ).rejects.toBe(rollback)
    // Migrations create the table empty; only the operator load fills it.
    expect(
      await database.client.$queryRaw<{ count: bigint }[]>`
        SELECT count(*) FROM "Furigana"
      `
    ).toEqual([{ count: 0n }])
  })

  it('JLP-1019 the load reads a listening dialogue as the same text the list keys', async () => {
    if (!isCurrentSourceIntegration) return
    const script = [
      { speaker: 'F', text: '駅はどこですか。' },
      { speaker: 'M', text: 'あの　角を　右です。' },
      { speaker: 'N', text: '女の人は　どこへ　行きますか。' }
    ]
    const [row] = await fixtureDatabase.client.$queryRawUnsafe<
      { text: string; textMd5: string }[]
    >(
      `SELECT ${listeningScriptTextSql('$1::jsonb')} AS "text",
        md5(${listeningScriptTextSql('$1::jsonb')}) AS "textMd5"`,
      JSON.stringify(script)
    )
    expect(row).toEqual({
      text: listeningScriptText(script),
      textMd5: md5(listeningScriptText(script))
    })
    // The whole row query runs; every dialogue row is keyed by its version.
    for (const level of ['N5', 'N1']) {
      const rows = await fixtureDatabase.client.$queryRawUnsafe<
        { target: string; keyId: string; textMd5: string }[]
      >(FURIGANA_TEXT_ROWS_SQL, level)
      for (const scriptRow of rows.filter(
        ({ target }) => target === 'LISTENING_SCRIPT'
      )) {
        const version =
          await fixtureDatabase.client.questionVersion.findUniqueOrThrow({
            where: { id: scriptRow.keyId },
            select: { listeningScript: true }
          })
        expect(scriptRow.textMd5).toBe(
          md5(
            listeningScriptText(
              version.listeningScript as Array<{ text: string }>
            )
          )
        )
      }
    }
  })

  it('검수된 지문 후리가나만 넣고, 학습 문제 읽기는 그 글자에 맞는 검수본만 돌려준다 (#1182)', async () => {
    // The load writes as the fixture owner in a rolled-back transaction;
    // only the current-source run has that connection.
    if (!isCurrentSourceIntegration) return
    const rollback = new Error('furigana load rolled back')
    await expect(
      fixtureDatabase.client.$transaction(
        async (transaction) => {
          const rows = () =>
            transaction.$queryRawUnsafe<FuriganaPassageRow[]>(
              FURIGANA_PASSAGE_ROWS_SQL
            )
          const passages = await transaction.$queryRaw<
            { id: string; level: string; subject: string; text: string }[]
          >`
            SELECT "id"::text AS "id", "level"::text AS "level",
              "subject"::text AS "subject", "text"
            FROM "ReadingPassage" WHERE "text" ~ '[一-龯]'
            ORDER BY "id" LIMIT 2
          `
          const [reviewed, draft] = passages
          if (!reviewed || !draft) {
            throw new Error('The seed holds too few reading passages.')
          }
          // One reading on the first kanji of the passage.
          const ruby = (text: string) => {
            const characters = Array.from(text)
            const index = characters.findIndex((char) => /[一-龯]/u.test(char))
            characters[index] = `{${characters[index]}|か}`
            return characters.join('')
          }
          const entry = (
            passage: typeof reviewed,
            reviewedBy: string | null
          ) => ({
            level: passage.level as 'N5',
            subject: passage.subject as 'READING',
            textMd5: md5(passage.text),
            ruby: ruby(passage.text),
            reviewedBy,
            reviewedAt: reviewedBy === null ? null : '2026-11-21'
          })
          const list = {
            schemaVersion: 1 as const,
            generator: 'integration',
            passages: [entry(reviewed, 'content'), entry(draft, null)]
          }
          const plan = planFuriganaLoad(list, await rows())
          expect(plan).toMatchObject({
            reviewed: 1,
            missingPassage: 0,
            unchanged: 0
          })
          await applyFuriganaLoad(
            async (sql, values) =>
              await transaction.$executeRawUnsafe(sql, ...values),
            plan
          )
          // A second load of the same file changes nothing.
          expect(planFuriganaLoad(list, await rows())).toEqual({
            steps: [],
            unchanged: 1,
            reviewed: 1,
            missingPassage: 0
          })

          // The study session read: reviewed passage only, for its own text.
          const read = async (passageId: string) => {
            const version = await transaction.questionVersion.findFirstOrThrow({
              where: { passageId },
              select: {
                readingPassage: {
                  select: {
                    text: true,
                    furigana: {
                      select: { origin: true, textMd5: true, segments: true }
                    }
                  }
                }
              }
            })
            return toPassageFurigana(
              version.readingPassage?.text ?? null,
              version.readingPassage?.furigana
            )
          }
          const segments = await read(reviewed.id)
          expect(segments).toHaveLength(1)
          expect(
            Array.from(reviewed.text)
              .slice(segments?.[0]?.start, (segments?.[0]?.start ?? 0) + 1)
              .join('')
          ).toMatch(/^[一-龯]$/u)
          expect(await read(draft.id)).toBeNull()
          throw rollback
        },
        { timeout: 60_000 }
      )
    ).rejects.toBe(rollback)
  })

  it('오늘의 한 문제 원고지 글자 수는 SQL과 웹 카드가 같게 센다 (#1087)', async () => {
    const texts = [
      'あ'.repeat(36),
      'あ'.repeat(37),
      `${'あ'.repeat(18)} ${'い'.repeat(18)}`,
      `わたし\u3000は\tがくせい\nです。\u00a0\ufeff`,
      `${'𠮷'.repeat(35)}野`,
      `${'𠮷'.repeat(37)}`
    ]
    for (const text of texts) {
      const rows = await database.client.$queryRaw<{ length: number }[]>(
        Prisma.sql`SELECT ${dailySheetLengthSql(Prisma.sql`${text}::text`)}::int AS length`
      )
      expect(rows[0]?.length, JSON.stringify(text)).toBe(dailySheetLength(text))
    }
    expect(texts.map(dailySheetLength)).toEqual([36, 37, 36, 11, 36, 37])
  })

  it(
    isCurrentSourceIntegration
      ? 'published seed version과 option/tag snapshot이 그대로 남아 있다'
      : 'published version과 option/tag snapshot 수정을 DB에서 거부한다',
    async () => {
      const seed = buildAllQuestionSeeds()[0]

      if (!seed) {
        throw new Error('Question seed fixture가 필요합니다.')
      }

      if (isCurrentSourceIntegration) {
        // Published content immutability is an admin command rule in the API
        // since #504 P4 (adminQuestionCommandRepository integration test).
        await expect(
          verifyExistingQuestionSeed(database.client, seed)
        ).resolves.toBeUndefined()
        return
      }

      await expect(
        database.client.questionVersion.update({
          where: { id: seed.versionId },
          data: { questionText: '변조된 질문' }
        })
      ).rejects.toThrow()
      await expect(
        database.client.questionOption.update({
          where: { id: seed.options[0]!.id },
          data: { text: '변조된 보기' }
        })
      ).rejects.toThrow()
      await expect(
        database.client.questionVersionTag.delete({
          where: { id: seed.tags[0]!.versionTagId }
        })
      ).rejects.toThrow()
    }
  )

  it('published option과 tag를 draft version으로 옮길 수 없다', async () => {
    const seed = buildAllQuestionSeeds()[0]
    const targetSeed = buildAllQuestionSeeds()[1]

    if (!seed || !targetSeed) {
      throw new Error('Question seed pair fixture가 필요합니다.')
    }

    const movableOption = seed.options.find(
      ({ id }) => id !== seed.correctOptionId
    )

    if (!movableOption) {
      throw new Error('정답이 아닌 option fixture가 필요합니다.')
    }

    if (isCurrentSourceIntegration) {
      // The editable-parent rule moved to the API (#504 P4); the option label
      // key still refuses this raw move. The raw tag move has no DB guard left.
      await expectRawDatabaseError({
        expectedMessage:
          'duplicate key value violates unique constraint "QuestionOption_questionVersionId_label_key"',
        operation: async () =>
          await fixtureDatabase.client.$transaction(async (transaction) => {
            await transaction.$executeRaw`
              UPDATE "QuestionOption"
              SET "questionVersionId" = ${targetSeed.versionId}::uuid
              WHERE "id" = ${movableOption.id}::uuid
            `
          }),
        sqlState: '23505'
      })
      await expect(
        Promise.all([
          verifyExistingQuestionSeed(database.client, seed),
          verifyExistingQuestionSeed(database.client, targetSeed)
        ])
      ).resolves.toEqual([undefined, undefined])
      return
    }

    await expect(
      database.client.$transaction(async (transaction) => {
        const questionId = randomUUID()
        const versionId = randomUUID()

        await transaction.question.create({
          data: { id: questionId, createdByLabelSnapshot: 'SYSTEM_SEED' }
        })
        await transaction.questionVersion.create({
          data: {
            id: versionId,
            questionId,
            versionNumber: 1,
            createdByLabelSnapshot: 'SYSTEM_SEED',
            level: 'N5',
            subject: 'VOCABULARY',
            questionType: 'KANJI_READING',
            questionText: '이동 대상 draft 문제',
            explanationKo: 'published child 이동을 차단합니다.',
            difficulty: 'EASY'
          }
        })
        await transaction.questionOption.update({
          where: { id: movableOption.id },
          data: { questionVersionId: versionId }
        })
      })
    ).rejects.toThrow()

    await expect(
      database.client.$transaction(async (transaction) => {
        const questionId = randomUUID()
        const versionId = randomUUID()

        await transaction.question.create({
          data: { id: questionId, createdByLabelSnapshot: 'SYSTEM_SEED' }
        })
        await transaction.questionVersion.create({
          data: {
            id: versionId,
            questionId,
            versionNumber: 1,
            createdByLabelSnapshot: 'SYSTEM_SEED',
            level: 'N5',
            subject: 'VOCABULARY',
            questionType: 'KANJI_READING',
            questionText: '이동 대상 draft 문제',
            explanationKo: 'published tag 이동을 차단합니다.',
            difficulty: 'EASY'
          }
        })
        await transaction.questionVersionTag.update({
          where: { id: seed.tags[0]!.versionTagId },
          data: { questionVersionId: versionId }
        })
      })
    ).rejects.toThrow()
  })

  it(
    isCurrentSourceIntegration
      ? 'Application role은 catalog aggregate를 hard delete할 수 없다'
      : '참조되지 않은 draft aggregate를 cascade 삭제할 수 있다',
    async () => {
      if (isCurrentSourceIntegration) {
        const seed = buildAllQuestionSeeds()[0]
        const tag = seed?.tags[0]
        if (!seed || !tag) {
          throw new Error('Question seed aggregate fixture가 필요합니다.')
        }
        const countsBefore = await Promise.all([
          database.client.question.count(),
          database.client.questionVersion.count(),
          database.client.tag.count()
        ])

        await expectRawDatabaseError({
          expectedMessage: 'permission denied for table Question',
          operation: async () =>
            await database.client.$executeRaw`
              DELETE FROM "Question"
              WHERE "id" = ${seed.questionId}::uuid
            `,
          sqlState: '42501'
        })
        await expectRawDatabaseError({
          expectedMessage: 'permission denied for table Tag',
          operation: async () =>
            await database.client.$executeRaw`
              DELETE FROM "Tag"
              WHERE "id" = ${tag.id}::uuid
            `,
          sqlState: '42501'
        })

        await expect(
          Promise.all([
            database.client.question.count(),
            database.client.questionVersion.count(),
            database.client.tag.count()
          ])
        ).resolves.toEqual(countsBefore)
        await expect(
          verifyExistingQuestionSeed(database.client, seed)
        ).resolves.toBeUndefined()
        return
      }

      await database.client.$transaction(async (transaction) => {
        const questionId = randomUUID()
        const versionId = randomUUID()
        const optionId = randomUUID()
        const tagId = randomUUID()

        await transaction.question.create({
          data: { id: questionId, createdByLabelSnapshot: 'SYSTEM_SEED' }
        })
        await transaction.questionVersion.create({
          data: {
            id: versionId,
            questionId,
            versionNumber: 1,
            createdByLabelSnapshot: 'SYSTEM_SEED',
            level: 'N5',
            subject: 'VOCABULARY',
            questionType: 'KANJI_READING',
            questionText: '삭제 가능한 draft 문제',
            explanationKo: '미게시 aggregate는 삭제할 수 있습니다.',
            difficulty: 'EASY'
          }
        })
        await transaction.questionOption.create({
          data: {
            id: optionId,
            questionVersionId: versionId,
            label: '1',
            ordinal: 1,
            text: '임시 보기'
          }
        })
        await transaction.questionVersion.update({
          where: { id: versionId },
          data: { correctOptionId: optionId }
        })
        await transaction.tag.create({
          data: { id: tagId, label: '임시 태그', normalizedName: tagId }
        })
        await transaction.questionVersionTag.create({
          data: {
            id: randomUUID(),
            questionVersionId: versionId,
            tagId
          }
        })

        await transaction.question.delete({ where: { id: questionId } })
        expect(
          await transaction.questionVersion.findUnique({
            where: { id: versionId }
          })
        ).toBeNull()
        await transaction.tag.delete({ where: { id: tagId } })
      })
    }
  )

  it('다른 version option을 correctOptionId로 연결하지 못한다', async () => {
    if (isCurrentSourceIntegration) {
      const [firstSeed, secondSeed] = buildAllQuestionSeeds()
      const foreignOption = secondSeed?.options[0]
      if (!firstSeed || !secondSeed || !foreignOption) {
        throw new Error('Question seed pair option fixture가 필요합니다.')
      }
      await expectRawDatabaseError({
        expectedMessage:
          'insert or update on table "QuestionVersion" violates foreign key constraint "QuestionVersion_id_correctOptionId_fkey"',
        operation: async () =>
          await fixtureDatabase.client.$transaction(async (transaction) => {
            await transaction.$executeRaw`
              UPDATE "QuestionVersion"
              SET "correctOptionId" = ${foreignOption.id}::uuid
              WHERE "id" = ${firstSeed.versionId}::uuid
            `
            await transaction.$executeRawUnsafe(
              'SET CONSTRAINTS "QuestionVersion_id_correctOptionId_fkey" IMMEDIATE'
            )
          }),
        sqlState: '23503'
      })
      await expect(
        Promise.all([
          verifyExistingQuestionSeed(database.client, firstSeed),
          verifyExistingQuestionSeed(database.client, secondSeed)
        ])
      ).resolves.toEqual([undefined, undefined])
      return
    }

    await expect(
      database.client.$transaction(async (transaction) => {
        const firstQuestionId = randomUUID()
        const secondQuestionId = randomUUID()
        const firstVersionId = randomUUID()
        const secondVersionId = randomUUID()
        const foreignOptionId = randomUUID()

        await transaction.question.createMany({
          data: [
            {
              id: firstQuestionId,
              createdByLabelSnapshot: 'SYSTEM_SEED'
            },
            {
              id: secondQuestionId,
              createdByLabelSnapshot: 'SYSTEM_SEED'
            }
          ]
        })
        await transaction.questionVersion.createMany({
          data: [
            {
              id: firstVersionId,
              questionId: firstQuestionId,
              versionNumber: 1,
              createdByLabelSnapshot: 'SYSTEM_SEED',
              level: 'N5',
              subject: 'VOCABULARY',
              questionType: 'KANJI_READING',
              questionText: '첫 번째 문제',
              explanationKo: '첫 번째 해설',
              difficulty: 'EASY'
            },
            {
              id: secondVersionId,
              questionId: secondQuestionId,
              versionNumber: 1,
              createdByLabelSnapshot: 'SYSTEM_SEED',
              level: 'N5',
              subject: 'VOCABULARY',
              questionType: 'KANJI_READING',
              questionText: '두 번째 문제',
              explanationKo: '두 번째 해설',
              difficulty: 'EASY'
            }
          ]
        })
        await transaction.questionOption.create({
          data: {
            id: foreignOptionId,
            questionVersionId: secondVersionId,
            label: '1',
            ordinal: 1,
            text: '다른 버전의 보기'
          }
        })
        await transaction.questionVersion.update({
          where: { id: firstVersionId },
          data: { correctOptionId: foreignOptionId }
        })
      })
    ).rejects.toThrow()
  })

  it('보기 3개인 version은 publish할 수 없다', async () => {
    if (isCurrentSourceIntegration) {
      const seed = buildAllQuestionSeeds()[0]
      const removableOption = seed?.options.find(
        ({ id }) => id !== seed.correctOptionId
      )
      if (!seed || !removableOption) {
        throw new Error('Published question non-correct option이 필요합니다.')
      }
      await expectRawDatabaseError({
        expectedMessage:
          'QuestionVersion must commit complete canonical content.',
        operation: async () =>
          await fixtureDatabase.client.$transaction(async (transaction) => {
            await transaction.$executeRaw`
              DELETE FROM "QuestionOption"
              WHERE "id" = ${removableOption.id}::uuid
            `
            await transaction.$executeRawUnsafe(
              'SET CONSTRAINTS "QuestionOption_deferred_full_content" IMMEDIATE'
            )
          }),
        sqlState: '23514'
      })
      await expect(
        verifyExistingQuestionSeed(database.client, seed)
      ).resolves.toBeUndefined()
      return
    }

    await expect(
      database.client.$transaction(async (transaction) => {
        const questionId = randomUUID()
        const versionId = randomUUID()
        const options = [1, 2, 3].map((ordinal) => ({
          id: randomUUID(),
          questionVersionId: versionId,
          label: String(ordinal),
          ordinal,
          text: '보기 ' + String(ordinal)
        }))

        await transaction.question.create({
          data: { id: questionId, createdByLabelSnapshot: 'SYSTEM_SEED' }
        })
        await transaction.questionVersion.create({
          data: {
            id: versionId,
            questionId,
            versionNumber: 1,
            createdByLabelSnapshot: 'SYSTEM_SEED',
            level: 'N5',
            subject: 'VOCABULARY',
            questionType: 'KANJI_READING',
            questionText: '게시할 수 없는 문제',
            explanationKo: '게시할 수 없는 해설',
            difficulty: 'EASY'
          }
        })
        await transaction.questionOption.createMany({ data: options })
        await transaction.questionVersion.update({
          where: { id: versionId },
          data: {
            correctOptionId: options[0]!.id,
            status: 'PUBLISHED',
            publishedAt: new Date()
          }
        })
      })
    ).rejects.toThrow()
  })

  it('독해 passage가 없으면 DB가 거부한다', async () => {
    if (isCurrentSourceIntegration) {
      const seed = buildAllQuestionSeeds().find(
        ({ subject }) => subject === 'VOCABULARY'
      )
      if (!seed) {
        throw new Error('Vocabulary seed fixture가 필요합니다.')
      }
      await expectRawDatabaseError({
        expectedMessage:
          'new row for relation "QuestionVersion" violates check constraint "QuestionVersion_content_type_check"',
        operation: async () =>
          await fixtureDatabase.client.$transaction(async (transaction) => {
            await transaction.$executeRaw`
              UPDATE "QuestionVersion"
              SET
                "subject" = 'READING',
                "questionType" = 'SHORT_READING',
                "passageId" = NULL
              WHERE "id" = ${seed.versionId}::uuid
            `
          }),
        sqlState: '23514'
      })
      await expect(
        verifyExistingQuestionSeed(database.client, seed)
      ).resolves.toBeUndefined()
      return
    }

    await expect(
      database.client.$transaction(async (transaction) => {
        const questionId = randomUUID()

        await transaction.question.create({
          data: { id: questionId, createdByLabelSnapshot: 'SYSTEM_SEED' }
        })
        await transaction.questionVersion.create({
          data: {
            id: randomUUID(),
            questionId,
            versionNumber: 1,
            createdByLabelSnapshot: 'SYSTEM_SEED',
            level: 'N5',
            subject: 'READING',
            questionType: 'SHORT_READING',
            passageId: null,
            questionText: '지문이 없는 독해 문제',
            explanationKo: '독해 지문은 필수입니다.',
            difficulty: 'EASY'
          }
        })
      })
    ).rejects.toThrow()
  })

  it('보기 4개여도 tag가 없으면 publish할 수 없다', async () => {
    if (isCurrentSourceIntegration) {
      const seed = buildAllQuestionSeeds()[0]
      if (!seed) {
        throw new Error('Published question tag fixture가 필요합니다.')
      }
      await expectRawDatabaseError({
        expectedMessage:
          'QuestionVersion must commit complete canonical content.',
        operation: async () =>
          await fixtureDatabase.client.$transaction(async (transaction) => {
            await transaction.$executeRaw`
              DELETE FROM "QuestionVersionTag"
              WHERE "questionVersionId" = ${seed.versionId}::uuid
            `
            await transaction.$executeRawUnsafe(
              'SET CONSTRAINTS "QuestionVersionTag_deferred_full_content" IMMEDIATE'
            )
          }),
        sqlState: '23514'
      })
      await expect(
        verifyExistingQuestionSeed(database.client, seed)
      ).resolves.toBeUndefined()
      return
    }

    await expect(
      database.client.$transaction(async (transaction) => {
        const questionId = randomUUID()
        const versionId = randomUUID()
        const options = [1, 2, 3, 4].map((ordinal) => ({
          id: randomUUID(),
          questionVersionId: versionId,
          label: String(ordinal),
          ordinal,
          text: '보기 ' + String(ordinal)
        }))

        await transaction.question.create({
          data: { id: questionId, createdByLabelSnapshot: 'SYSTEM_SEED' }
        })
        await transaction.questionVersion.create({
          data: {
            id: versionId,
            questionId,
            versionNumber: 1,
            createdByLabelSnapshot: 'SYSTEM_SEED',
            level: 'N5',
            subject: 'VOCABULARY',
            questionType: 'KANJI_READING',
            questionText: '태그가 없는 문제',
            explanationKo: '태그가 없어 게시할 수 없습니다.',
            difficulty: 'EASY'
          }
        })
        await transaction.questionOption.createMany({ data: options })
        await transaction.questionVersion.update({
          where: { id: versionId },
          data: {
            correctOptionId: options[0]!.id,
            status: 'PUBLISHED',
            publishedAt: new Date()
          }
        })
      })
    ).rejects.toThrow()
  })

  it('direct lifecycle mutation은 admin command 경계를 우회하지 못한다', async () => {
    const seed = buildAllQuestionSeeds()[0]
    if (!seed) {
      throw new Error('Question seed fixture가 필요합니다.')
    }

    if (isCurrentSourceIntegration) {
      // The armed-intent trigger is gone (#504 P4); the lifecycle check and the
      // deferred aggregate invariant still refuse these raw writes.
      const versionBefore =
        await database.client.questionVersion.findUniqueOrThrow({
          where: { id: seed.versionId },
          select: {
            retiredAt: true,
            rowVersion: true,
            status: true,
            updatedAt: true
          }
        })
      const questionBefore = await database.client.question.findUniqueOrThrow({
        where: { id: seed.questionId },
        select: {
          archivedAt: true,
          currentPublishedVersionId: true,
          lifecycleStatus: true,
          rowVersion: true,
          updatedAt: true
        }
      })
      const retiredAt = new Date()
      await expectRawDatabaseError({
        expectedMessage:
          'new row for relation "QuestionVersion" violates check constraint "QuestionVersion_lifecycle_timestamp_check"',
        operation: async () =>
          await database.client.$executeRaw`
            UPDATE "QuestionVersion"
            SET
              "status" = 'RETIRED',
              "retiredAt" = ${retiredAt},
              "rowVersion" = "rowVersion" + 1,
              "updatedAt" = ${retiredAt}
            WHERE "id" = ${seed.versionId}::uuid
          `,
        sqlState: '23514'
      })
      const archivedAt = new Date(retiredAt.getTime() + 1)
      await expectRawDatabaseError({
        expectedMessage:
          'Question pointer/lifecycle aggregate invariant failed.',
        operation: async () =>
          await database.client.$executeRaw`
            UPDATE "Question"
            SET
              "lifecycleStatus" = 'ARCHIVED',
              "archivedAt" = ${archivedAt},
              "currentPublishedVersionId" = NULL,
              "rowVersion" = "rowVersion" + 1,
              "updatedAt" = ${archivedAt}
            WHERE "id" = ${seed.questionId}::uuid
          `,
        sqlState: '23514'
      })
      await expect(
        database.client.questionVersion.findUniqueOrThrow({
          where: { id: seed.versionId },
          select: {
            retiredAt: true,
            rowVersion: true,
            status: true,
            updatedAt: true
          }
        })
      ).resolves.toEqual(versionBefore)
      await expect(
        database.client.question.findUniqueOrThrow({
          where: { id: seed.questionId },
          select: {
            archivedAt: true,
            currentPublishedVersionId: true,
            lifecycleStatus: true,
            rowVersion: true,
            updatedAt: true
          }
        })
      ).resolves.toEqual(questionBefore)
    } else {
      const outcomes = await Promise.allSettled([
        database.client.questionVersion.update({
          where: { id: seed.versionId },
          data: { status: 'RETIRED', retiredAt: new Date() }
        }),
        database.client.question.update({
          where: { id: seed.questionId },
          data: { lifecycleStatus: 'ARCHIVED', archivedAt: new Date() }
        })
      ])
      expect(outcomes.every(({ status }) => status === 'rejected')).toBe(true)
    }

    await expect(
      verifyExistingQuestionSeed(database.client, seed)
    ).resolves.toBeUndefined()
    await expect(
      questionRepository.findPublishedById(seed.questionId)
    ).resolves.not.toBeNull()
  })

  it('권한 없는 v2 pointer transaction은 전부 rollback하고 v1 snapshot을 보존한다', async () => {
    const seed = buildAllQuestionSeeds()[0]

    if (!seed) {
      throw new Error('Question seed fixture가 필요합니다.')
    }

    const versionCountBefore = await database.client.questionVersion.count({
      where: { questionId: seed.questionId }
    })

    if (isCurrentSourceIntegration) {
      const [questionBefore, v1Before] = await Promise.all([
        database.client.question.findUniqueOrThrow({
          where: { id: seed.questionId }
        }),
        database.client.questionVersion.findUniqueOrThrow({
          where: { id: seed.versionId },
          include: {
            options: { orderBy: { ordinal: 'asc' } },
            tags: { orderBy: [{ tag: { label: 'asc' } }, { tagId: 'asc' }] }
          }
        })
      ])
      const v2Id = randomUUID()
      await expectRawDatabaseError({
        // The SYSTEM_SEED author rule moved to the API (#504 P4); this raw
        // insert omits updatedAt, so the NOT NULL column still refuses it.
        expectedMessage:
          'null value in column "updatedAt" of relation "QuestionVersion" violates not-null constraint',
        operation: async () =>
          await database.client.$executeRaw`
            INSERT INTO "QuestionVersion" (
              "id",
              "questionId",
              "versionNumber",
              "level",
              "subject",
              "questionType",
              "passageId",
              "questionText",
              "explanationKo",
              "explanationJa",
              "difficulty",
              "sourceType",
              "createdByLabelSnapshot"
            ) VALUES (
              ${v2Id}::uuid,
              ${seed.questionId}::uuid,
              2,
              ${v1Before.level}::"JlptLevel",
              ${v1Before.subject}::"QuestionSubject",
              ${v1Before.questionType}::"QuestionType",
              ${v1Before.passageId}::uuid,
              ${`${v1Before.questionText} (v2)`},
              ${v1Before.explanationKo},
              ${v1Before.explanationJa},
              ${v1Before.difficulty}::"QuestionDifficulty",
              ${v1Before.sourceType}::"QuestionSourceType",
              'SYSTEM_SEED'
            )
          `,
        sqlState: '23502'
      })
      await expect(
        database.client.questionVersion.count({
          where: { questionId: seed.questionId }
        })
      ).resolves.toBe(versionCountBefore)
      await expect(
        database.client.question.findUniqueOrThrow({
          where: { id: seed.questionId }
        })
      ).resolves.toEqual(questionBefore)
      await expect(
        database.client.questionVersion.findUniqueOrThrow({
          where: { id: seed.versionId },
          include: {
            options: { orderBy: { ordinal: 'asc' } },
            tags: { orderBy: [{ tag: { label: 'asc' } }, { tagId: 'asc' }] }
          }
        })
      ).resolves.toEqual(v1Before)
      await expect(
        verifyExistingQuestionSeed(database.client, seed)
      ).resolves.toBeUndefined()
      return
    }

    await expect(
      database.client.$transaction(async (transaction) => {
        const v1Before = await transaction.questionVersion.findUniqueOrThrow({
          where: { id: seed.versionId },
          include: {
            options: { orderBy: { ordinal: 'asc' } },
            tags: true
          }
        })
        const v2Id = randomUUID()
        const v2Options = v1Before.options.map((option) => ({
          id: randomUUID(),
          questionVersionId: v2Id,
          label: option.label,
          ordinal: option.ordinal,
          text: option.text
        }))

        await transaction.questionVersion.create({
          data: {
            id: v2Id,
            questionId: seed.questionId,
            versionNumber: 2,
            createdByLabelSnapshot: 'SYSTEM_SEED',
            level: v1Before.level,
            subject: v1Before.subject,
            questionType: v1Before.questionType,
            passageId: v1Before.passageId,
            questionText: v1Before.questionText + ' (v2)',
            explanationKo: v1Before.explanationKo,
            explanationJa: v1Before.explanationJa,
            difficulty: v1Before.difficulty,
            sourceType: 'ORIGINAL'
          }
        })
        await transaction.questionOption.createMany({ data: v2Options })
        await transaction.questionVersionTag.createMany({
          data: v1Before.tags.map((tag) => ({
            id: randomUUID(),
            questionVersionId: v2Id,
            tagId: tag.tagId
          }))
        })
      })
    ).rejects.toThrow()

    const restored = await database.client.question.findUniqueOrThrow({
      where: { id: seed.questionId }
    })
    expect(restored.lifecycleStatus).toBe('ACTIVE')
    expect(restored.currentPublishedVersionId).toBe(seed.versionId)
    await expect(
      database.client.questionVersion.count({
        where: { questionId: seed.questionId }
      })
    ).resolves.toBe(versionCountBefore)
    await expect(
      verifyExistingQuestionSeed(database.client, seed)
    ).resolves.toBeUndefined()
  })
})
