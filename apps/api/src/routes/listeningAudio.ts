import {
  listeningAudioBodyResponseSchema,
  listeningAudioKeySchema,
  listeningAudioParamsSchema,
  listeningAudioRequestHeadersSchema
} from '@nihongo/contracts/question/listening'
import { Hono, type Context } from 'hono'
import type { PrincipalService } from '../auth/principalService.js'
import type { ApiEnvironment } from '../config/env.js'
import type { ListeningAudioLookup } from '../content/listeningAudio.js'
import type { ListeningAudioStore } from '../content/listeningAudioStore.js'
import { ApplicationError } from '../errors/applicationError.js'
import type { ApplicationRateLimiter } from '../middleware/applicationRateLimiter.js'
import { createClientIpMiddleware } from '../middleware/clientIp.js'
import type { ApiVariables } from '../middleware/requestContext.js'
import { appendAuthHeaders } from './routeSupport.js'

type ListeningAudioRouteEnvironment = { Variables: ApiVariables }

// One byte range only, like a browser's audio element asks for.
const RANGE_PATTERN = /^bytes=\d*-\d*$/u

/**
 * #1368: GET /api/v1/listening-audio/<key>.mp3. Every request needs a
 * signed-in member (401 otherwise, so a signed-out browser cannot open a
 * copied address) and a key this release lists; the bytes come from the
 * private bucket, never from a public path.
 */
export const createListeningAudioRoutes = ({
  environment,
  lookup,
  principalService,
  rateLimiter,
  store
}: {
  readonly environment: ApiEnvironment
  readonly lookup: ListeningAudioLookup
  readonly principalService: PrincipalService
  readonly rateLimiter: ApplicationRateLimiter
  readonly store: ListeningAudioStore
}): Hono<ListeningAudioRouteEnvironment> => {
  const routes = new Hono<ListeningAudioRouteEnvironment>()
  routes.use(
    '*',
    createClientIpMiddleware(environment.AUTH_TRUSTED_PROXY_CIDRS)
  )

  routes.get(
    '/:file',
    async (context: Context<ListeningAudioRouteEnvironment>) => {
      // An audio element asks for several byte ranges per play and seek.
      await rateLimiter.consume({
        clientIp: context.get('clientIp'),
        operation: 'listening-audio',
        windowMs: 60_000,
        max: 300
      })
      const resolution = await principalService.resolveAuthenticatedUser(
        context.req.raw.headers
      )
      appendAuthHeaders(context, resolution, environment)
      if (!resolution.user) {
        throw new ApplicationError({
          code: resolution.clearSessionCookie
            ? 'AUTH_SESSION_EXPIRED'
            : 'AUTHENTICATION_REQUIRED',
          message: resolution.clearSessionCookie
            ? '로그인 세션이 만료됐습니다.'
            : '청해는 회원이 되면 들을 수 있습니다.',
          retryable: false
        })
      }
      const { file } = listeningAudioParamsSchema.parse({
        file: context.req.param('file') ?? ''
      })
      const key = file.endsWith('.mp3') ? file.slice(0, -'.mp3'.length) : ''
      if (!listeningAudioKeySchema.safeParse(key).success || !lookup.has(key)) {
        throw new ApplicationError({
          code: 'RESOURCE_NOT_FOUND',
          message: '음성을 찾을 수 없습니다.',
          retryable: false
        })
      }
      const { range } = listeningAudioRequestHeadersSchema.parse({
        range: context.req.header('range')
      })
      const object = await store(
        key,
        range !== undefined && RANGE_PATTERN.test(range) ? range : undefined
      )
      if (object === 'MISSING') {
        throw new ApplicationError({
          code: 'RESOURCE_NOT_FOUND',
          message: '음성을 찾을 수 없습니다.',
          retryable: false
        })
      }
      const headers: Record<string, string> = {
        'Content-Type': 'audio/mpeg',
        'Accept-Ranges': 'bytes',
        // Members only: never kept by a shared cache.
        'Cache-Control': 'private, max-age=3600',
        Vary: 'Cookie'
      }
      if (object === 'RANGE_NOT_SATISFIABLE') {
        return context.body(
          listeningAudioBodyResponseSchema.parse(null) as null,
          416,
          headers
        )
      }
      if (object.contentLength !== undefined) {
        headers['Content-Length'] = String(object.contentLength)
      }
      if (object.contentRange !== undefined) {
        headers['Content-Range'] = object.contentRange
      }
      return context.body(
        listeningAudioBodyResponseSchema.parse(
          object.body
        ) as ReadableStream<Uint8Array>,
        object.contentRange === undefined ? 200 : 206,
        headers
      )
    }
  )

  return routes
}
