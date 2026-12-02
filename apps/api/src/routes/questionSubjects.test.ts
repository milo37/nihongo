import { Hono } from 'hono'
import { describe, expect, it, vi } from 'vitest'
import {
  questionSubjectsErrorSchema,
  questionSubjectsResponseSchema
} from '@nihongo/contracts/question/question-subjects'
import { createApiErrorHandler } from '../app/createApp.js'
import { requestContext } from '../middleware/requestContext.js'
import type { ApiVariables } from '../middleware/requestContext.js'
import { createJsonLogger } from '../observability/logger.js'
import { QuestionRepositoryUnavailableError } from '../question/questionRepository.js'
import {
  createQuestionSubjectsService,
  type QuestionSubjectsRepository
} from '../question/questionSubjects.js'
import { createQuestionSubjectsRoutes } from './questionSubjects.js'

const repositoryOf = (
  findPublishedSubjects: QuestionSubjectsRepository['findPublishedSubjects']
) => ({ findPublishedSubjects: vi.fn(findPublishedSubjects) })

const appOf = (
  repository: QuestionSubjectsRepository,
  listeningAvailable: boolean,
  now: () => Date = () => new Date('2026-12-02T00:00:00.000Z')
) => {
  const app = new Hono<{ Variables: ApiVariables }>()
  app.use('*', requestContext)
  app.use('*', async (context, next) => {
    const url = new URL(context.req.url)
    context.set('rawRequestTarget', url.pathname + url.search)
    context.set('requestStartedAt', Date.now())
    await next()
  })
  app.onError(createApiErrorHandler({ logger: createJsonLogger('silent') }))
  app.route(
    '/api/v1/question-subjects',
    createQuestionSubjectsRoutes({
      questionSubjectsReader: createQuestionSubjectsService(repository, {
        listeningAvailable
      }),
      now
    })
  )
  return app
}

describe('GET /api/v1/question-subjects (JLP-1001)', () => {
  it('lists the published subjects in the enum order, listening only with audio', async () => {
    const repository = repositoryOf(async () => [
      'LISTENING',
      'READING',
      'VOCABULARY',
      'GRAMMAR'
    ])
    for (const [listeningAvailable, subjects] of [
      [false, ['VOCABULARY', 'GRAMMAR', 'READING']],
      [true, ['VOCABULARY', 'GRAMMAR', 'READING', 'LISTENING']]
    ] as const) {
      const response = await appOf(repository, listeningAvailable).request(
        '/api/v1/question-subjects'
      )
      expect(response.status).toBe(200)
      expect(response.headers.get('Cache-Control')).toBe('public, max-age=300')
      expect(
        questionSubjectsResponseSchema.parse(await response.json())
      ).toEqual({ subjects })
    }
  })

  it('leaves out a subject without a published question', async () => {
    const response = await appOf(
      repositoryOf(async () => ['GRAMMAR']),
      true
    ).request('/api/v1/question-subjects')
    expect(await response.json()).toEqual({ subjects: ['GRAMMAR'] })
  })

  it('reads the database once per five minutes', async () => {
    let clock = new Date('2026-12-02T00:00:00.000Z').getTime()
    const repository = repositoryOf(async () => ['VOCABULARY'])
    const app = appOf(repository, false, () => new Date(clock))
    await app.request('/api/v1/question-subjects')
    clock += 299_999
    await app.request('/api/v1/question-subjects')
    expect(repository.findPublishedSubjects).toHaveBeenCalledTimes(1)
    clock += 1
    await app.request('/api/v1/question-subjects')
    expect(repository.findPublishedSubjects).toHaveBeenCalledTimes(2)
  })

  it('answers 503 when the database is unavailable and does not keep it', async () => {
    let fail = true
    const repository = repositoryOf(async () => {
      if (fail)
        throw new QuestionRepositoryUnavailableError({ cause: new Error('x') })
      return ['READING']
    })
    const app = appOf(repository, false)
    const failed = await app.request('/api/v1/question-subjects')
    expect(failed.status).toBe(503)
    expect(
      questionSubjectsErrorSchema.parse(await failed.json())
    ).toMatchObject({ code: 'SERVICE_UNAVAILABLE', retryable: true })
    fail = false
    const response = await app.request('/api/v1/question-subjects')
    expect(await response.json()).toEqual({ subjects: ['READING'] })
  })
})
