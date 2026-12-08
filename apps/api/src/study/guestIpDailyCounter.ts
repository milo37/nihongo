import { GUEST_DAILY_SESSION_LIMIT_PER_IP } from '@nihongo/contracts/study/guest-limits'
import type { PrismaClient } from '../generated/prisma/client.js'
import type { StructuredLogger } from '../observability/logger.js'
import {
  applicationRateLimitKey,
  type ApplicationRateLimiter
} from '../middleware/applicationRateLimiter.js'
import {
  GUEST_DAILY_IP_OPERATION,
  GUEST_DAILY_IP_WINDOW_MS,
  guestDailyIpClient,
  guestDayKey
} from './guestDay.js'

/**
 * Guest sessions created from one client IP on one Korea-time day (#737).
 * Only created sessions count, so one person retrying on a shared school or
 * office IP does not use up everyone's share; the per-minute creation limit
 * handles rapid retries. The day is part of the key, so the count starts
 * again at midnight Korea time.
 */
export interface GuestIpDailyCounter {
  /** Guest sessions this IP has created today. */
  used: (clientIp: string, at: Date) => Promise<number>
  /**
   * Counts one created guest session. The one that brings the IP to its
   * limit is logged for the operator (JLP-1020): the stored count moves up
   * one at a time and stops there, so this happens once per IP and day even
   * across servers. Later starts are refused before they get here.
   */
  record: (clientIp: string, at: Date) => Promise<void>
}

/** The first 16 hex digits of the keyed hash the daily limit stores. */
export const guestIpLogKey = (keySecret: string, client: string): string =>
  applicationRateLimitKey(keySecret, GUEST_DAILY_IP_OPERATION, client)
    .split(':')
    .at(-1)!
    .slice(0, 16)

export const createGuestIpDailyCounter = ({
  client,
  keySecret,
  rateLimiter,
  logger
}: {
  client: PrismaClient
  keySecret: string
  rateLimiter: ApplicationRateLimiter
  logger?: Pick<StructuredLogger, 'warn'>
}): GuestIpDailyCounter => ({
  used: async (clientIp, at) => {
    const row = await client.rateLimit.findUnique({
      where: {
        key: applicationRateLimitKey(
          keySecret,
          GUEST_DAILY_IP_OPERATION,
          guestDailyIpClient(clientIp, at)
        )
      },
      select: { count: true }
    })
    return row?.count ?? 0
  },
  record: async (clientIp, at) => {
    // The session already exists. Concurrent starts may pass `used` together,
    // so the count stops at the limit and the next start is refused.
    const ipClient = guestDailyIpClient(clientIp, at)
    const count = await rateLimiter
      .consume({
        clientIp: ipClient,
        operation: GUEST_DAILY_IP_OPERATION,
        windowMs: GUEST_DAILY_IP_WINDOW_MS,
        max: GUEST_DAILY_SESSION_LIMIT_PER_IP
      })
      .catch(() => undefined)
    if (count === GUEST_DAILY_SESSION_LIMIT_PER_IP) {
      logger?.warn('study.guest_ip_daily_limit_reached', {
        ipKey: guestIpLogKey(keySecret, ipClient),
        sessionsToday: count,
        day: guestDayKey(at)
      })
    }
  }
})
