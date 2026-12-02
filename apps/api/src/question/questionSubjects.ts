import type { QuestionSubjectsResponse } from '@nihongo/contracts/question/question-subjects'
import { questionSubjectSchema } from '@nihongo/contracts/common/enum'
import { Prisma, type PrismaClient } from '../generated/prisma/client.js'
import { ApplicationError } from '../errors/applicationError.js'
import { QuestionRepositoryUnavailableError } from './questionRepository.js'

type Subject = QuestionSubjectsResponse['subjects'][number]

export interface QuestionSubjectsRepository {
  /** The subjects with at least one learner-visible question, any order. */
  findPublishedSubjects(): Promise<readonly string[]>
}

export interface QuestionSubjectsReader {
  getQuestionSubjects(now: Date): Promise<QuestionSubjectsResponse>
}

/** Seconds a learner (and this server) may reuse the answer. */
export const QUESTION_SUBJECTS_MAX_AGE_SECONDS = 300

const UNAVAILABLE_PRISMA_CODES = new Set(['P1001', 'P1002', 'P2024'])

export const createPrismaQuestionSubjectsRepository = (
  client: PrismaClient
): QuestionSubjectsRepository => ({
  findPublishedSubjects: async () => {
    try {
      // Learner-visible: ACTIVE with a PUBLISHED current version (JLP-816).
      const rows = await client.$queryRaw<{ subject: string }[]>(Prisma.sql`
        SELECT DISTINCT v."subject"::text AS "subject"
        FROM "Question" q
        JOIN "QuestionVersion" v ON v."id" = q."currentPublishedVersionId"
        WHERE q."lifecycleStatus" = 'ACTIVE'
          AND v."status" = 'PUBLISHED'`)
      return rows.map(({ subject }) => subject)
    } catch (error: unknown) {
      if (
        error instanceof Prisma.PrismaClientInitializationError ||
        (error instanceof Prisma.PrismaClientKnownRequestError &&
          UNAVAILABLE_PRISMA_CODES.has(error.code))
      ) {
        throw new QuestionRepositoryUnavailableError({ cause: error })
      }
      throw error
    }
  }
})

/**
 * JLP-1001: the subjects to offer on the subject picker. Listening counts only
 * where the environment serves listening audio, so published listening
 * questions without audio stay hidden. One answer is kept for the max age, so
 * the public route reads the database at most once per window.
 */
export const createQuestionSubjectsService = (
  repository: QuestionSubjectsRepository,
  { listeningAvailable }: { readonly listeningAvailable: boolean }
): QuestionSubjectsReader => {
  let cached: { response: QuestionSubjectsResponse; until: number } | null =
    null
  return {
    getQuestionSubjects: async (now) => {
      if (cached && now.getTime() < cached.until) return cached.response
      let found: readonly string[]
      try {
        found = await repository.findPublishedSubjects()
      } catch (error: unknown) {
        if (error instanceof QuestionRepositoryUnavailableError) {
          throw new ApplicationError({
            code: 'SERVICE_UNAVAILABLE',
            message: '문제 저장소에 연결할 수 없습니다.',
            retryable: true,
            cause: error
          })
        }
        throw error
      }
      const subjects = questionSubjectSchema.options.filter(
        (subject: Subject) =>
          found.includes(subject) &&
          (subject !== 'LISTENING' || listeningAvailable)
      )
      const response = { subjects }
      cached = {
        response,
        until: now.getTime() + QUESTION_SUBJECTS_MAX_AGE_SECONDS * 1_000
      }
      return response
    }
  }
}
