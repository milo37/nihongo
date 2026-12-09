import { GUEST_DAY_UTC_OFFSET_MINUTES } from '@nihongo/contracts/study/guest-limits'
import { Prisma, type PrismaClient } from '../generated/prisma/client.js'
import type { StructuredLogger } from '../observability/logger.js'
import { guestDayKey, nextGuestDayStart, startOfGuestDay } from './guestDay.js'

/**
 * A day with far more sets than usual is logged for the operator (JLP-1020).
 * Nothing is refused. "Usual" is the median of the sets started on each of
 * the last 7 whole Korea-time days with any set; the median keeps one odd day
 * from raising the line. The floor keeps a quiet service from logging small
 * swings, and is above what one IP may start (60).
 */
export const DAILY_SESSIONS_ALERT_FACTOR = 3
export const DAILY_SESSIONS_ALERT_FLOOR = 150
export const DAILY_SESSIONS_USUAL_DAYS = 7
/** Today's count is read at most this often on one server. */
export const DAILY_SESSIONS_CHECK_INTERVAL_MS = 60_000

const DAY_MS = 24 * 60 * 60 * 1_000

/** The median of the values, or null when there are none. */
export const medianOf = (values: readonly number[]): number | null => {
  if (values.length === 0) return null
  const sorted = values.toSorted((left, right) => left - right)
  const middle = Math.floor(sorted.length / 2)
  return sorted.length % 2 === 1
    ? sorted[middle]!
    : (sorted[middle - 1]! + sorted[middle]!) / 2
}

/** The day's count that is logged: max(3 × usual, 150). */
export const dailySessionsThreshold = (usual: number | null): number =>
  Math.max(
    Math.ceil(DAILY_SESSIONS_ALERT_FACTOR * (usual ?? 0)),
    DAILY_SESSIONS_ALERT_FLOOR
  )

export interface DailySessionsSource {
  /** Sets started in [from, to). */
  count: (from: Date, to: Date) => Promise<number>
  /** Sets started in [from, to), per Korea-time day that has any. */
  countPerDay: (from: Date, to: Date) => Promise<number[]>
}

export interface DailySessionsAlert {
  /** Logs once when today's sets reach the line. Never throws. */
  check: () => Promise<void>
}

/**
 * Keeps its state in memory, so each server logs a day at most once; the
 * usual value is read once a day and today's count once a minute at most.
 */
export const createDailySessionsAlert = ({
  source,
  logger,
  now = () => new Date(),
  checkIntervalMs = DAILY_SESSIONS_CHECK_INTERVAL_MS
}: {
  source: DailySessionsSource
  logger: Pick<StructuredLogger, 'warn'>
  now?: () => Date
  checkIntervalMs?: number
}): DailySessionsAlert => {
  let day = ''
  let usual: Promise<number | null> | undefined
  let logged = false
  let lastCheckedAt = Number.NEGATIVE_INFINITY

  return {
    check: async () => {
      const at = now()
      const today = guestDayKey(at)
      if (today !== day) {
        day = today
        usual = undefined
        logged = false
        lastCheckedAt = Number.NEGATIVE_INFINITY
      }
      if (logged || at.getTime() - lastCheckedAt < checkIntervalMs) return
      lastCheckedAt = at.getTime()
      try {
        const dayStart = startOfGuestDay(at)
        usual ??= source
          .countPerDay(
            new Date(dayStart.getTime() - DAILY_SESSIONS_USUAL_DAYS * DAY_MS),
            dayStart
          )
          .then(medianOf)
        const usualSessions = await usual
        const sessionsToday = await source.count(
          dayStart,
          nextGuestDayStart(at)
        )
        const threshold = dailySessionsThreshold(usualSessions)
        if (sessionsToday < threshold || logged || day !== today) return
        logged = true
        logger.warn('study.daily_sessions_high', {
          sessionsToday,
          usualSessions: usualSessions ?? 0,
          threshold,
          day: today
        })
      } catch {
        // The alert must never change a set start; the next check tries again.
        if (day === today) usual = undefined
      }
    }
  }
}

// A fixed number from the contracts, written into the SQL as an interval.
const OFFSET = Prisma.raw(
  `interval '${Number(GUEST_DAY_UTC_OFFSET_MINUTES)} minutes'`
)

export const createPrismaDailySessionsSource = (
  client: PrismaClient
): DailySessionsSource => ({
  count: async (from, to) => {
    const [row] = await client.$queryRaw<Array<{ count: number }>>(Prisma.sql`
      SELECT count(*)::int AS "count"
      FROM "StudySession"
      WHERE "startedAt" >= ${from}::timestamptz
        AND "startedAt" < ${to}::timestamptz`)
    return row?.count ?? 0
  },
  countPerDay: async (from, to) => {
    const rows = await client.$queryRaw<Array<{ count: number }>>(Prisma.sql`
      SELECT count(*)::int AS "count"
      FROM "StudySession"
      WHERE "startedAt" >= ${from}::timestamptz
        AND "startedAt" < ${to}::timestamptz
      GROUP BY date_trunc('day', "startedAt" AT TIME ZONE 'UTC' + ${OFFSET})`)
    return rows.map((row) => row.count)
  }
})
