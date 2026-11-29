import { createHash, randomUUID } from 'node:crypto'
import {
  createQuestionDuplicateIdentityKey,
  normalizeContentTagKey,
  type CreateAdminQuestionRequest,
  type UpdateQuestionVersionRequest
} from '@nihongo/contracts/admin/content-operations'
import { Prisma, type PrismaClient } from '../generated/prisma/client.js'

import {
  type AdminCommandAuthority,
  type TagRow,
  type QuestionTargetRow,
  type VersionTargetRow,
  type LifecycleVersionTargetRow,
  type OptionRow,
  type VersionTagRow,
  type PassageEditGroupRow,
  UPDATE_CHANGED_FIELD_ORDER
} from './adminQuestionCommandModel.js'
import { repositoryFailure } from './adminQuestionCommandFailures.js'

export const contentFingerprint = (
  content: CreateAdminQuestionRequest | UpdateQuestionVersionRequest
): string => {
  const correctOptionText =
    'correctOptionKey' in content
      ? (content.options.find(
          (option) => option.clientOptionKey === content.correctOptionKey
        )?.text ?? '')
      : (content.options.find((option) => option.id === content.correctOptionId)
          ?.text ?? '')
  const identity = createQuestionDuplicateIdentityKey({
    correctOptionText,
    optionTexts: content.options.map((option) => option.text),
    passage: content.passage,
    questionText: content.questionText,
    questionType: content.questionType,
    subject: content.subject
  })
  return createHash('sha256').update(identity, 'utf8').digest('hex')
}

export const hasCrossQuestionDuplicate = async (
  client: Pick<PrismaClient, '$queryRawUnsafe'>,
  questionId: string,
  content: CreateAdminQuestionRequest | UpdateQuestionVersionRequest
): Promise<boolean> => {
  const rows = await client.$queryRawUnsafe<Array<{ exists: boolean }>>(
    `SELECT EXISTS (
       SELECT 1 FROM "QuestionVersion"
       WHERE "contentFingerprint" = $1 AND "questionId" <> $2
     ) AS "exists"`,
    contentFingerprint(content),
    questionId
  )
  return rows.length === 1 && rows[0]?.exists === true
}

export const hasCrossQuestionFingerprintDuplicate = async (
  client: Pick<PrismaClient, '$queryRawUnsafe'>,
  questionId: string,
  fingerprint: string
): Promise<boolean> => {
  const rows = await client.$queryRawUnsafe<Array<{ exists: boolean }>>(
    `SELECT EXISTS (
       SELECT 1 FROM "QuestionVersion"
       WHERE "contentFingerprint" = $1 AND "questionId" <> $2
     ) AS "exists"`,
    fingerprint,
    questionId
  )
  return rows.length === 1 && rows[0]?.exists === true
}

export const assertNoVisibleCrossQuestionDuplicate = async (
  client: Pick<PrismaClient, '$queryRawUnsafe'>,
  questionId: string,
  content: CreateAdminQuestionRequest | UpdateQuestionVersionRequest
): Promise<void> => {
  if (await hasCrossQuestionDuplicate(client, questionId, content)) {
    throw repositoryFailure(
      'DUPLICATE_QUESTION_CONTENT',
      '동일한 내용의 문제가 이미 존재합니다.'
    )
  }
}

// #646 3b: a tag name is its tags.v2.json key or its label. A key wins
// when one name matches both. Rows come back per normalized name.
export const TAG_REFERENCE_SQL = `SELECT DISTINCT ON (ref) ref AS "reference",
     tag."id", tag."label", tag."normalizedName",
     tag."subject"::text AS "subject"
   FROM unnest($1::text[]) AS ref
   JOIN "Tag" AS tag ON tag."key" = ref OR tag."normalizedName" = ref
   ORDER BY ref, (tag."key" = ref) DESC NULLS LAST, tag."id"`

