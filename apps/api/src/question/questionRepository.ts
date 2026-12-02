import type { ListeningAudioRef } from '@nihongo/contracts/question/listening'
import type {
  QuestionSubject,
  QuestionType
} from '@nihongo/contracts/common/enum'
import type { FuriganaSegment } from '@nihongo/contracts/question/get-question'
import type { PassageAudioRef } from '@nihongo/contracts/question/passage-audio'
import { Prisma, type PrismaClient } from '../generated/prisma/client.js'
import type { MigrationCompatibilityProfile } from '../db/readiness.js'
import {
  toPassageFurigana,
  type PassageFuriganaRow
} from './passageFurigana.js'

export interface QuestionTagRecord {
  id: string
  label: string
  labelJa: string | null
}

export interface QuestionOptionRecord {
  id: string
  label: string
  text: string
}

export interface PublishedQuestionSummaryRecord {
  id: string
  questionVersionId: string
  level: 'N5' | 'N4' | 'N3' | 'N2' | 'N1'
  subject: QuestionSubject
  questionType: QuestionType
  difficulty: 'EASY' | 'NORMAL' | 'HARD'
  questionText: string
  /** JLP-1006: the question text's furigana row, for a list preview. */
  questionTextFurigana?: PassageFuriganaRow
  tags: readonly QuestionTagRecord[]
}

export interface PublishedQuestionDetailRecord extends PublishedQuestionSummaryRecord {
  passage: string | null
  /** #986/#1182: only the study session read fills these. */
  passageId?: string | null
  passageFurigana?: readonly FuriganaSegment[] | null
  passageAudio?: PassageAudioRef | null
  /** #1368: listening only; the script is not sent before the answer. */
  listeningAudio?: ListeningAudioRef | null
  options: readonly QuestionOptionRecord[]
}

interface ListPublishedQuestionsInput {
  level?: PublishedQuestionSummaryRecord['level']
  subject?: PublishedQuestionSummaryRecord['subject']
  type?: PublishedQuestionSummaryRecord['questionType']
  difficulty?: PublishedQuestionSummaryRecord['difficulty']
  normalizedTag?: string
  page: number
  pageSize: number
}

interface ListPublishedQuestionsResult {
  items: readonly PublishedQuestionSummaryRecord[]
  total: number
}

export interface QuestionRepository {
  findPublishedById: (
    questionId: string
  ) => Promise<PublishedQuestionDetailRecord | null>
  listPublished: (
    input: ListPublishedQuestionsInput
  ) => Promise<ListPublishedQuestionsResult>
}

interface CreatePrismaQuestionRepositoryOptions {
  readonly migrationProfile?: MigrationCompatibilityProfile
}

export class QuestionRepositoryUnavailableError extends Error {
  constructor(options: ErrorOptions) {
    super('Question repository is unavailable.', options)
    this.name = 'QuestionRepositoryUnavailableError'
  }
}

class QuestionRepositoryIntegrityError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'QuestionRepositoryIntegrityError'
  }
}

const UNAVAILABLE_PRISMA_CODES = new Set(['P1001', 'P1002', 'P2024'])

const isDatabaseUnavailableError = (error: unknown): boolean =>
  error instanceof Prisma.PrismaClientInitializationError ||
  (error instanceof Prisma.PrismaClientKnownRequestError &&
    UNAVAILABLE_PRISMA_CODES.has(error.code))

const toTags = (
  tags: readonly {
    tagId: string
    tag: { label: string; labelJa: string | null }
  }[]
): readonly QuestionTagRecord[] =>
  tags.map(({ tag, tagId }) => ({
    id: tagId,
    label: tag.label,
    labelJa: tag.labelJa
  }))

const executeRepositoryOperation = async <Result>(
  operation: () => Promise<Result>
): Promise<Result> => {
  try {
    return await operation()
  } catch (error: unknown) {
    if (isDatabaseUnavailableError(error)) {
      throw new QuestionRepositoryUnavailableError({ cause: error })
    }

    throw error
  }
}

export const createPrismaQuestionRepository = (
  client: PrismaClient | Prisma.TransactionClient,
  _options: CreatePrismaQuestionRepositoryOptions = {}
): QuestionRepository => ({
  findPublishedById: (questionId) =>
    executeRepositoryOperation(async () => {
      const question = await client.question.findFirst({
        where: {
          id: questionId,
          lifecycleStatus: 'ACTIVE',
          currentPublishedVersion: { is: { status: 'PUBLISHED' } }
        },
        select: {
          id: true,
          currentPublishedVersion: {
            select: {
              id: true,
              level: true,
              subject: true,
              questionType: true,
              readingPassage: {
                select: {
                  text: true,
                  furigana: {
                    select: { origin: true, textMd5: true, segments: true }
                  }
                }
              },
              questionText: true,
              difficulty: true,
              options: {
                orderBy: { ordinal: 'asc' },
                select: { id: true, label: true, text: true }
              },
              tags: {
                orderBy: { tag: { label: 'asc' } },
                select: {
                  tagId: true,
                  tag: { select: { label: true, labelJa: true } }
                }
              }
            }
          }
        }
      })

      if (!question) {
        return null
      }

      const version = question.currentPublishedVersion

      if (!version) {
        throw new QuestionRepositoryIntegrityError(
          'Active question has no current published version.'
        )
      }

      return {
        id: question.id,
        questionVersionId: version.id,
        level: version.level,
        subject: version.subject,
        questionType: version.questionType,
        passage: version.readingPassage?.text ?? null,
        // #1389: the reviewed readings, the same as in a study session.
        passageFurigana: toPassageFurigana(
          version.readingPassage?.text ?? null,
          version.readingPassage?.furigana
        ),
        questionText: version.questionText,
        difficulty: version.difficulty,
        options: version.options,
        tags: toTags(version.tags)
      }
    }),
  listPublished: (input) =>
    executeRepositoryOperation(async () => {
      const versionWhere = {
        status: 'PUBLISHED' as const,
        ...(input.level ? { level: input.level } : {}),
        ...(input.subject ? { subject: input.subject } : {}),
        ...(input.type ? { questionType: input.type } : {}),
        ...(input.difficulty ? { difficulty: input.difficulty } : {}),
        ...(input.normalizedTag
          ? {
              tags: {
                some: {
                  tag: { normalizedName: input.normalizedTag }
                }
              }
            }
          : {})
      }
      const where = {
        lifecycleStatus: 'ACTIVE' as const,
        currentPublishedVersion: { is: versionWhere }
      }
      const [questions, total] = await Promise.all([
        client.question.findMany({
          where,
          orderBy: { id: 'asc' },
          skip: (input.page - 1) * input.pageSize,
          take: input.pageSize,
          select: {
            id: true,
            currentPublishedVersion: {
              select: {
                id: true,
                level: true,
                subject: true,
                questionType: true,
                questionText: true,
                difficulty: true,
                tags: {
                  orderBy: { tag: { label: 'asc' } },
                  select: {
                    tagId: true,
                    tag: { select: { label: true, labelJa: true } }
                  }
                }
              }
            }
          }
        }),
        client.question.count({ where })
      ])

      return {
        total,
        items: questions.map((question) => {
          const version = question.currentPublishedVersion

          if (!version) {
            throw new QuestionRepositoryIntegrityError(
              'Active question has no current published version.'
            )
          }

          return {
            id: question.id,
            questionVersionId: version.id,
            level: version.level,
            subject: version.subject,
            questionType: version.questionType,
            difficulty: version.difficulty,
            questionText: version.questionText,
            tags: toTags(version.tags)
          }
        })
      }
    })
})
