import { z } from 'zod'

export type LogLevel = 'debug' | 'info' | 'warn' | 'error' | 'silent'

type OperationalLogEvent =
  | 'api.started'
  | 'api.shutdown.started'
  | 'api.shutdown.completed'
  | 'api.shutdown.failed'
  | 'http.request.completed'
  | 'http.request.failed'
  | 'auth.reauthentication.maintenance_failed'
  | 'auth.account_erasure.requested'
  | 'auth.account_erasure.cancelled'
  | 'auth.sso.grant_revoke'
  | 'client.error.reported'
  | 'study.member_daily_volume_high'
  | 'study.guest_ip_daily_limit_reached'
  | 'study.daily_sessions_high'

interface LogContext {
  readonly [key: string]: unknown
}

interface OperationalLogMetadata {
  readonly deploymentEnvironment:
    'LOCAL' | 'TEST' | 'DEVELOPMENT' | 'STAGING' | 'PRODUCTION'
  readonly releaseId: string
}

export interface StructuredLogger {
  debug: (event: OperationalLogEvent, context?: LogContext) => void
  info: (event: OperationalLogEvent, context?: LogContext) => void
  warn: (event: OperationalLogEvent, context?: LogContext) => void
  error: (event: OperationalLogEvent, context?: LogContext) => void
}

const LOCAL_RELEASE_ID = '0000000000000000000000000000000000000000'
const LEVEL_PRIORITY: Record<Exclude<LogLevel, 'silent'>, number> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40
}
const metadataSchema = z
  .object({
    deploymentEnvironment: z.enum([
      'LOCAL',
      'TEST',
      'DEVELOPMENT',
      'STAGING',
      'PRODUCTION'
    ]),
    releaseId: z.string().regex(/^[0-9a-f]{40}$/u)
  })
  .strict()
const requestIdSchema = z.uuid()
const routeTemplateSchema = z
  .string()
  .min(1)
  .max(160)
  .regex(/^(?:\*|\/[A-Za-z0-9_./:*-]*)$/u)
const statusClassSchema = z.enum(['1xx', '2xx', '3xx', '4xx', '5xx'])
const durationSchema = z.number().int().min(0).max(30_000)
const errorCodeSchema = z.string().regex(/^[A-Z][A-Z0-9_]{0,63}$/u)
const signalSchema = z.enum(['SIGINT', 'SIGTERM'])
const emptyContextSchema = z.object({}).strict()
const httpContextSchema = z
  .object({
    requestId: requestIdSchema,
    routeTemplate: routeTemplateSchema,
    statusClass: statusClassSchema,
    durationMs: durationSchema
  })
  .strict()

const contextSchemaByEvent = {
  'api.started': emptyContextSchema,
  'api.shutdown.started': z.object({ signal: signalSchema }).strict(),
  'api.shutdown.completed': z.object({ signal: signalSchema }).strict(),
  'api.shutdown.failed': z
    .object({
      signal: signalSchema,
      errorCode: z.literal('SHUTDOWN_FAILED')
    })
    .strict(),
  'http.request.completed': httpContextSchema,
  'http.request.failed': httpContextSchema
    .extend({ errorCode: errorCodeSchema })
    .strict(),
  'auth.reauthentication.maintenance_failed': z
    .object({ errorCode: z.literal('MAINTENANCE_FAILED') })
    .strict(),
  // #669: the only User id in the logs, so a restore can re-apply erasures.
  'auth.account_erasure.requested': z
    .object({ userId: z.uuid(), occurredAt: z.iso.datetime() })
    .strict(),
  // JLP-845: the member restored the account; re-apply after a restore skips
  // a User whose latest event is this one.
  'auth.account_erasure.cancelled': z
    .object({ userId: z.uuid(), occurredAt: z.iso.datetime() })
    .strict(),
  // JLP-718: the provider grant revoke on deletion's re-sign-in. Outcome
  // only: no token, account or email.
  'auth.sso.grant_revoke': z
    .object({
      provider: z.enum(['apple', 'google']),
      outcome: z.enum(['REVOKED', 'FAILED', 'UNSUPPORTED'])
    })
    .strict(),
  // JLP-762: a screen error the browser reported. The line's own environment
  // and release are the API's; the screen's release is clientReleaseId.
  'client.error.reported': z
    .object({
      clientReleaseId: metadataSchema.shape.releaseId,
      occurredAt: z.iso.datetime({ offset: true }),
      source: z.enum([
        'WINDOW_ERROR',
        'UNHANDLED_REJECTION',
        'ROUTE_RENDER',
        'UNEXPECTED_API_ERROR',
        'API_RESPONSE_VALIDATION'
      ]),
      routeKey: z.string().regex(/^routes\.[A-Za-z]{1,48}$/u),
      clientRequestId: requestIdSchema.optional(),
      statusClass: statusClassSchema.optional()
    })
    .strict(),
  // #1006: a member's busy day, for the operator. No user id here (#669);
  // the day's StudySession rows show who it was.
  'study.member_daily_volume_high': z
    .object({
      crossed: z.enum(['SESSIONS', 'QUESTIONS']),
      sessionsToday: z.number().int().min(1),
      questionsToday: z.number().int().min(1)
    })
    .strict(),
  // JLP-1020: one guest IP reached its daily limit. ipKey is the start of the
  // keyed hash the limit already stores, never the IP itself.
  'study.guest_ip_daily_limit_reached': z
    .object({
      ipKey: z.string().regex(/^[0-9a-f]{16}$/u),
      sessionsToday: z.number().int().min(1),
      day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/u)
    })
    .strict(),
  // JLP-1020: all sets started today reached 3 × the usual day (or 150).
  'study.daily_sessions_high': z
    .object({
      sessionsToday: z.number().int().min(1),
      usualSessions: z.number().min(0),
      threshold: z.number().int().min(1),
      day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/u)
    })
    .strict()
} as const

const defaultMetadata: OperationalLogMetadata = {
  deploymentEnvironment: 'TEST',
  releaseId: LOCAL_RELEASE_ID
}

export const createJsonLogger = (
  level: LogLevel,
  sink: (line: string) => void = console.log,
  metadata: OperationalLogMetadata = defaultMetadata
): StructuredLogger => {
  const parsedMetadata = metadataSchema.safeParse(metadata)

  const write = (
    entryLevel: Exclude<LogLevel, 'silent'>,
    event: OperationalLogEvent,
    context: LogContext = {}
  ): void => {
    if (
      level === 'silent' ||
      LEVEL_PRIORITY[entryLevel] < LEVEL_PRIORITY[level] ||
      !parsedMetadata.success
    ) {
      return
    }

    const contextSchema = contextSchemaByEvent[event]
    if (!contextSchema) return
    const parsedContext = contextSchema.safeParse(context)
    if (!parsedContext.success) return

    try {
      sink(
        JSON.stringify({
          schemaVersion: 1,
          timestamp: new Date().toISOString(),
          level: entryLevel,
          event,
          ...parsedMetadata.data,
          ...parsedContext.data
        })
      )
    } catch {
      // Operational telemetry must never change product behavior.
    }
  }

  return {
    debug: (event, context) => write('debug', event, context),
    info: (event, context) => write('info', event, context),
    warn: (event, context) => write('warn', event, context),
    error: (event, context) => write('error', event, context)
  }
}
