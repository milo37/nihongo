import { describe, expect, it, vi } from 'vitest'
import type { AuthGateway } from '../auth/authGateway.js'
import type { GuestPrincipalService } from '../auth/guestPrincipalService.js'
import type { PrincipalService } from '../auth/principalService.js'
import { parseApiEnvironment } from '../config/env.js'
import type { ApplicationRateLimiter } from '../middleware/applicationRateLimiter.js'
import { createJsonLogger } from '../observability/logger.js'
import { createApiApp } from '../app/createApp.js'
import type { ListeningAudioLookup } from '../content/listeningAudio.js'
import type { ListeningAudioStore } from '../content/listeningAudioStore.js'

const origin = 'https://app.example.test'
const environment = parseApiEnvironment({
  NODE_ENV: 'production',
  DEPLOYMENT_ENVIRONMENT: 'TEST',
  RELEASE_ID: 'a'.repeat(40),
  HOST: '127.0.0.1',
  PORT: '3001',
  LOG_LEVEL: 'info',
  DATABASE_URL:
    'postgresql://nihongo_test_app_login:placeholder@localhost/nihongo_test?schema=public&sslmode=require',
  TRUSTED_ORIGINS: origin,
  BETTER_AUTH_URL: origin,
  BETTER_AUTH_SECRET: 'test-auth-placeholder-only-1234567890',
  GUEST_COOKIE_SECRET: 'test-guest-placeholder-only-1234567890',
  AUTH_TRUSTED_PROXY_CIDRS: '127.0.0.1/32',
  LISTENING_AUDIO_BUCKET: 'listening-audio-test'
})

const listed = 'a'.repeat(64)
const unlisted = 'b'.repeat(64)
const bytes = new Uint8Array([0x49, 0x44, 0x33, 0x04])

const fixture = (
  options: { guest?: boolean; expired?: boolean; missing?: boolean } = {}
) => {
  const principalService = {
    getAuthenticatedUser: vi.fn(),
    resolveAuthenticatedUser: vi.fn(async () => ({
      clearSessionCookie: options.expired === true,
      headers: new Headers(),
      user:
        options.guest || options.expired
          ? null
          : { id: '11111111-1111-4111-8111-111111111111' }
    }))
  } as unknown as PrincipalService
  const rateLimiter = {
    consume: vi.fn<ApplicationRateLimiter['consume']>(async () => undefined)
  } as unknown as ApplicationRateLimiter
  const lookup: ListeningAudioLookup = {
    refFor: () => null,
    has: (key) => key === listed
  }
  const store = vi.fn<ListeningAudioStore>(async (_key, range) =>
    options.missing
      ? 'MISSING'
      : {
          body: new Blob([
            range === undefined ? bytes : bytes.slice(0, 2)
          ]).stream(),
          contentLength: range === undefined ? 4 : 2,
          contentRange: range === undefined ? undefined : 'bytes 0-1/4'
        }
  )
  const app = createApiApp({
    auth: {
      environment,
      gateway: { handle: vi.fn() } as unknown as AuthGateway,
      guestPrincipalService: {} as GuestPrincipalService,
      principalService
    },
    checkReadiness: async () => undefined,
    logger: createJsonLogger('silent', () => undefined, {
      deploymentEnvironment: 'TEST',
      releaseId: 'a'.repeat(40)
    }),
    questionReadSecurity: { environment, rateLimiter },
    listeningAudio: { lookup, store }
  })
  return { app, store }
}

const get = (
  app: ReturnType<typeof createApiApp>,
  file: string,
  headers: Record<string, string> = {}
) => app.request(`/api/v1/listening-audio/${file}`, { headers })

describe('listening audio route (#1368)', () => {
  it('refuses a guest and an ended session with 401, reading nothing', async () => {
    for (const options of [{ guest: true }, { expired: true }]) {
      const { app, store } = fixture(options)
      const response = await get(app, `${listed}.mp3`)
      expect(response.status).toBe(401)
      expect(((await response.json()) as { code: string }).code).toBe(
        options.guest ? 'AUTHENTICATION_REQUIRED' : 'AUTH_SESSION_EXPIRED'
      )
      expect(store).not.toHaveBeenCalled()
    }
  })

  it('serves a listed key to a member, privately', async () => {
    const { app, store } = fixture()
    const response = await get(app, `${listed}.mp3`)
    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toBe('audio/mpeg')
    expect(response.headers.get('cache-control')).toBe('private, max-age=3600')
    expect(response.headers.get('accept-ranges')).toBe('bytes')
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(bytes)
    expect(store).toHaveBeenCalledWith(listed, undefined)
  })

  it('passes one byte range through as 206', async () => {
    const { app, store } = fixture()
    const response = await get(app, `${listed}.mp3`, { Range: 'bytes=0-1' })
    expect(response.status).toBe(206)
    expect(response.headers.get('content-range')).toBe('bytes 0-1/4')
    expect(store).toHaveBeenCalledWith(listed, 'bytes=0-1')
    // A multi-range or malformed header is ignored: the whole file.
    await get(app, `${listed}.mp3`, { Range: 'bytes=0-1,3-4' })
    expect(store).toHaveBeenLastCalledWith(listed, undefined)
  })

  it('answers 404 for an unlisted, malformed or missing file', async () => {
    const { app, store } = fixture()
    for (const file of [`${unlisted}.mp3`, `${listed}.wav`, 'x.mp3']) {
      expect((await get(app, file)).status).toBe(404)
    }
    expect(store).not.toHaveBeenCalled()
    expect(
      (await get(fixture({ missing: true }).app, `${listed}.mp3`)).status
    ).toBe(404)
  })
})
