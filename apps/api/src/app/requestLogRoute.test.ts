import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Hono } from 'hono'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createRequestLogger } from '../middleware/requestLogger.js'
import { requestContext } from '../middleware/requestContext.js'
import { createJsonLogger } from '../observability/logger.js'
import { createApiApp } from './createApp.js'

const releaseId = '1'.repeat(40)
let web: string
let lines: Record<string, unknown>[]

beforeEach(() => {
  web = mkdtempSync(join(tmpdir(), 'nihongo-route-log-web-'))
  writeFileSync(
    join(web, 'index.html'),
    `<html><head><meta name="nihongo-release-id" content="${releaseId}"></head><body>LEARNER</body></html>`
  )
  lines = []
})
afterEach(() => rmSync(web, { recursive: true, force: true }))

const sink = (line: string) => {
  lines.push(JSON.parse(line) as Record<string, unknown>)
}

const logged = (event: string) =>
  lines.filter((line) => line.event === event).map((line) => line.routeTemplate)

// The static web fallback registers `*` after every API route, so the last
// matched route of any request is `/*`; the log must name the route that ran.
describe('request log route template', () => {
  it('names the API route, not the static fallback, when web assets are served', async () => {
    const app = createApiApp({
      checkReadiness: async () => undefined,
      logger: createJsonLogger('info', sink),
      releaseId,
      webAssetsDirectory: web
    })

    expect((await app.request('/health/live')).status).toBe(200)
    expect((await app.request('/practice')).status).toBe(200)

    expect(logged('http.request.completed')).toEqual(['/health/live', '/*'])
  })

  it('names the API route in the failure log', async () => {
    const app = createApiApp({
      checkReadiness: async () => {
        throw new Error('database down')
      },
      logger: createJsonLogger('info', sink),
      releaseId,
      webAssetsDirectory: web
    })

    expect((await app.request('/health/ready')).status).toBe(503)

    expect(logged('http.request.failed')).toEqual(['/health/ready'])
  })

  it('keeps path parameters as a template', async () => {
    const app = new Hono()
    app.use('*', requestContext)
    app.use('*', createRequestLogger(createJsonLogger('info', sink)))
    const routes = new Hono()
    routes.put('/:subscriptionId', (context) => context.body(null, 204))
    routes.delete('/:subscriptionId', (context) => context.body(null, 204))
    app.route('/api/v1/me/push-subscriptions', routes)
    app.use('*', async (_context, next) => next())

    await app.request('/api/v1/me/push-subscriptions/abc', { method: 'PUT' })
    await app.request('/api/v1/me/push-subscriptions/abc', {
      method: 'DELETE'
    })

    expect(logged('http.request.completed')).toEqual([
      '/api/v1/me/push-subscriptions/:subscriptionId',
      '/api/v1/me/push-subscriptions/:subscriptionId'
    ])
  })
})
