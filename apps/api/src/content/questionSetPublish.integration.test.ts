import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createPrismaAdminQuestionWorkflowRepository } from '../admin/adminQuestionWorkflowRepository.js'
import { createPrismaAdminQuestionCommandRepository } from '../admin/adminQuestionCommandRepository.js'
import {
  createAdminQuestionCommandService,
  createAdminQuestionPublicationCommandService,
  createAdminQuestionWorkflowCommandService
} from '../admin/adminQuestionCommandService.js'
import { createOperatorAdminAuthority } from '../admin/operatorAdminAuthority.js'
import { parseApiEnvironment } from '../config/env.js'
import { createDatabaseRuntime } from '../db/database.js'
import { assertSafeTestDatabase } from '../db/databaseTargetGuard.js'
import { eraseTestUser } from '../../test/fixtures/db/accountErasure.js'
import {
  questionImportDirectory,
  questionImportFileNames
} from '../../prisma/questionImportFiles.js'
import { contentFingerprint } from '../admin/adminQuestionWorkflowImport.js'
import { parseTagList, planTagLoad, type TagRow } from './tagList.js'
import {
  createListeningAudioLookup,
  listeningAudioKey
} from './listeningAudio.js'
import { loadListeningVersionIdsWithAudio } from '../study/listeningAudioCandidates.js'
import {
  publishExplanationJa,
  readExplanationJaFile,
  type ExplanationJaFile
} from './explanationJaPublish.js'
import {
  publishQuestionSet,
  readQuestionSet,
  type QuestionSetFile
} from './questionSetPublish.js'

const environment = parseApiEnvironment(process.env)
assertSafeTestDatabase({
  nodeEnvironment: environment.NODE_ENV,
  databaseUrl: environment.DATABASE_URL,
  productionDatabaseUrl: process.env.PRODUCTION_DATABASE_URL
})
const fixtureDatabaseUrl = process.env.API_INTEGRATION_FIXTURE_DATABASE_URL
if (!fixtureDatabaseUrl)
  throw new Error('Question set integration requires the fixture database.')
assertSafeTestDatabase({
  nodeEnvironment: environment.NODE_ENV,
  databaseUrl: fixtureDatabaseUrl,
  productionDatabaseUrl: process.env.PRODUCTION_DATABASE_URL
})

const database = createDatabaseRuntime(environment.DATABASE_URL, {
  migrationProfile: 'current',
  startupRole: 'nihongo_app'
})
const fixtureDatabase = createDatabaseRuntime(fixtureDatabaseUrl)
const tagListFile = fileURLToPath(
  new URL('../../../../content/taxonomy/tags.v2.json', import.meta.url)
)
const explanationJaFile = fileURLToPath(
  new URL(
    '../../../../content/translations/explanations-ja.v1.json',
    import.meta.url
  )
)

let files: QuestionSetFile[] = []
type SetItemContent = QuestionSetFile['items'][number]['content']
let adminId = ''

const createAdmin = async (): Promise<string> => {
  const id = randomUUID()
  await fixtureDatabase.client.$transaction(async (fixture) => {
    await fixture.user.create({
      data: {
        id,
        email: `question-set-${randomUUID().slice(0, 8)}@example.test`,
        emailVerified: true,
        name: 'Question set admin',
        role: 'ADMIN'
      }
    })
    await fixture.account.create({
      data: {
        accountId: id,
        password: 'test-fixture-password-hash',
        providerId: 'credential',
        userId: id
      }
    })
  })
  return id
}

const contentRowCounts = async () => {
  const [questions, versions, audits, reviews] = await Promise.all([
    database.client.question.count(),
    database.client.questionVersion.count(),
    database.client.adminAuditLog.count(),
    database.client.contentReview.count()
  ])
  return { questions, versions, audits, reviews }
}

const run = (execute: boolean, runId?: string) =>
  publishQuestionSet({
    auditEnvironment: 'TEST',
    client: database.client,
    execute,
    files,
    ...(runId ? { runId } : {})
  })

beforeAll(async () => {
  files = await readQuestionSet(questionImportDirectory)
  expect(files.map(({ name }) => name)).toEqual(questionImportFileNames)
})

afterAll(async () => {
  await Promise.all([database.disconnect(), fixtureDatabase.disconnect()])
})