export const resolveTags = async (
  client: Pick<PrismaClient, '$queryRawUnsafe'> | Prisma.TransactionClient,
  content: Pick<CreateAdminQuestionRequest, 'tagNames' | 'subject'>
): Promise<TagRow[]> => {
  const references = content.tagNames.map(normalizeContentTagKey)
  const rows = await client.$queryRawUnsafe<
    Array<TagRow & { reference: string; subject: string | null }>
  >(TAG_REFERENCE_SQL, references)
  const byName = new Map(rows.map((row) => [row.reference, row]))
  if (
    references.some((name) => !byName.has(name)) ||
    new Set(rows.map((row) => row.id)).size !== references.length
  ) {
    throw repositoryFailure(
      'VALIDATION_ERROR',
      '문제에 적용할 수 없는 태그가 포함되어 있습니다.',
      { tagNames: ['모든 태그는 태그 목록에 있어야 합니다.'] }
    )
  }
  // A tag without a subject predates the tag list file and is not checked.
  if (
    rows.some((row) => row.subject !== null && row.subject !== content.subject)
  ) {
    throw repositoryFailure(
      'TAG_SUBJECT_MISMATCH',
      '문제 과목과 다른 태그가 포함되어 있습니다.',
      { tagNames: ['태그 과목이 문제 과목과 같아야 합니다.'] }
    )
  }
  return references.map((name) => {
    const { id, label, normalizedName } = byName.get(name)!
    return { id, label, normalizedName }
  })
}

export const loadQuestionTarget = async (
  client: Pick<PrismaClient, '$queryRawUnsafe'>,
  questionId: string
): Promise<QuestionTargetRow | null> => {
  const rows = await client.$queryRawUnsafe<QuestionTargetRow[]>(
    `SELECT question."id", question."lifecycleStatus",
       question."rowVersion", question."createdByUserId",
       question."currentPublishedVersionId",
       COALESCE(maximum."maximumVersionNumber", 0)::int AS "maximumVersionNumber",
       EXISTS (
         SELECT 1 FROM "QuestionVersion" AS candidate
         WHERE candidate."questionId" = question."id"
           AND candidate."status" IN ('DRAFT','IN_REVIEW','CHANGES_REQUESTED','APPROVED')
       ) AS "hasOpenCandidate"
     FROM "Question" AS question
     LEFT JOIN LATERAL (
       SELECT MAX(version."versionNumber")::int AS "maximumVersionNumber"
       FROM "QuestionVersion" AS version
       WHERE version."questionId" = question."id"
     ) AS maximum ON TRUE
     WHERE question."id" = $1`,
    questionId
  )
  return rows[0] ?? null
}

export const loadVersionTarget = async (
  client: Pick<PrismaClient, '$queryRawUnsafe'>,
  versionId: string
): Promise<VersionTargetRow | null> => {
  const rows = await client.$queryRawUnsafe<VersionTargetRow[]>(
    `SELECT version."questionId", question."lifecycleStatus"
         AS "questionLifecycleStatus",
       question."rowVersion" AS "questionRowVersion",
       question."currentPublishedVersionId"
         AS "questionCurrentPublishedVersionId",
       question."createdByUserId" AS "questionCreatedByUserId",
       version."id" AS "versionId", version."versionNumber",
       version."status" AS "versionStatus",
       version."rowVersion" AS "versionRowVersion",
       version."createdByUserId" AS "versionCreatedByUserId",
       version."createdByActorId" AS "versionCreatedByActorId",
       version."createdByRoleSnapshot" AS "versionCreatedByRoleSnapshot",
       version."createdByLabelSnapshot" AS "versionCreatedByLabelSnapshot",
       version."contentFingerprint",
       version."level", version."subject", version."questionType",
       version."difficulty", (SELECT passage_row."text" FROM "ReadingPassage" AS passage_row
         WHERE passage_row."id" = version."passageId") AS "passage",
       version."questionText",
       version."explanationKo", version."explanationJa",
       version."correctOptionId",
       EXISTS (
         SELECT 1 FROM "StudySessionQuestion" AS pinned
         WHERE pinned."questionVersionId" = version."id"
       ) AS "isPinned",
       latest_approval."actorUserId" AS "latestApproverUserId",
       latest_approval."actorId" AS "latestApproverActorId",
       latest_approval."actorRole" AS "latestApproverRole",
       latest_approval."actorLabel" AS "latestApproverLabel"
     FROM "QuestionVersion" AS version
     JOIN "Question" AS question ON question."id" = version."questionId"
     LEFT JOIN LATERAL (
         SELECT review."actorUserId", review."actorId",
           review."actorRole", review."actorLabel"
         FROM "ContentReview" AS review
         WHERE review."questionVersionId" = version."id"
           AND review."action" = 'APPROVED'
         ORDER BY review."occurredAt" DESC, review."id" DESC
         LIMIT 1
       ) AS latest_approval ON TRUE
     WHERE version."id" = $1`,
    versionId
  )
  return rows[0] ?? null
}

/**
 * #1196: a passage two or more active questions use changes only through the
 * passage edit, for its whole group. The source is the version being edited
 * or, for a new version, its question's current published version; a
 * request that keeps the source passage text is always allowed.
 */
export const assertPassageEditAllowed = async (
  client: Pick<PrismaClient, '$queryRawUnsafe'>,
  input: {
    readonly questionId: string
    readonly sourceVersionId: string | null
    readonly requestedPassage: string | null
  }
): Promise<void> => {
  const rows = await client.$queryRawUnsafe<
    Array<{ passage: string | null; sharedWith: number }>
  >(
    `SELECT (SELECT passage_row."text" FROM "ReadingPassage" AS passage_row
         WHERE passage_row."id" = source."passageId") AS "passage",
       (SELECT count(DISTINCT other."questionId")::integer
        FROM "QuestionVersion" AS other
        JOIN "Question" AS question ON question."id" = other."questionId"
        WHERE other."passageId" = source."passageId"
          AND other."questionId" <> $1::uuid
          AND question."lifecycleStatus" = 'ACTIVE'
          AND (other."id" = question."currentPublishedVersionId"
            OR other."status" IN ('DRAFT', 'IN_REVIEW', 'CHANGES_REQUESTED',
              'APPROVED'))) AS "sharedWith"
     FROM "QuestionVersion" AS source
     WHERE source."id" = COALESCE($2::uuid, (
       SELECT "currentPublishedVersionId" FROM "Question" WHERE "id" = $1::uuid
     ))`,
    input.questionId,
    input.sourceVersionId
  )
  const source = rows[0]
  if (
    !source ||
    source.passage === null ||
    source.passage === input.requestedPassage ||
    source.sharedWith === 0
  ) {
    return
  }
  throw repositoryFailure(
    'VALIDATION_ERROR',
    '같이 쓰는 지문은 지문 고치기로 함께 바꿔야 합니다.',
    {
      passage: [
        `이 지문을 다른 문제 ${source.sharedWith}개가 같이 씁니다. 지문 고치기로 함께 바꿔 주세요.`
      ]
    }
  )
}

/**
 * #1196: the open versions moved together to a new shared passage — the
 * target's passage group. A member is an open version on the target's
 * passage whose active question is still published on the passage that one
 * replaces, so only drafts a passage edit opened; new questions on the same
 * text and edits on an unchanged passage are not in a group. Returns version ids in passage order, the target included, or
 * just the target when it has no group.
 */
export const loadPassageGroupVersionIds = async (
  client: Pick<PrismaClient, '$queryRawUnsafe'>,
  versionId: string
): Promise<string[]> => {
  const rows = await client.$queryRawUnsafe<Array<{ id: string }>>(
    `SELECT member."id"
     FROM "QuestionVersion" AS target
     JOIN "ReadingPassage" AS passage ON passage."id" = target."passageId"
     JOIN "QuestionVersion" AS member
       ON member."passageId" = target."passageId"
     JOIN "Question" AS question ON question."id" = member."questionId"
     JOIN "QuestionVersion" AS published
       ON published."id" = question."currentPublishedVersionId"
     WHERE target."id" = $1
       AND member."status" IN ('DRAFT', 'IN_REVIEW', 'CHANGES_REQUESTED',
         'APPROVED')
       AND question."lifecycleStatus" = 'ACTIVE'
       -- Only drafts a passage edit opened: the question is still published
       -- on the passage the new one replaces (#1196 QA).
       AND published."passageId" = passage."replacesPassageId"
     ORDER BY member."passageOrder", member."id"`,
    versionId
  )
  const ids = rows.map((row) => row.id)
  return ids.includes(versionId) && ids.length > 1 ? ids : [versionId]
}

/**
 * #1196: passages a new question may not join — one a passage edit has
 * replaced, or one a passage edit opened whose group is not published yet.
 * Keys are `${level}|${subject}|${md5(text)}`.
 */