describe.sequential('question set publish operator command (JLP-828)', () => {
  it('refuses to run without an ACTIVE ADMIN', async () => {
    await expect(run(false)).rejects.toMatchObject({
      code: 'QUESTION_SET_ACTOR_INVALID'
    })
    adminId = await createAdmin()
  })

  it('writes nothing when a tag is unknown, even with confirmation', async () => {
    const before = await contentRowCounts()
    const report = await run(true)
    expect(report.issues.length).toBeGreaterThan(0)
    expect(report.issues.every(({ code }) => code === 'UNKNOWN_TAG')).toBe(true)
    expect(report.imported).toBe(0)
    expect(await contentRowCounts()).toEqual(before)

    // The 23 tags of tags.v2.json are the set's prerequisite.
    const list = parseTagList(await readFile(tagListFile))
    expect(list.tags).toHaveLength(23)
    // Like the tag list load: claim the seed's unkeyed tags of the same name.
    const plan = planTagLoad(
      list,
      await fixtureDatabase.client.$queryRawUnsafe<TagRow[]>(
        `SELECT "id"::text AS "id", "key", "label", "normalizedName",
           "subject"::text AS "subject", "status"::text AS "status", "labelJa"
         FROM "Tag" ORDER BY "id"`
      )
    )
    expect(plan.conflicts).toEqual([])
    for (const step of plan.steps) {
      const data = {
        key: step.tag.key,
        label: step.tag.label,
        normalizedName: step.tag.normalizedName,
        subject: step.tag.subject,
        status: step.tag.status,
        labelJa: step.tag.labelJa
      }
      if (step.kind === 'create')
        await fixtureDatabase.client.tag.create({ data })
      else
        await fixtureDatabase.client.tag.update({
          where: { id: step.id },
          data
        })
    }
    // #976: every tag of the list carries its Japanese name.
    expect(
      await database.client.tag.count({
        where: { key: { not: null }, labelJa: { not: null } }
      })
    ).toBe(23)
  })

  it('plans without writing on a dry run', async () => {
    const before = await contentRowCounts()
    const report = await run(false)
    expect(report).toMatchObject({
      execute: false,
      items: 2490,
      pending: {
        IMPORT: 2490,
        REVIEW_REQUEST: 0,
        APPROVAL: 0,
        PUBLICATION: 0
      },
      imported: 0,
      published: 0,
      skippedPublished: 0,
      conflicts: [],
      issues: [],
      failures: []
    })
    expect(report.files).toHaveLength(55)
    expect(await contentRowCounts()).toEqual(before)
  })

  it('refuses two ACTIVE ADMINs', async () => {
    const second = await createAdmin()
    try {
      await expect(run(true)).rejects.toMatchObject({
        code: 'QUESTION_SET_ACTOR_INVALID'
      })
    } finally {
      await eraseTestUser(database.client, second)
    }
  })

  it('finishes a set left half done and audits every step as the admin', async () => {
    // An earlier run stopped after importing one file, requesting review for
    // 20 of it and approving 10 of those.
    const authority = createOperatorAdminAuthority({
      actorId: adminId,
      requestId: randomUUID()
    })
    const commandRepository = createPrismaAdminQuestionCommandRepository({
      auditEnvironment: 'TEST',
      client: database.client
    })
    const commands = {
      ...createAdminQuestionCommandService(commandRepository),
      ...createAdminQuestionWorkflowCommandService(
        createPrismaAdminQuestionWorkflowRepository({
          auditEnvironment: 'TEST',
          client: database.client
        })
      )
    }
    const first = files[0]
    if (!first) throw new Error('The first set file is required.')
    const validation = await commands.validateImport({
      items: [...first.items]
    })
    const applied = await commands.applyImport(authority, {
      importId: randomUUID(),
      validationDigest: validation.validationDigest,
      items: [...first.items]
    })
    const requested = await commands.requestReviewBatch(authority, {
      items: applied.response.items.slice(0, 20).map((item) => ({
        versionId: item.questionVersionId,
        expectedRowVersion: 1
      }))
    })
    await commands.approveVersionBatch(authority, {
      items: requested.items.slice(0, 10).map((item) => ({
        questionVersionId: item.questionVersionId as string,
        expectedRowVersion: item.versionRowVersion as number
      }))
    })
    expect((await run(false)).pending).toEqual({
      IMPORT: 2440,
      REVIEW_REQUEST: 30,
      APPROVAL: 10,
      PUBLICATION: 10
    })

    const runId = randomUUID()
    const report = await run(true, runId)
    expect(report).toMatchObject({
      execute: true,
      imported: 2440,
      reviewRequested: 2470,
      approved: 2480,
      published: 2490,
      skippedPublished: 0,
      failures: []
    })
    const audits = await database.client.adminAuditLog.groupBy({
      by: ['command', 'actorUserId'],
      where: { requestId: runId },
      _count: { _all: true }
    })
    expect(
      Object.fromEntries(
        audits.map((row) => [
          `${row.command}:${row.actorUserId === adminId}`,
          row._count._all
        ])
      )
    ).toMatchObject({
      'IMPORT_APPLY:true': 54,
      'APPROVAL:true': 2480,
      'PUBLICATION:true': 2490
    })
    const published = await database.client.questionVersion.count({
      where: {
        status: 'PUBLISHED',
        createdByUserId: adminId
      }
    })
    expect(published).toBe(2490)
  }, 300_000)

  it('skips the published set on a rerun', async () => {
    const before = await contentRowCounts()
    const report = await run(true)
    expect(report).toMatchObject({
      imported: 0,
      reviewRequested: 0,
      approved: 0,
      published: 0,
      skippedPublished: 2490,
      conflicts: [],
      failures: []
    })
    expect(await contentRowCounts()).toEqual(before)
  }, 120_000)

  it('finds the audio of the published listening questions by their stored content (#1368)', async () => {
    const versions = await database.client.questionVersion.findMany({
      where: { subject: 'LISTENING', level: 'N5', status: 'PUBLISHED' },
      orderBy: { id: 'asc' },
      select: {
        id: true,
        questionType: true,
        listeningScript: true,
        options: { orderBy: { ordinal: 'asc' }, select: { text: true } }
      }
    })
    expect(versions).toHaveLength(20)
    const voices = { M: 'Takumi', F: 'Kazuha', N: 'Tomoko' }
    // Keys from the import file content (as the generator makes them), for
    // every other question: the stored rows must give the same keys.
    const file = JSON.parse(
      await readFile(
        fileURLToPath(
          new URL(
            '../../../../content/question-imports/n5.listening.v1.json',
            import.meta.url
          )
        ),
        'utf8'
      )
    ) as {
      items: {
        content: {
          questionType: 'QUICK_RESPONSE'
          script: { speaker: 'M' | 'F' | 'N'; text: string }[]
          options: { text: string }[]
        }
      }[]
    }
    const planned = file.items
      .filter((_, index) => index % 2 === 0)
      .map(({ content }) => ({
        key: listeningAudioKey({
          questionType: content.questionType,
          script: content.script,
          optionTexts: content.options.map(({ text }) => text),
          engine: 'polly-neural',
          voices
        })
      }))
    const lookup = createListeningAudioLookup({
      schemaVersion: 1,
      engine: 'polly-neural',
      voices,
      items: planned.map(({ key }) => ({ key, durationMs: 1000 }))
    })
    const kept = await loadListeningVersionIdsWithAudio(
      database.client,
      versions.map(({ id }) => id),
      lookup
    )
    expect(kept.size).toBe(planned.length)
    expect(
      await loadListeningVersionIdsWithAudio(
        database.client,
        versions.map(({ id }) => id),
        createListeningAudioLookup(null)
      )
    ).toEqual(new Set())
  }, 120_000)
})