export const loadClosedImportPassages = async (
  client: Pick<PrismaClient, '$queryRawUnsafe'> | Prisma.TransactionClient,
  passages: ReadonlyArray<{
    readonly level: string
    readonly subject: string
    readonly text: string
  }>
): Promise<Set<string>> => {
  if (passages.length === 0) return new Set()
  const rows = await client.$queryRawUnsafe<Array<{ readonly key: string }>>(
    `SELECT DISTINCT passage."level"::text || '|' ||
         passage."subject"::text || '|' || passage."textMd5" AS "key"
     FROM unnest($1::text[], $2::text[], $3::text[])
       AS wanted("level", "subject", "text")
     JOIN "ReadingPassage" AS passage
       ON passage."level"::text = wanted."level"
      AND passage."subject"::text = wanted."subject"
      AND passage."textMd5" = md5(wanted."text")
     WHERE EXISTS (
         SELECT 1 FROM "ReadingPassage" AS replacement
         WHERE replacement."replacesPassageId" = passage."id"
       )
       OR EXISTS (
         SELECT 1
         FROM "QuestionVersion" AS member
         JOIN "Question" AS question ON question."id" = member."questionId"
         JOIN "QuestionVersion" AS published
           ON published."id" = question."currentPublishedVersionId"
         WHERE member."passageId" = passage."id"
           AND member."status" IN ('DRAFT', 'IN_REVIEW', 'CHANGES_REQUESTED',
             'APPROVED')
           AND question."lifecycleStatus" = 'ACTIVE'
           AND published."passageId" = passage."replacesPassageId"
       )`,
    passages.map((passage) => passage.level),
    passages.map((passage) => passage.subject),
    passages.map((passage) => passage.text)
  )
  return new Set(rows.map((row) => row.key))
}

/**
 * #1196: a question version may not join a passage a passage edit replaced or
 * left open, unless the question already uses that passage (its published
 * version or its open version is on it).
 */
export const assertPassageOpenToJoin = async (
  client: Pick<PrismaClient, '$queryRawUnsafe'>,
  input: {
    readonly questionId: string | null
    readonly level: string
    readonly subject: string
    readonly passage: string | null
  }
): Promise<void> => {
  if (input.passage === null) return
  const closed = await loadClosedImportPassages(client, [
    { level: input.level, subject: input.subject, text: input.passage }
  ])
  if (closed.size === 0) return
  if (input.questionId !== null) {
    const rows = await client.$queryRawUnsafe<Array<{ uses: boolean }>>(
      `SELECT EXISTS (
         SELECT 1
         FROM "QuestionVersion" AS version
         JOIN "Question" AS question ON question."id" = version."questionId"
         JOIN "ReadingPassage" AS passage ON passage."id" = version."passageId"
         WHERE question."id" = $1::uuid
           AND passage."level"::text = $2 AND passage."subject"::text = $3
           AND passage."textMd5" = md5($4)
           AND (version."id" = question."currentPublishedVersionId"
             OR version."status" IN ('DRAFT', 'IN_REVIEW',
               'CHANGES_REQUESTED', 'APPROVED'))
       ) AS "uses"`,
      input.questionId,
      input.level,
      input.subject,
      input.passage
    )
    if (rows[0]?.uses === true) return
  }
  throw repositoryFailure(
    'VALIDATION_ERROR',
    '이 지문은 지문 고치기로 바뀌었거나 고치는 중이라 새 문제를 붙일 수 없습니다.',
    {
      passage: [
        '이 지문은 지문 고치기로 바뀌었거나 고치는 중이라 새 문제를 붙일 수 없습니다.'
      ]
    }
  )
}

/** #1196: the passage being edited; null when it is missing. */
export const loadReadingPassage = async (
  client: Pick<PrismaClient, '$queryRawUnsafe'>,
  passageId: string
): Promise<{
  id: string
  level: CreateAdminQuestionRequest['level']
  subject: CreateAdminQuestionRequest['subject']
  text: string
} | null> => {
  const rows = await client.$queryRawUnsafe<
    Array<{
      id: string
      level: CreateAdminQuestionRequest['level']
      subject: CreateAdminQuestionRequest['subject']
      text: string
    }>
  >(
    `SELECT "id", "level"::text AS "level", "subject"::text AS "subject",
       "text"
     FROM "ReadingPassage" WHERE "id" = $1::uuid`,
    passageId
  )
  return rows[0] ?? null
}

/**
 * #1196: the passage group — active questions whose current published
 * version is on the passage — in passage order.
 */
export const loadPassageEditGroup = async (
  client: Pick<PrismaClient, '$queryRawUnsafe'> | Prisma.TransactionClient,
  passageId: string
): Promise<PassageEditGroupRow[]> =>
  client.$queryRawUnsafe<PassageEditGroupRow[]>(
    `SELECT question."id" AS "questionId", question."rowVersion",
       question."createdByUserId", published."id" AS "publishedVersionId",
       (SELECT MAX(version."versionNumber")::int
        FROM "QuestionVersion" AS version
        WHERE version."questionId" = question."id") AS "maximumVersionNumber"
     FROM "Question" AS question
     JOIN "QuestionVersion" AS published
       ON published."id" = question."currentPublishedVersionId"
     WHERE question."lifecycleStatus" = 'ACTIVE'
       AND published."passageId" = $1::uuid
     ORDER BY published."passageOrder", question."id"`,
    passageId
  )

/**
 * #1196: questions that block a passage edit — a group question with any
 * open version, or an active question with an open version on the passage.
 */
export const loadPassageEditBlockers = async (
  client: Pick<PrismaClient, '$queryRawUnsafe'> | Prisma.TransactionClient,
  passageId: string,
  groupQuestionIds: readonly string[]
): Promise<string[]> => {
  const rows = await client.$queryRawUnsafe<Array<{ questionId: string }>>(
    `SELECT DISTINCT version."questionId"
     FROM "QuestionVersion" AS version
     JOIN "Question" AS question ON question."id" = version."questionId"
     WHERE version."status" IN ('DRAFT', 'IN_REVIEW', 'CHANGES_REQUESTED',
         'APPROVED')
       AND question."lifecycleStatus" = 'ACTIVE'
       AND (version."questionId" = ANY($2::uuid[])
         OR version."passageId" = $1::uuid)`,
    passageId,
    [...groupQuestionIds]
  )
  const blocked = new Set(rows.map((row) => row.questionId))
  return [
    ...groupQuestionIds.filter((id) => blocked.has(id)),
    ...[...blocked].filter((id) => !groupQuestionIds.includes(id)).sort()
  ]
}

export const assertPassageEditBlockersAbsent = (
  blockers: readonly string[]
): void => {
  if (blockers.length === 0) return
  throw repositoryFailure(
    'VALIDATION_ERROR',
    '열린 버전이 있는 문제를 먼저 정리해야 지문을 고칠 수 있습니다.',
    {
      // Question ids, so the admin screen can list and link them (FE #1196).
      expectedQuestions: [...blockers]
    }
  )
}

/** #1196: true when a passage with this level, subject and text hash exists. */
export const hasReadingPassageText = async (
  client: Pick<PrismaClient, '$queryRawUnsafe'>,
  passage: {
    level: CreateAdminQuestionRequest['level']
    subject: CreateAdminQuestionRequest['subject']
  },
  text: string
): Promise<boolean> => {
  const rows = await client.$queryRawUnsafe<Array<{ exists: boolean }>>(
    `SELECT EXISTS (
       SELECT 1 FROM "ReadingPassage"
       WHERE "level" = $1::"JlptLevel" AND "subject" = $2::"QuestionSubject"
         AND "textMd5" = md5($3)
     ) AS "exists"`,
    passage.level,
    passage.subject,
    text
  )
  return rows.length === 1 && rows[0]?.exists === true
}

/**
 * #1196: a copy of a published version with a new passage text. Options keep
 * their text and order; tags are the published version's.
 */
export const copyPublishedContent = (
  published: VersionTargetRow,
  options: readonly OptionRow[],
  tags: readonly VersionTagRow[],
  passage: string
): CreateAdminQuestionRequest => {
  const keyOf = (option: OptionRow): string => `option-${option.ordinal}`
  const correct = options.find(
    (option) => option.id === published.correctOptionId
  )
  if (!correct) throw new Error('Published correct option is unavailable.')
  return {
    level: published.level,
    subject: published.subject,
    questionType: published.questionType,
    difficulty: published.difficulty,
    questionText: published.questionText,
    passage,
    // #1196 copies give a reading version a new passage; never listening.
    script: null,
    explanationKo: published.explanationKo,
    explanationJa: published.explanationJa,
    tagNames: tags.map((tag) => tag.normalizedName),
    options: options.map((option) => ({
      clientOptionKey: keyOf(option),
      text: option.text
    })),
    correctOptionKey: keyOf(correct)
  }
}