describe.sequential(
  'Japanese explanation publish operator command (#976)',
  () => {
    const explain = (
      items: ExplanationJaFile['items'],
      execute: boolean,
      runId?: string
    ) =>
      publishExplanationJa({
        auditEnvironment: 'TEST',
        client: database.client,
        execute,
        explanations: { sha256: '0'.repeat(64), items },
        files,
        ...(runId ? { runId } : {})
      })
    const setItem = (index: number) => {
      const item = files.flatMap((file) => file.items)[index]
      if (!item) throw new Error('The set item is required.')
      return item
    }
    const questionOf = async (index: number) => {
      const version = await database.client.questionVersion.findFirstOrThrow({
        where: {
          contentFingerprint: contentFingerprint(setItem(index).content)
        },
        select: { questionId: true }
      })
      return database.client.question.findUniqueOrThrow({
        where: { id: version.questionId },
        select: { id: true, rowVersion: true, currentPublishedVersionId: true }
      })
    }

    it('plans a new version for every question of the file without writing', async () => {
      const before = await contentRowCounts()
      const file = await readExplanationJaFile(explanationJaFile)
      const report = await publishExplanationJa({
        auditEnvironment: 'TEST',
        client: database.client,
        execute: false,
        explanations: file,
        files
      })
      expect(report).toMatchObject({
        items: 939,
        pending: {
          CREATE: 939,
          REVIEW_REQUEST: 0,
          APPROVAL: 0,
          PUBLICATION: 0
        },
        skippedPublished: 0,
        conflicts: [],
        failures: []
      })
      expect(await contentRowCounts()).toEqual(before)
    })

    it('writes nothing when an item is not in the set, even with confirmation', async () => {
      const before = await contentRowCounts()
      const report = await explain(
        [
          { clientItemId: setItem(0).clientItemId, explanationJa: '解説' },
          { clientItemId: 'not-in-the-set', explanationJa: '解説' }
        ],
        true
      )
      expect(report.conflicts).toEqual([
        { clientItemId: 'not-in-the-set', reason: 'NOT_IN_QUESTION_SET' }
      ])
      expect(report.created).toBe(0)
      expect(await contentRowCounts()).toEqual(before)
    })

    it('publishes a new version with only the Japanese explanation changed', async () => {
      const before = await questionOf(1)
      const runId = randomUUID()
      const items = [
        {
          clientItemId: setItem(1).clientItemId,
          explanationJa: '一つ目の解説'
        },
        { clientItemId: setItem(2).clientItemId, explanationJa: '二つ目の解説' }
      ]
      const report = await explain(items, true, runId)
      expect(report).toMatchObject({
        created: 2,
        reviewRequested: 2,
        approved: 2,
        published: 2,
        conflicts: [],
        failures: []
      })
      const after = await questionOf(1)
      expect(after.currentPublishedVersionId).not.toBe(
        before.currentPublishedVersionId
      )
      const [previous, next] = await Promise.all(
        [before.currentPublishedVersionId, after.currentPublishedVersionId].map(
          (id) =>
            database.client.questionVersion.findUniqueOrThrow({
              where: { id: id as string },
              include: { options: { orderBy: { ordinal: 'asc' } } }
            })
        )
      )
      expect(next).toMatchObject({
        versionNumber: previous!.versionNumber + 1,
        explanationJa: '一つ目の解説',
        explanationKo: previous!.explanationKo,
        questionText: previous!.questionText,
        contentFingerprint: previous!.contentFingerprint
      })
      expect(next!.options.map(({ text }) => text)).toEqual(
        previous!.options.map(({ text }) => text)
      )
      const audits = await database.client.adminAuditLog.groupBy({
        by: ['command'],
        where: { requestId: runId },
        _count: { _all: true }
      })
      expect(
        Object.fromEntries(audits.map((row) => [row.command, row._count._all]))
      ).toMatchObject({ QUESTION_VERSION_CREATE: 2, PUBLICATION: 2 })

      const counts = await contentRowCounts()
      expect(await explain(items, true)).toMatchObject({
        created: 0,
        published: 0,
        skippedPublished: 2,
        conflicts: []
      })
      expect(await contentRowCounts()).toEqual(counts)
    }, 120_000)

    it('takes a corrected Korean explanation into the same new version', async () => {
      const clientItemId = setItem(5).clientItemId
      const items = [
        {
          clientItemId,
          explanationJa: '韓国語も直した解説',
          explanationKo: '고친 한국어 해설'
        }
      ]
      expect(await explain(items, true)).toMatchObject({
        created: 1,
        published: 1,
        conflicts: [],
        failures: []
      })
      const question = await questionOf(5)
      expect(
        await database.client.questionVersion.findUniqueOrThrow({
          where: { id: question.currentPublishedVersionId as string },
          select: { explanationJa: true, explanationKo: true }
        })
      ).toEqual({
        explanationJa: '韓国語も直した解説',
        explanationKo: '고친 한국어 해설'
      })
      const counts = await contentRowCounts()
      expect(await explain(items, true)).toMatchObject({
        created: 0,
        skippedPublished: 1,
        conflicts: []
      })
      expect(await contentRowCounts()).toEqual(counts)
    }, 120_000)

    it('leaves a question an admin reordered since the import to a person', async () => {
      const question = await questionOf(4)
      const authority = createOperatorAdminAuthority({
        actorId: adminId,
        requestId: randomUUID()
      })
      const repository = createPrismaAdminQuestionCommandRepository({
        auditEnvironment: 'TEST',
        client: database.client
      })
      const commands = {
        ...createAdminQuestionCommandService(repository),
        ...createAdminQuestionPublicationCommandService(repository),
        ...createAdminQuestionWorkflowCommandService(
          createPrismaAdminQuestionWorkflowRepository({
            auditEnvironment: 'TEST',
            client: database.client
          })
        )
      }
      const content = setItem(4).content
      // Same fingerprint: only the option order changes.
      const created = await commands.createVersion(authority, question.id, {
        ...content,
        options: content.options.toReversed(),
        expectedQuestionRowVersion: question.rowVersion
      } as Parameters<typeof commands.createVersion>[2])
      const versionId = created.questionVersionId as string
      const requested = await commands.requestReviewBatch(authority, {
        items: [{ versionId, expectedRowVersion: 1 }]
      })
      const approved = await commands.approveVersionBatch(authority, {
        items: [
          {
            questionVersionId: versionId,
            expectedRowVersion: requested.items[0]!.versionRowVersion as number
          }
        ]
      })
      await commands.publishVersionBatch(authority, {
        items: [
          {
            questionVersionId: versionId,
            expectedRowVersion: approved.items[0]!.rowVersion as number
          }
        ]
      })
      expect((await questionOf(4)).currentPublishedVersionId).toBe(versionId)

      const counts = await contentRowCounts()
      const clientItemId = setItem(4).clientItemId
      const report = await explain(
        [{ clientItemId, explanationJa: '並べ替えた後の解説' }],
        true
      )
      expect(report.conflicts).toEqual([
        { clientItemId, reason: 'PUBLISHED_CONTENT_CHANGED' }
      ])
      expect(await contentRowCounts()).toEqual(counts)
    }, 120_000)

    it('continues an open version with the same text and leaves another to a person', async () => {
      const question = await questionOf(3)
      const commands = createAdminQuestionCommandService(
        createPrismaAdminQuestionCommandRepository({
          auditEnvironment: 'TEST',
          client: database.client
        })
      )
      await commands.createVersion(
        createOperatorAdminAuthority({
          actorId: adminId,
          requestId: randomUUID()
        }),
        question.id,
        {
          ...setItem(3).content,
          explanationJa: '途中の解説',
          expectedQuestionRowVersion: question.rowVersion
        } as Parameters<typeof commands.createVersion>[2]
      )
      const clientItemId = setItem(3).clientItemId
      const counts = await contentRowCounts()
      const other = await explain(
        [{ clientItemId, explanationJa: '別の解説' }],
        true
      )
      expect(other.conflicts).toEqual([
        { clientItemId, reason: 'OPEN_VERSION_DRAFT' }
      ])
      expect(await contentRowCounts()).toEqual(counts)

      const same = await explain(
        [{ clientItemId, explanationJa: '途中の解説' }],
        true
      )
      expect(same).toMatchObject({
        pending: { CREATE: 0, REVIEW_REQUEST: 1 },
        created: 0,
        reviewRequested: 1,
        approved: 1,
        published: 1,
        failures: []
      })
    }, 120_000)

    // The set changed some text after it was published (#936). The published
    // set, passed as the previous set, locates those questions.
    const newerSet = (
      index: number,
      change: (content: SetItemContent) => SetItemContent
    ): QuestionSetFile[] => {
      const { clientItemId } = setItem(index)
      return files.map((file) => ({
        ...file,
        items: file.items.map((item) =>
          item.clientItemId === clientItemId
            ? { ...item, content: change(item.content) }
            : item
        )
      }))
    }
    const explainWith = (
      items: ExplanationJaFile['items'],
      newer: readonly QuestionSetFile[],
      previousFiles?: readonly QuestionSetFile[]
    ) =>
      publishExplanationJa({
        auditEnvironment: 'TEST',
        client: database.client,
        execute: true,
        explanations: { sha256: '0'.repeat(64), items },
        files: newer,
        previousFiles
      })
    const publishedOf = async (index: number) => {
      const version = await database.client.questionVersion.findUniqueOrThrow({
        where: {
          id: (await questionOf(index)).currentPublishedVersionId as string
        },
        select: {
          questionText: true,
          readingPassage: { select: { text: true } },
          explanationJa: true
        }
      })
      return {
        questionText: version.questionText,
        passage: version.readingPassage?.text ?? null,
        explanationJa: version.explanationJa
      }
    }

    it('stops on newer text without the previous set, as before', async () => {
      const newer = newerSet(6, (content) => ({
        ...content,
        questionText: `${content.questionText}（改）`
      }))
      const clientItemId = setItem(6).clientItemId
      const counts = await contentRowCounts()
      const report = await explainWith(
        [{ clientItemId, explanationJa: '新しい文の解説' }],
        newer
      )
      expect(report.conflicts).toEqual([
        { clientItemId, reason: 'NOT_PUBLISHED' }
      ])
      expect(await contentRowCounts()).toEqual(counts)
    }, 120_000)

    it('takes the newer text into the new version when the published one is the previous set', async () => {
      const newer = newerSet(6, (content) => ({
        ...content,
        questionText: `${content.questionText}（改）`
      }))
      const clientItemId = setItem(6).clientItemId
      const items = [{ clientItemId, explanationJa: '新しい文の解説' }]
      const planned = await publishExplanationJa({
        auditEnvironment: 'TEST',
        client: database.client,
        execute: false,
        explanations: { sha256: '0'.repeat(64), items },
        files: newer,
        previousFiles: files
      })
      expect(planned).toMatchObject({
        pending: { CREATE: 1 },
        pendingTextUpdates: 1,
        conflicts: []
      })
      expect(await explainWith(items, newer, files)).toMatchObject({
        created: 1,
        published: 1,
        conflicts: [],
        failures: []
      })
      expect(await publishedOf(6)).toMatchObject({
        questionText: `${setItem(6).content.questionText}（改）`,
        explanationJa: '新しい文の解説'
      })
      const counts = await contentRowCounts()
      expect(await explainWith(items, newer, files)).toMatchObject({
        created: 0,
        skippedPublished: 1,
        pendingTextUpdates: 0,
        conflicts: []
      })
      expect(await contentRowCounts()).toEqual(counts)
    }, 120_000)

    it('publishes rewritten options and keeps a missing Japanese explanation (#1405)', async () => {
      const all = files.flatMap((file) => file.items)
      const index = all.findIndex(
        (item, at) =>
          at > 8 &&
          item.content.explanationJa == null &&
          item.content.passage == null
      )
      expect(index).toBeGreaterThan(8)
      const item = all[index]!
      const distractor = item.content.options.find(
        (option) => option.clientOptionKey !== item.content.correctOptionKey
      )!
      const newer = newerSet(index, (content) => ({
        ...content,
        options: content.options.map((option) =>
          option.clientOptionKey === distractor.clientOptionKey
            ? { ...option, text: `${option.text}（改）` }
            : option
        )
      }))
      const items = [
        {
          clientItemId: item.clientItemId,
          explanationJa: null,
          explanationKo: item.content.explanationKo
        }
      ]
      expect(await explainWith(items, newer, files)).toMatchObject({
        created: 1,
        published: 1,
        conflicts: [],
        failures: []
      })
      const version = await database.client.questionVersion.findUniqueOrThrow({
        where: {
          id: (await questionOf(index)).currentPublishedVersionId as string
        },
        select: {
          explanationJa: true,
          options: { select: { text: true } }
        }
      })
      expect(version.explanationJa).toBeNull()
      expect(version.options.map(({ text }) => text)).toContain(
        `${distractor.text}（改）`
      )
      const counts = await contentRowCounts()
      expect(await explainWith(items, newer, files)).toMatchObject({
        created: 0,
        skippedPublished: 1,
        conflicts: []
      })
      expect(await contentRowCounts()).toEqual(counts)
    }, 120_000)

    it('refuses a null explanation where the set has a Japanese one (#1417)', async () => {
      const all = files.flatMap((file) => file.items)
      const index = all.findIndex(
        (item, at) => at > 8 && item.content.explanationJa != null
      )
      expect(index).toBeGreaterThan(8)
      const item = all[index]!
      const counts = await contentRowCounts()
      expect(
        await explainWith(
          [
            {
              clientItemId: item.clientItemId,
              explanationJa: null,
              explanationKo: item.content.explanationKo
            }
          ],
          files
        )
      ).toMatchObject({
        created: 0,
        conflicts: [
          {
            clientItemId: item.clientItemId,
            reason: 'PUBLISHED_EXPLANATION_JA_KEPT'
          }
        ]
      })
      expect(await contentRowCounts()).toEqual(counts)
    }, 120_000)

    it('keeps a Japanese explanation published from the explanation file, though the set has none (#1417)', async () => {
      const all = files.flatMap((file) => file.items)
      const [, index] = all.flatMap((item, at) =>
        at > 8 &&
        item.content.explanationJa == null &&
        item.content.passage == null
          ? [at]
          : []
      )
      expect(index).toBeGreaterThan(8)
      const target = all[index!]!
      const item = (explanationJa: string | null) => ({
        clientItemId: target.clientItemId,
        explanationJa,
        explanationKo: target.content.explanationKo
      })
      expect(
        await explainWith([item('ポイント：公開された解説です。')], files)
      ).toMatchObject({ published: 1, conflicts: [], failures: [] })
      const counts = await contentRowCounts()
      expect(await explainWith([item(null)], files)).toMatchObject({
        created: 0,
        conflicts: [
          {
            clientItemId: target.clientItemId,
            reason: 'PUBLISHED_EXPLANATION_JA_KEPT'
          }
        ]
      })
      expect(await contentRowCounts()).toEqual(counts)
      expect((await publishedOf(index!)).explanationJa).toBe(
        'ポイント：公開された解説です。'
      )
    }, 120_000)

    // A passage that other questions share changes only all together (#1196).
    const spacedPassage = (shared: boolean): number => {
      const all = files.flatMap((file) => file.items)
      const users = (passage: string) =>
        all.filter((item) => item.content.passage === passage).length
      return all.findIndex(
        (item, at) =>
          at > 8 &&
          /[ \u3000]/u.test(item.content.passage ?? '') &&
          users(item.content.passage as string) > 1 === shared
      )
    }

    it('leaves a shared passage to the passage edit', async () => {
      const index = spacedPassage(true)
      expect(index).toBeGreaterThan(8)
      const all = files.flatMap((file) => file.items)
      const newer = newerSet(index, (content) => ({
        ...content,
        passage: (content.passage as string).replace(/[ \u3000]/u, '\n')
      }))
      const clientItemId = all[index]!.clientItemId
      const counts = await contentRowCounts()
      expect(
        await explainWith(
          [{ clientItemId, explanationJa: '改行した文の解説' }],
          newer,
          files
        )
      ).toMatchObject({
        created: 0,
        published: 0,
        conflicts: [],
        failures: [
          { stage: 'CREATE', clientItemId, result: 'VALIDATION_ERROR' }
        ]
      })
      expect(await contentRowCounts()).toEqual(counts)
    }, 120_000)

    it('takes a newer passage that keeps the fingerprint', async () => {
      const all = files.flatMap((file) => file.items)
      const index = spacedPassage(false)
      expect(index).toBeGreaterThan(8)
      const newer = newerSet(index, (content) => ({
        ...content,
        passage: (content.passage as string).replace(/[ \u3000]/u, '\n')
      }))
      const newerItem = newer
        .flatMap((file) => file.items)
        .find(({ clientItemId }) => clientItemId === all[index]!.clientItemId)!
      expect(contentFingerprint(newerItem.content)).toBe(
        contentFingerprint(all[index]!.content)
      )
      const clientItemId = all[index]!.clientItemId
      const items = [{ clientItemId, explanationJa: '改行した文の解説' }]
      const counts = await contentRowCounts()
      expect((await explainWith(items, newer)).conflicts).toEqual([
        { clientItemId, reason: 'PUBLISHED_CONTENT_CHANGED' }
      ])
      expect(await contentRowCounts()).toEqual(counts)

      expect(await explainWith(items, newer, files)).toMatchObject({
        created: 1,
        published: 1,
        conflicts: []
      })
      expect(await publishedOf(index)).toMatchObject({
        passage: newerItem.content.passage,
        explanationJa: '改行した文の解説'
      })
    }, 120_000)

    it('still stops when the published version is neither the previous nor the newer set', async () => {
      // Item 4 was reordered by an admin above.
      const newer = newerSet(4, (content) => ({
        ...content,
        questionText: `${content.questionText}（改）`
      }))
      const clientItemId = setItem(4).clientItemId
      const counts = await contentRowCounts()
      const report = await explainWith(
        [{ clientItemId, explanationJa: '並べ替えた後の解説' }],
        newer,
        files
      )
      expect(report.conflicts).toEqual([
        { clientItemId, reason: 'PUBLISHED_CONTENT_CHANGED' }
      ])
      expect(await contentRowCounts()).toEqual(counts)
    }, 120_000)

    it('takes changed options into the new version and keeps the answer (#1403)', async () => {
      const all = files.flatMap((file) => file.items)
      const index = all.findIndex(
        (item, at) => at > 8 && item.content.questionType === 'KANJI_READING'
      )
      expect(index).toBeGreaterThan(8)
      const original = setItem(index).content
      const distractor = original.options.findIndex(
        ({ clientOptionKey }) => clientOptionKey !== original.correctOptionKey
      )
      const newer = newerSet(index, (content) => ({
        ...content,
        options: content.options.map((option, at) =>
          at === distractor ? { ...option, text: `${option.text}ん` } : option
        )
      }))
      const { clientItemId } = setItem(index)
      const items = [
        {
          clientItemId,
          explanationJa: '新しい選択肢の解説',
          explanationKo: `${original.explanationKo} (보기 고침)`
        }
      ]
      const before = await questionOf(index)
      const counts = await contentRowCounts()
      expect(await explainWith(items, newer, files)).toMatchObject({
        created: 1,
        published: 1,
        pendingTextUpdates: 1,
        conflicts: [],
        failures: []
      })
      // One new version of this question and nothing else.
      const afterCounts = await contentRowCounts()
      expect(afterCounts.versions).toBe(counts.versions + 1)
      expect(afterCounts.questions).toBe(counts.questions)
      const after = await questionOf(index)
      expect(after.currentPublishedVersionId).not.toBe(
        before.currentPublishedVersionId
      )
      const versionOf = (id: string) =>
        database.client.questionVersion.findUniqueOrThrow({
          where: { id },
          select: {
            questionText: true,
            explanationJa: true,
            explanationKo: true,
            correctOption: { select: { label: true, text: true } },
            options: { orderBy: { ordinal: 'asc' }, select: { text: true } }
          }
        })
      const old = await versionOf(before.currentPublishedVersionId as string)
      const published = await versionOf(
        after.currentPublishedVersionId as string
      )
      // Same answer, same answer number, same question text.
      expect(published.correctOption).toEqual(old.correctOption)
      expect(published.questionText).toBe(old.questionText)
      expect(published).toMatchObject({
        explanationJa: '新しい選択肢の解説',
        explanationKo: items[0]!.explanationKo
      })
      expect(published.options.map(({ text }) => text)).toEqual(
        newer
          .flatMap((file) => file.items)
          [index]!.content.options.map(({ text }) => text)
      )
    }, 120_000)

    it('takes changed options over a Korean explanation an earlier file corrected (#1405)', async () => {
      const all = files.flatMap((file) => file.items)
      const index = all.findLastIndex(
        (item) =>
          item.content.passage == null &&
          item.content.questionType !== 'KANJI_READING'
      )
      expect(index).toBeGreaterThan(8)
      const original = setItem(index).content
      const { clientItemId } = setItem(index)
      // An earlier explanation file corrected the Korean explanation.
      const earlierKo = `${original.explanationKo} (이전 파일 고침)`
      expect(
        await explainWith(
          [
            {
              clientItemId,
              explanationJa: '前の解説',
              explanationKo: earlierKo
            }
          ],
          files
        )
      ).toMatchObject({ published: 1, conflicts: [], failures: [] })
      const distractor = original.options.findIndex(
        ({ clientOptionKey }) => clientOptionKey !== original.correctOptionKey
      )
      const newer = newerSet(index, (content) => ({
        ...content,
        options: content.options.map((option, at) =>
          at === distractor
            ? { ...option, text: `${option.text}（改）` }
            : option
        )
      }))
      const fix = {
        clientItemId,
        explanationJa: '新しい選択肢の解説',
        explanationKo: `${original.explanationKo} (보기 고침)`
      }
      // Without the earlier Korean the published version looks edited.
      const counts = await contentRowCounts()
      expect((await explainWith([fix], newer, files)).conflicts).toEqual([
        { clientItemId, reason: 'PUBLISHED_CONTENT_CHANGED' }
      ])
      expect(await contentRowCounts()).toEqual(counts)
      // Any other earlier Korean still stops it: only the exact value matches.
      expect(
        (
          await explainWith(
            [{ ...fix, previousExplanationKo: `${earlierKo} (다른 값)` }],
            newer,
            files
          )
        ).conflicts
      ).toEqual([{ clientItemId, reason: 'PUBLISHED_CONTENT_CHANGED' }])
      expect(await contentRowCounts()).toEqual(counts)
      const items = [{ ...fix, previousExplanationKo: earlierKo }]
      expect(await explainWith(items, newer, files)).toMatchObject({
        created: 1,
        published: 1,
        conflicts: [],
        failures: []
      })
      const version = await database.client.questionVersion.findUniqueOrThrow({
        where: {
          id: (await questionOf(index)).currentPublishedVersionId as string
        },
        select: {
          explanationJa: true,
          explanationKo: true,
          options: { select: { text: true } }
        }
      })
      // The earlier Korean only matched; the new version takes this run's.
      expect(version).toMatchObject({
        explanationJa: fix.explanationJa,
        explanationKo: fix.explanationKo
      })
      expect(version.options.map(({ text }) => text)).toContain(
        `${original.options[distractor]!.text}（改）`
      )
      const published = await contentRowCounts()
      expect(await explainWith(items, newer, files)).toMatchObject({
        created: 0,
        skippedPublished: 1,
        conflicts: []
      })
      expect(await contentRowCounts()).toEqual(published)
    }, 120_000)
  }
)