export const loadLifecycleVersions = async (
  client: Pick<PrismaClient, '$queryRawUnsafe'>,
  questionId: string
): Promise<LifecycleVersionTargetRow[]> =>
  client.$queryRawUnsafe<LifecycleVersionTargetRow[]>(
    `SELECT version."id", version."questionId", version."status",
       version."rowVersion", version."createdByUserId",
       version."createdByActorId", version."createdByRoleSnapshot",
       version."createdByLabelSnapshot", version."contentFingerprint"
     FROM "QuestionVersion" AS version
     JOIN "Question" AS question ON question."id" = version."questionId"
     WHERE version."questionId" = $1
       AND (version."id" = question."currentPublishedVersionId"
         OR version."status" IN (
           'DRAFT', 'IN_REVIEW', 'CHANGES_REQUESTED', 'APPROVED'
         ))
     ORDER BY version."id"`,
    questionId
  )

export const loadOptions = async (
  client: Pick<PrismaClient, '$queryRawUnsafe'> | Prisma.TransactionClient,
  versionId: string
): Promise<OptionRow[]> =>
  client.$queryRawUnsafe<OptionRow[]>(
    `SELECT "id", "label", "ordinal", "text"
     FROM "QuestionOption" WHERE "questionVersionId" = $1
     ORDER BY "ordinal", "id"`,
    versionId
  )

export const loadVersionTags = async (
  client: Pick<PrismaClient, '$queryRawUnsafe'> | Prisma.TransactionClient,
  versionId: string
): Promise<VersionTagRow[]> =>
  client.$queryRawUnsafe<VersionTagRow[]>(
    `SELECT assignment."id" AS "assignmentId", tag."id", tag."label",
       tag."normalizedName"
     FROM "QuestionVersionTag" AS assignment
     JOIN "Tag" AS tag ON tag."id" = assignment."tagId"
     WHERE assignment."questionVersionId" = $1
     ORDER BY tag."normalizedName" COLLATE "C", assignment."id"`,
    versionId
  )

export const createVersionContent = async (
  transaction: Prisma.TransactionClient,
  input: {
    actorId: string
    content: CreateAdminQuestionRequest
    occurredAt: Date
    questionId: string
    tags: readonly TagRow[]
    versionId: string
    versionNumber: number
  }
): Promise<void> => {
  const optionIdByKey = new Map(
    input.content.options.map((option) => [
      option.clientOptionKey,
      randomUUID()
    ])
  )
  const correctOptionId = optionIdByKey.get(input.content.correctOptionKey)
  if (!correctOptionId) {
    throw new Error('Correct option key was not resolved.')
  }
  await transaction.$executeRawUnsafe(
    `INSERT INTO "QuestionVersion" (
       "id", "questionId", "versionNumber", "level", "subject",
       "questionType", "passageId", "listeningScript", "questionText",
       "correctOptionId", "explanationKo", "explanationJa", "difficulty",
       "contentFingerprint", "createdByUserId", "createdByActorId",
       "createdByRoleSnapshot", "createdByLabelSnapshot", "createdAt",
       "updatedAt"
     ) VALUES (
       $1, $2, $3, $4::"JlptLevel", $5::"QuestionSubject",
       $6::"QuestionType",
       resolve_reading_passage($2::uuid, $4::"JlptLevel",
         $5::"QuestionSubject", $7::text), $15::jsonb, $8, $9, $10, $11,
       $12::"QuestionDifficulty", repeat('0', 64), $13, $13, 'ADMIN',
       'ACTIVE_ADMIN', $14, $14
     )`,
    input.versionId,
    input.questionId,
    input.versionNumber,
    input.content.level,
    input.content.subject,
    input.content.questionType,
    input.content.passage,
    input.content.questionText,
    correctOptionId,
    input.content.explanationKo,
    input.content.explanationJa,
    input.content.difficulty,
    input.actorId,
    input.occurredAt,
    // #1368: the listening dialogue, null for every other subject.
    input.content.script === null ? null : JSON.stringify(input.content.script)
  )
  for (const [index, option] of input.content.options.entries()) {
    await transaction.$executeRawUnsafe(
      `INSERT INTO "QuestionOption" (
         "id", "questionVersionId", "label", "text", "ordinal"
       ) VALUES ($1, $2, $3, $4, $5)`,
      optionIdByKey.get(option.clientOptionKey),
      input.versionId,
      String(index + 1),
      option.text,
      index + 1
    )
  }
  for (const tag of input.tags) {
    await transaction.$executeRawUnsafe(
      `INSERT INTO "QuestionVersionTag" ("id", "questionVersionId", "tagId")
       VALUES ($1, $2, $3)`,
      randomUUID(),
      input.versionId,
      tag.id
    )
  }
  await transaction.$executeRawUnsafe(
    `UPDATE "QuestionVersion" SET "questionText" = "questionText"
     WHERE "id" = $1`,
    input.versionId
  )
}

export const computeUpdateChangedFields = (
  target: VersionTargetRow,
  existingOptions: readonly OptionRow[],
  existingTags: readonly VersionTagRow[],
  request: UpdateQuestionVersionRequest,
  desiredTags: readonly TagRow[]
): string[] => {
  const changed = new Set<string>()
  if (target.level !== request.level) changed.add('LEVEL')
  if (target.subject !== request.subject) changed.add('SUBJECT')
  if (target.questionType !== request.questionType) changed.add('QUESTION_TYPE')
  if (target.difficulty !== request.difficulty) changed.add('DIFFICULTY')
  if (target.passage !== request.passage) changed.add('PASSAGE')
  if (target.questionText !== request.questionText) changed.add('QUESTION_TEXT')
  if (target.explanationKo !== request.explanationKo)
    changed.add('EXPLANATION_KO')
  if (target.explanationJa !== request.explanationJa)
    changed.add('EXPLANATION_JA')
  const requestedOptions = request.options.toSorted(
    (left, right) =>
      left.ordinal - right.ordinal || left.id.localeCompare(right.id)
  )
  if (
    existingOptions.length !== requestedOptions.length ||
    existingOptions.some((option, index) => {
      const requested = requestedOptions[index]
      return (
        !requested ||
        option.id !== requested.id ||
        option.ordinal !== requested.ordinal ||
        option.label !== String(requested.ordinal) ||
        option.text !== requested.text
      )
    })
  ) {
    changed.add('OPTIONS')
  }
  if (target.correctOptionId !== request.correctOptionId)
    changed.add('CORRECT_OPTION')
  const existingTagIds = existingTags.map((tag) => tag.id).sort()
  const desiredTagIds = desiredTags.map((tag) => tag.id).sort()
  if (JSON.stringify(existingTagIds) !== JSON.stringify(desiredTagIds)) {
    changed.add('TAGS')
  }
  return UPDATE_CHANGED_FIELD_ORDER.filter((field) => changed.has(field))
}

export const validateUpdate = (
  target: VersionTargetRow,
  options: readonly OptionRow[],
  authority: AdminCommandAuthority,
  request: UpdateQuestionVersionRequest
): void => {
  if (target.versionCreatedByUserId !== authority.actorId) {
    throw repositoryFailure(
      'FORBIDDEN',
      '작성자만 문제 버전을 수정할 수 있습니다.'
    )
  }
  if (target.versionRowVersion !== request.expectedRowVersion) {
    throw repositoryFailure(
      'VERSION_CONFLICT',
      '다른 요청이 먼저 변경했습니다. 최신 상태를 다시 불러와 주세요.'
    )
  }
  if (target.questionLifecycleStatus !== 'ACTIVE') {
    throw repositoryFailure(
      'INVALID_STATE_TRANSITION',
      '보관된 문제의 버전은 수정할 수 없습니다.'
    )
  }
  if (
    !['DRAFT', 'CHANGES_REQUESTED'].includes(target.versionStatus) ||
    target.isPinned
  ) {
    throw repositoryFailure(
      'QUESTION_VERSION_IMMUTABLE',
      '검수 또는 학습에 사용된 문제 버전은 수정할 수 없습니다.'
    )
  }
  const existingIds = new Set(options.map((option) => option.id))
  const requestedIds = new Set(request.options.map((option) => option.id))
  if (
    // #1368: three for a quick response question, four for every other.
    (existingIds.size !== 3 && existingIds.size !== 4) ||
    requestedIds.size !== existingIds.size ||
    [...existingIds].some((id) => !requestedIds.has(id))
  ) {
    throw repositoryFailure(
      'VALIDATION_ERROR',
      '기존 보기 ID를 모두 유지해야 합니다.',
      { options: ['option ID 집합은 기존 문제 버전과 정확히 같아야 합니다.'] }
    )
  }
}
